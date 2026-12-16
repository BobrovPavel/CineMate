"""Kinopoisk rating list: page parser and a polite client (see "Данные и лицензии" in README).

The only address requested is ``/lists/movies/?sort=votes&page=N``. The client keeps to the rules
of the owner's decision: one thread, a pause between requests, the project's own User-Agent,
cookies only from the site itself and only for one run, no solving of the Yandex captcha and no
running of the SSO page script. Anything unexpected stops the run with an exit code: 3 for
blocking and network trouble (the run may continue later), 4 for a changed page layout.
"""

import contextlib
import gzip
import http.client
import http.cookiejar
import random
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from collections.abc import Callable
from dataclasses import dataclass
from html.parser import HTMLParser

from cinemate import __version__

BASE_URL = "https://www.kinopoisk.ru"
ROBOTS_URL = f"{BASE_URL}/robots.txt"
LIST_PATH = "/lists/movies/"
LIST_URL = f"{BASE_URL}{LIST_PATH}?sort=votes&page={{page}}"
USER_AGENT = f"CineMate/{__version__} (+https://mycinemate.com)"
DEFAULT_DELAY = 4.0
MIN_DELAY = 2.0
JITTER = 1.0
TIMEOUT = 30.0
RETRY_PAUSES = (30.0, 120.0, 300.0)  # after 429 / 5xx / network errors
CAPTCHA_PAUSE = 15 * 60.0
NETWORK_ERROR = 599  # pseudo status of a failed connection, handled like a 5xx

EXIT_BLOCKED = 3
EXIT_LAYOUT = 4

SSO_MESSAGE = "Кинопоиск требует синхронизацию входа Яндекса — сбор без браузера невозможен"
NO_CARDS_MESSAGE = (
    "на странице {page} не найдено ни одной карточки — вероятно, поменялась вёрстка Кинопоиска"
)


class KinopoiskStop(Exception):
    """The run cannot go on: ``code`` is the CLI exit code (3 blocked, 4 layout changed)."""

    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Response:
    status: int
    url: str  # address after redirects
    body: str


Transport = Callable[[str, dict[str, str]], Response]


@dataclass(frozen=True)
class KpItem:
    kp_id: int
    media_type: str  # 'movie' or 'tv'
    title: str
    original_title: str | None
    year: int | None
    rating: float | None
    votes: int | None


# ---------------------------------------------------------------- parsing

_VOID = frozenset(  # no end tag
    {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta"}
    | {"param", "source", "track", "wbr"}
)


class _Node:
    __slots__ = ("attrs", "children", "tag", "text")

    def __init__(self, tag: str, attrs: dict[str, str]) -> None:
        self.tag = tag
        self.attrs = attrs
        self.children: list[_Node] = []
        self.text: list[str | _Node] = []  # text pieces and child nodes in document order

    def itertext(self) -> str:
        parts: list[str] = []
        stack: list = [iter(self.text)]
        while stack:
            for piece in stack[-1]:
                if isinstance(piece, str):
                    parts.append(piece)
                else:
                    stack.append(iter(piece.text))
                    break
            else:
                stack.pop()
        return "".join(parts)

    def walk(self):
        yield self
        for child in self.children:
            yield from child.walk()


class _TreeBuilder(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = _Node("#root", {})
        self._stack = [self.root]
        self._skip = 0  # inside <script>/<style>

    def handle_starttag(self, tag, attrs):
        node = _Node(tag, {k: v or "" for k, v in attrs})
        parent = self._stack[-1]
        parent.children.append(node)
        parent.text.append(node)
        if tag in ("script", "style"):
            self._skip += 1
        if tag not in _VOID:
            self._stack.append(node)

    def handle_startendtag(self, tag, attrs):
        node = _Node(tag, {k: v or "" for k, v in attrs})
        parent = self._stack[-1]
        parent.children.append(node)
        parent.text.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self._stack) - 1, 0, -1):
            if self._stack[i].tag == tag:
                if tag in ("script", "style"):
                    self._skip = max(0, self._skip - 1)
                del self._stack[i:]
                return

    def handle_data(self, data):
        if not self._skip:
            self._stack[-1].text.append(data)


def _class_names(node: _Node) -> list[str]:
    """Class names without the build hash: ``styles_srRoot__hWYgi`` -> ``srRoot``."""
    names = []
    for token in node.attrs.get("class", "").split():
        names.append(token.rsplit("__", 1)[0].rsplit("_", 1)[-1])
    return names


def _find(card: _Node, name: str) -> list[_Node]:
    """Elements whose class is ``name`` (hash ignored); else those whose class contains it."""
    exact = [n for n in card.walk() if name in _class_names(n)]
    if exact:
        return exact
    return [n for n in card.walk() if name in n.attrs.get("class", "")]


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\xa0", " ").replace(" ", " ")).strip()


_LINK = re.compile(r"^/(film|series)/(\d+)/")
_VOTES_TEXT = re.compile(r"^(\d[\d ]*)\s+оцен(?:ка|ки|ок)$")
_COUNT = re.compile(r"^(\d[\d ]*(?:[.,]\d+)?)\s*([KkКк]?)$")  # latin and cyrillic K


def parse_count(text: str) -> int | None:
    """``3 012 860`` -> 3012860, ``3 013K`` -> 3013000, ``1,5K`` -> 1500; else ``None``."""
    match = _COUNT.match(_clean(text))
    if match is None:
        return None
    number, suffix = match.groups()
    if suffix:
        return round(float(number.replace(" ", "").replace(",", ".")) * 1000)
    if "," in number or "." in number:
        return None
    return int(number.replace(" ", ""))


def parse_rating(text: str) -> float | None:
    """``8.9`` or ``8,9`` -> 8.9; anything else (``—``, empty, out of 0-10) -> ``None``."""
    match = re.fullmatch(r"(\d{1,2}(?:[.,]\d+)?)", _clean(text))
    if match is None:
        return None
    value = float(match.group(1).replace(",", "."))
    return value if 0 < value <= 10 else None


def _votes(card: _Node) -> int | None:
    for node in _find(card, "srRoot"):
        match = _VOTES_TEXT.match(_clean(node.itertext()))
        if match:
            return int(match.group(1).replace(" ", ""))
    for node in _find(card, "kinopoiskCount"):  # shortened ("3 013K"): only a fallback
        count = parse_count(node.itertext())
        if count is not None:
            return count
    return None


def _parse_card(card: _Node) -> KpItem | None:
    link = next(
        (
            m
            for n in card.walk()
            if n.tag == "a" and (m := _LINK.match(n.attrs.get("href", ""))) is not None
        ),
        None,
    )
    if link is None:
        return None
    titles = _find(card, "mainTitle")
    title = _clean(titles[0].itertext()) if titles else ""
    originals = [n for n in card.walk() if "secondaryTitle" in _class_names(n)]
    original = _clean(originals[0].itertext()).rstrip(",").strip() if originals else ""
    texts = [n for n in card.walk() if "secondaryText" in _class_names(n)]
    year_match = re.search(r"\d{4}", texts[0].itertext()) if texts else None
    values = [n for n in card.walk() if "kinopoiskValue" in _class_names(n)]
    rating = parse_rating(values[0].itertext()) if values else None
    return KpItem(
        kp_id=int(link.group(2)),
        media_type="movie" if link.group(1) == "film" else "tv",
        title=title,
        original_title=original or None,
        year=int(year_match.group()) if year_match else None,
        rating=rating,
        votes=_votes(card) if rating is not None else None,
    )


def parse_list_page(html: str) -> list[KpItem]:
    """The movie cards of a list page, in page order; empty if there are none."""
    builder = _TreeBuilder()
    builder.feed(html)
    builder.close()
    cards = [n for n in builder.root.walk() if n.attrs.get("data-test-id") == "movie-list-item"]
    return [item for card in cards if (item := _parse_card(card)) is not None]


# ---------------------------------------------------------------- page kinds

_CAPTCHA_MARKERS = ("smartcaptcha", "/showcaptcha", "/checkcaptcha")


def classify_page(url: str, html: str) -> str:
    """``sso`` (Yandex login sync page), ``captcha`` or ``page``; judged by the address first."""
    parts = urllib.parse.urlsplit(url)
    if parts.hostname == "sso.passport.yandex.ru" and parts.path.rstrip("/") == "/push":
        return "sso"
    if any(m in parts.path.lower() for m in ("/showcaptcha", "/checkcaptcha")):
        return "captcha"
    lowered = html.lower()
    if any(marker in lowered for marker in _CAPTCHA_MARKERS):
        return "captcha"
    return "page"


def _is_requested_page(url: str, page: int) -> bool:
    parts = urllib.parse.urlsplit(url)
    if parts.path != LIST_PATH:
        return False
    query = urllib.parse.parse_qs(parts.query)
    if query.get("sort") != ["votes"]:
        return False
    got = query.get("page")
    return got == [str(page)] or (page == 1 and got in (None, ["1"]))


# ---------------------------------------------------------------- transport


class UrllibTransport:
    """``urllib`` transport with a cookie jar that lives as long as the object (one run)."""

    def __init__(self, timeout: float = TIMEOUT) -> None:
        self.timeout = timeout
        self.jar = http.cookiejar.CookieJar()
        self._opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def __call__(self, url: str, headers: dict[str, str]) -> Response:
        request = urllib.request.Request(url, headers=headers)  # noqa: S310
        try:
            with self._opener.open(request, timeout=self.timeout) as response:
                return self._response(response.status, response.geturl(), response)
        except urllib.error.HTTPError as exc:
            return self._response(exc.code, exc.geturl() or url, exc)

    @staticmethod
    def _response(status: int, url: str, response) -> Response:
        raw = response.read()
        if response.headers.get("Content-Encoding", "").lower() == "gzip" or raw[:2] == b"\x1f\x8b":
            with contextlib.suppress(OSError, EOFError):  # not really gzip: keep the bytes
                raw = gzip.decompress(raw)
        return Response(status, url, raw.decode("utf-8", errors="replace"))


# ---------------------------------------------------------------- client


class KinopoiskClient:
    """Fetches list pages one after another, with pauses and the stop rules of the task."""

    def __init__(
        self,
        transport: Transport | None = None,
        delay: float = DEFAULT_DELAY,
        sleep: Callable[[float], None] = time.sleep,
        monotonic: Callable[[], float] = time.monotonic,
        jitter: Callable[[float, float], float] = random.uniform,
    ) -> None:
        if delay < MIN_DELAY:
            raise ValueError(f"delay must be at least {MIN_DELAY:g} seconds")
        self._transport = transport or UrllibTransport()
        self._delay = delay
        self._sleep = sleep
        self._monotonic = monotonic
        self._jitter = jitter
        self._last_request: float | None = None
        self._headers = {
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
            "Accept-Encoding": "gzip",
        }

    def _pause(self) -> None:
        if self._last_request is None:
            return
        gap = max(MIN_DELAY, self._delay + self._jitter(-JITTER, JITTER))
        wait = gap - (self._monotonic() - self._last_request)
        if wait > 0:
            self._sleep(wait)

    def _get_once(self, url: str) -> Response:
        self._pause()
        try:
            return self._transport(url, self._headers)
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException) as exc:
            return Response(NETWORK_ERROR, url, type(exc).__name__)  # network trouble, retried
        finally:
            self._last_request = self._monotonic()

    def _get(self, url: str, where: str) -> Response:
        """One request; 429, 5xx and network errors are retried after growing pauses."""
        response = self._get_once(url)
        for pause in RETRY_PAUSES:
            if response.status != 429 and response.status < 500:
                break
            self._sleep(pause)
            response = self._get_once(url)
        if response.status == 429 or response.status >= 500:
            reason = (
                "ошибка сети" if response.status == NETWORK_ERROR else f"HTTP {response.status}"
            )
            raise KinopoiskStop(
                EXIT_BLOCKED,
                f"Кинопоиск недоступен ({reason}), прогон остановлен {where}; "
                "продолжится при следующем запуске",
            )
        if response.status >= 400:
            raise KinopoiskStop(
                EXIT_BLOCKED, f"Кинопоиск ответил HTTP {response.status}: {response.body[:200]}"
            )
        return response

    def check_robots(self) -> None:
        """Stop with code 3 if robots.txt forbids the list address for our User-Agent."""
        url = LIST_URL.format(page=2)
        try:
            response = self._get(ROBOTS_URL, "при чтении robots.txt")
        except KinopoiskStop as stop:
            if "HTTP 404" not in stop.message:
                raise
            return  # no robots.txt: nothing is forbidden
        parser = urllib.robotparser.RobotFileParser()
        parser.parse(response.body.splitlines())
        if not parser.can_fetch(USER_AGENT, url):
            raise KinopoiskStop(EXIT_BLOCKED, "robots.txt Кинопоиска запрещает сбор списка")

    def fetch_page(self, page: int) -> list[KpItem]:
        """The cards of list page ``page``; ``KinopoiskStop`` when the run has to end."""
        url = LIST_URL.format(page=page)
        where = f"на странице {page}"
        retried_sso = waited_captcha = False
        while True:
            response = self._get(url, where)
            kind = classify_page(response.url, response.body)
            if kind == "sso":
                if retried_sso:
                    raise KinopoiskStop(EXIT_BLOCKED, SSO_MESSAGE)
                retried_sso = True  # the cookies of this answer are sent by the next request
                continue
            if kind == "captcha":
                if waited_captcha:
                    raise KinopoiskStop(
                        EXIT_BLOCKED,
                        f"Кинопоиск показывает капчу, прогон остановлен на странице {page}; "
                        "продолжится при следующем запуске",
                    )
                waited_captcha = True
                self._sleep(CAPTCHA_PAUSE)
                continue
            break
        if not _is_requested_page(response.url, page):
            raise KinopoiskStop(
                EXIT_LAYOUT,
                f"запрошена страница {page}, а пришла другая: {response.url[:200]}",
            )
        items = parse_list_page(response.body)
        if not items:
            raise KinopoiskStop(EXIT_LAYOUT, NO_CARDS_MESSAGE.format(page=page))
        return items
