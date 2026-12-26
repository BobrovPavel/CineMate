"""Minimal TMDB client: movie metadata in Russian, multi-search and details by TMDB pair."""

import base64
import contextlib
import http.client
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Container, Iterable, Iterator
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from datetime import date, timedelta

API_BASE = "https://api.themoviedb.org/3"
TIMEOUT = 10.0
MAX_REQUESTS_PER_SECOND = 20
DEFAULT_WORKERS = 8
MAX_WORKERS = 16
DEFAULT_RPS = MAX_REQUESTS_PER_SECOND
MAX_RPS = 35
BULK_CONSECUTIVE_429 = 5  # bulk commands stop after this many 429 in a row
MAX_CONSECUTIVE_429 = 2  # API default: one retry after a 429, the second one in a row fails
DEFAULT_RETRY_AFTER = 1.0
MAX_RETRY_AFTER = 10.0
MEDIA_TYPES = ("movie", "tv")
CHANGES_WINDOW_DAYS = 14  # TMDB rejects a /changes window longer than this

HttpGet = Callable[[str], tuple[int, bytes]]


class TmdbError(Exception):
    """A TMDB request failed. Messages never contain the API key or the request URL."""


class TmdbRateLimited(TmdbError):
    """TMDB answered 429; ``retry_after`` is the pause (seconds) it asked for."""

    def __init__(self, retry_after: float = DEFAULT_RETRY_AFTER) -> None:
        super().__init__("TMDB rate limit exceeded (HTTP 429); progress is saved, rerun later")
        self.retry_after = retry_after


@dataclass(frozen=True)
class TmdbSearchItem:
    tmdb_type: str
    tmdb_id: int
    title: str
    original_title: str | None
    year: int | None
    poster_path: str | None


# Roles stored in ``movie_credits`` with the number of people kept for each (``None`` = all).
CREDIT_LIMITS: dict[str, int | None] = {
    "cast": 15,
    "director": None,
    "creator": None,
    "writer": 3,
    "producer": 3,
    "composer": 1,
}
CREDIT_JOBS = {
    "director": {"Director"},
    "writer": {"Writer", "Screenplay"},
    "producer": {"Producer"},
    "composer": {"Original Music Composer"},
}
CERTIFICATION_COUNTRIES = {"ru": "RU"}  # language -> country; every other language uses US
DEFAULT_CERTIFICATION_COUNTRY = "US"


def certification_country_for(language: str | None) -> str:
    """Country whose age rating is shown to a user of ``language`` (``RU`` for ``ru``, else US)."""
    return CERTIFICATION_COUNTRIES.get((language or "").lower()[:2], DEFAULT_CERTIFICATION_COUNTRY)


@dataclass(frozen=True)
class TmdbCredit:
    person_id: int
    name: str
    profile_path: str | None
    role: str  # a key of CREDIT_LIMITS
    character: str | None
    order: int  # position within the role


#: TMDB's kinds of access (``flatrate`` ...) -> the names we keep; any other kind is dropped.
WATCH_KINDS = {
    "flatrate": "subscription",
    "free": "free",
    "ads": "ads",
    "rent": "rent",
    "buy": "buy",
}


@dataclass(frozen=True)
class TmdbWatchProvider:
    """A streaming service of a ``watch/providers`` answer."""

    id: int
    name: str
    logo_path: str | None
    display_priority: int


@dataclass(frozen=True)
class TmdbWatch:
    """``watch/providers`` of one title: ``countries[CC][kind]`` is the service ids in TMDB's order.

    Countries without any service are left out; an empty ``countries`` is "TMDB has nothing".
    """

    countries: dict[str, dict[str, list[int]]] = field(default_factory=dict)
    providers: list[TmdbWatchProvider] = field(default_factory=list)


@dataclass(frozen=True)
class TmdbDetails:
    tmdb_type: str
    tmdb_id: int
    title: str
    original_title: str | None
    year: int | None
    poster_path: str | None
    runtime: int | None
    genres: list[str] = field(default_factory=list)
    imdb_id: str | None = None
    title_ru: str | None = None
    overview_ru: str | None = None
    overview: str | None = None
    popularity: float | None = None
    genre_ids: list[int] = field(default_factory=list)
    collection: tuple[int, str] | None = None  # (id, name)
    companies: list[tuple[int, str, str | None]] = field(default_factory=list)  # id, name, logo
    countries: list[str] = field(default_factory=list)  # ISO 3166-1
    original_language: str | None = None  # ISO 639-1
    vote_average: float | None = None
    vote_count: int | None = None
    budget: int | None = None
    revenue: int | None = None
    tagline: str | None = None
    tagline_ru: str | None = None
    number_of_seasons: int | None = None
    number_of_episodes: int | None = None
    # Filled only by ``fetch_details(extended=True)``; ``extended`` tells "asked" from "empty".
    extended: bool = False
    credits: list[TmdbCredit] = field(default_factory=list)
    keywords: list[tuple[int, str]] = field(default_factory=list)  # id, name
    certification: tuple[str, str] | None = None  # (country, rating)
    certification_us: str | None = None
    certification_ru: str | None = None
    release_date: date | None = None  # TMDB release_date (movie) / first_air_date (tv)
    # Filled only by ``fetch_details(watch=True)``; ``None`` = not asked
    watch: TmdbWatch | None = None


def _parse_retry_after(value: str | None) -> float:
    try:
        seconds = float(value) if value is not None else DEFAULT_RETRY_AFTER
    except ValueError:
        return DEFAULT_RETRY_AFTER
    return min(max(seconds, 0.0), MAX_RETRY_AFTER)


def _int_or_none(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _year(date: object) -> int | None:
    """Year of a ``YYYY-MM-DD`` date string, ``None`` if empty or malformed."""
    if isinstance(date, str) and len(date) >= 4 and date[:4].isdigit():
        return int(date[:4])
    return None


def _date(value: object) -> date | None:
    """A ``YYYY-MM-DD`` date string as a date, ``None`` if empty or malformed."""
    if isinstance(value, str) and len(value) >= 10:
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def date_windows(
    start: date, end: date, days: int = CHANGES_WINDOW_DAYS
) -> list[tuple[date, date]]:
    """Split ``start..end`` (inclusive) into consecutive windows of at most ``days`` days."""
    windows = []
    while start <= end:
        stop = min(start + timedelta(days=days - 1), end)
        windows.append((start, stop))
        start = stop + timedelta(days=1)
    return windows


def urllib_get(url: str) -> tuple[int, bytes]:
    """Default transport: return ``(status, body)``; HTTP error statuses are returned."""
    try:
        with urllib.request.urlopen(url, timeout=TIMEOUT) as response:  # noqa: S310
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 429:
            raise TmdbRateLimited(_parse_retry_after(exc.headers.get("Retry-After"))) from None
        return exc.code, b""
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        # The original exception may mention the URL (and so the key); keep only its type.
        raise TmdbError(f"TMDB request failed: {type(exc).__name__}") from None


ConnectionFactory = Callable[[str, float], http.client.HTTPSConnection]


def _https_connection(host: str, timeout: float) -> http.client.HTTPSConnection:
    """HTTPS connection to ``host``, via ``HTTPS_PROXY`` (CONNECT) unless ``NO_PROXY`` skips it."""
    proxy = urllib.request.getproxies().get("https")
    if not proxy or urllib.request.proxy_bypass(host):
        return http.client.HTTPSConnection(host, timeout=timeout)
    parts = urllib.parse.urlsplit(proxy if "//" in proxy else f"//{proxy}")
    connection = http.client.HTTPSConnection(
        parts.hostname or "", parts.port or 8080, timeout=timeout
    )
    headers = {}
    if parts.username:
        credentials = (
            f"{urllib.parse.unquote(parts.username)}:{urllib.parse.unquote(parts.password or '')}"
        )
        headers["Proxy-Authorization"] = "Basic " + base64.b64encode(credentials.encode()).decode()
    connection.set_tunnel(host, headers=headers)
    return connection


class PersistentTransport:
    """Default TMDB transport: one kept-alive HTTPS connection per thread and host.

    A broken connection (reset, timeout, closed by the server) is replaced and the request is
    repeated once on the new one. Same contract as ``urllib_get``: ``(status, body)``, a 429 raises
    ``TmdbRateLimited``, other failures ``TmdbError`` without the URL (it holds the API key).
    """

    def __init__(
        self,
        connection_factory: ConnectionFactory = _https_connection,
        timeout: float = TIMEOUT,
    ) -> None:
        self._factory = connection_factory
        self._timeout = timeout
        self._local = threading.local()

    def _connection(self, host: str) -> http.client.HTTPSConnection:
        connections = self._local.__dict__.setdefault("connections", {})
        if host not in connections:
            connections[host] = self._factory(host, self._timeout)
        return connections[host]

    def _drop(self, host: str) -> None:
        connection = self._local.__dict__.setdefault("connections", {}).pop(host, None)
        if connection is not None:
            with contextlib.suppress(Exception):  # already broken, nothing to save
                connection.close()

    def __call__(self, url: str) -> tuple[int, bytes]:
        parts = urllib.parse.urlsplit(url)
        target = f"{parts.path}?{parts.query}" if parts.query else parts.path
        failure: Exception | None = None
        for _ in range(2):
            try:
                connection = self._connection(parts.netloc)
                connection.request("GET", target)
                response = connection.getresponse()
                body = response.read()
            except (http.client.HTTPException, OSError) as exc:
                self._drop(parts.netloc)
                failure = exc
                continue
            if response.will_close:
                self._drop(parts.netloc)
            if response.status == 429:
                raise TmdbRateLimited(_parse_retry_after(response.getheader("Retry-After")))
            return response.status, body
        # The original exception may mention the URL (and so the key); keep only its type.
        raise TmdbError(f"TMDB request failed: {type(failure).__name__}") from None


class TmdbClient:
    """Thin TMDB v3 client.

    Requests are spaced to at most ``requests_per_second`` per client (and so per process, as the
    app keeps one), whatever the number of threads. A 429 answer shifts the shared limiter by
    ``Retry-After``, so every thread pauses, and the request is repeated; the
    ``max_consecutive_429``-th 429 in a row (counted over all threads) raises ``TmdbRateLimited``.
    """

    def __init__(
        self,
        api_key: str,
        http_get: HttpGet | None = None,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
        requests_per_second: float = MAX_REQUESTS_PER_SECOND,
        max_consecutive_429: int = MAX_CONSECUTIVE_429,
    ) -> None:
        if not api_key:
            raise ValueError("api_key must not be empty")
        if not requests_per_second > 0:
            raise ValueError("requests_per_second must be > 0")
        if max_consecutive_429 < 1:
            raise ValueError("max_consecutive_429 must be >= 1")
        self._api_key = api_key
        self._http_get = http_get or PersistentTransport()
        self._clock = clock
        self._sleep = sleep
        self._interval = 1.0 / requests_per_second
        self._max_429 = max_consecutive_429
        self._lock = threading.Lock()
        self._next_slot = 0.0
        self._streak_429 = 0
        self._pause_epoch = 0

    def __repr__(self) -> str:
        return "TmdbClient(api_key='***')"

    def _throttle(self) -> None:
        with self._lock:
            now = self._clock()
            wait = self._next_slot - now
            self._next_slot = max(now, self._next_slot) + self._interval
        if wait > 0:
            self._sleep(wait)

    def _rate_limited(self, retry_after: float, epoch: int) -> None:
        """Pause every thread for ``retry_after`` after a 429 of a request sent in ``epoch``.

        Requests in flight when a pause starts all come back with 429 together; only the first of
        them counts towards the streak, the rest (older ``epoch``) just keep the pause. The
        ``max_consecutive_429``-th counted 429 in a row raises.
        """
        with self._lock:
            self._next_slot = max(self._next_slot, self._clock() + retry_after)
            if epoch != self._pause_epoch:
                return
            self._pause_epoch += 1
            self._streak_429 += 1
            if self._streak_429 >= self._max_429:
                self._streak_429 = 0
                raise TmdbRateLimited(retry_after)

    def _succeeded(self) -> None:
        with self._lock:
            self._streak_429 = 0

    def _send(self, url: str) -> tuple[int, bytes]:
        self._throttle()
        try:
            return self._http_get(url)
        except TmdbError:
            raise
        except Exception as exc:
            raise TmdbError(f"TMDB request failed: {type(exc).__name__}") from None

    def _get_json(self, path: str, **params: str | int | bool) -> dict | None:
        """GET ``path``; ``None`` on 404, ``TmdbError`` on anything but a JSON object."""
        query = urllib.parse.urlencode({"api_key": self._api_key, **params})
        url = f"{API_BASE}{path}?{query}"
        while True:
            epoch = self._pause_epoch
            try:
                status, body = self._send(url)
            except TmdbRateLimited as exc:
                self._rate_limited(exc.retry_after, epoch)
                continue
            if status != 429:
                break
            self._rate_limited(DEFAULT_RETRY_AFTER, epoch)
        self._succeeded()
        if status == 404:
            return None
        if status != 200:
            raise TmdbError(f"TMDB returned HTTP {status}")
        try:
            data = json.loads(body)
        except ValueError:
            raise TmdbError("TMDB returned invalid JSON") from None
        if not isinstance(data, dict):
            raise TmdbError("TMDB returned an unexpected response")
        return data

    def search(self, query: str, language: str, page: int = 1) -> list[TmdbSearchItem]:
        """Search movies and TV shows (``/search/multi``); people and adult titles are dropped."""
        data = self._get_json(
            "/search/multi", query=query, language=language, page=page, include_adult="false"
        )
        results = (data or {}).get("results")
        if not isinstance(results, list):
            return []
        items = []
        for raw in results:
            if not isinstance(raw, dict) or raw.get("media_type") not in MEDIA_TYPES:
                continue
            item = self._search_item(raw)
            if item is not None:
                items.append(item)
        return items

    def find_by_imdb(self, imdb_id: str) -> TmdbSearchItem | None:
        """The movie (else TV show) TMDB has for an IMDb id (``/find``), ``None`` if none."""
        data = self._get_json(
            f"/find/{urllib.parse.quote(imdb_id, safe='')}", external_source="imdb_id"
        )
        for media_type in MEDIA_TYPES:
            results = (data or {}).get(f"{media_type}_results")
            for raw in results if isinstance(results, list) else []:
                if isinstance(raw, dict):
                    item = self._search_item({**raw, "media_type": media_type})
                    if item is not None:
                        return item
        return None

    @staticmethod
    def _search_item(raw: dict) -> TmdbSearchItem | None:
        tmdb_id = _int_or_none(raw.get("id"))
        tv = raw["media_type"] == "tv"
        title = raw.get("name" if tv else "title")
        if tmdb_id is None or not title:
            return None
        return TmdbSearchItem(
            tmdb_type=raw["media_type"],
            tmdb_id=tmdb_id,
            title=title,
            original_title=raw.get("original_name" if tv else "original_title") or None,
            year=_year(raw.get("first_air_date" if tv else "release_date")),
            poster_path=raw.get("poster_path") or None,
        )

    def fetch_details(
        self,
        tmdb_type: str,
        tmdb_id: int,
        extended: bool = False,
        certification_country: str = DEFAULT_CERTIFICATION_COUNTRY,
        watch: bool = False,
    ) -> TmdbDetails | None:
        """English details plus the Russian translation of title and overview, if any.

        One request: ``/{movie|tv}/{id}?append_to_response=external_ids,translations``.
        With ``extended`` the same request also asks for the credits (``aggregate_credits`` for
        TV), keywords and age ratings (``release_dates`` / ``content_ratings``); they are parsed
        into ``credits``, ``keywords`` and ``certification`` (``certification_country`` first,
        then US). With ``watch`` the same request also asks for ``watch/providers`` (where to
        watch, JustWatch data) and ``details.watch`` is filled. ``None`` if TMDB does not know
        the pair.
        """
        if tmdb_type not in MEDIA_TYPES:
            raise ValueError(f"unknown tmdb_type: {tmdb_type!r}")
        tv = tmdb_type == "tv"
        append = "external_ids,translations"
        if extended:
            append += ",aggregate_credits" if tv else ",credits"
            append += ",keywords," + ("content_ratings" if tv else "release_dates")
        if watch:
            append += ",watch/providers"
        data = self._get_json(
            f"/{tmdb_type}/{int(tmdb_id)}", language="en-US", append_to_response=append
        )
        if data is None:
            return None
        title = data.get("name" if tv else "title")
        if not title:
            raise TmdbError("TMDB returned an unexpected response")
        external = data.get("external_ids")
        imdb_id = (external.get("imdb_id") if isinstance(external, dict) else None) or data.get(
            "imdb_id"
        )
        if tv:
            runtimes = data.get("episode_run_time")
            runtime = runtimes[0] if isinstance(runtimes, list) and runtimes else None
        else:
            runtime = data.get("runtime")
        genres = [
            g["name"] for g in data.get("genres") or [] if isinstance(g, dict) and g.get("name")
        ]
        genre_ids = [
            g["id"]
            for g in data.get("genres") or []
            if isinstance(g, dict) and _int_or_none(g.get("id")) is not None
        ]
        title_ru, overview_ru, tagline_ru = self._russian(data.get("translations"), tv)
        original_title = data.get("original_name" if tv else "original_title") or None
        original_language = data.get("original_language") or None
        if title_ru is None and original_language == "ru":
            # TMDB leaves the Russian translation empty when it equals the original title
            title_ru = original_title
        return TmdbDetails(
            tmdb_type=tmdb_type,
            tmdb_id=int(tmdb_id),
            title=title,
            original_title=original_title,
            year=_year(data.get("first_air_date" if tv else "release_date")),
            release_date=_date(data.get("first_air_date" if tv else "release_date")),
            poster_path=data.get("poster_path") or None,
            runtime=_int_or_none(runtime) or None,
            genres=genres,
            imdb_id=imdb_id or None,
            title_ru=title_ru,
            overview_ru=overview_ru,
            overview=data.get("overview") or None,
            popularity=float(pop)
            if isinstance(pop := data.get("popularity"), int | float)
            else None,
            genre_ids=genre_ids,
            collection=self._collection(data.get("belongs_to_collection")),
            companies=self._companies(data.get("production_companies")),
            countries=self._countries(data, tv),
            original_language=original_language,
            vote_average=float(avg)
            if isinstance(avg := data.get("vote_average"), int | float)
            else None,
            vote_count=_int_or_none(data.get("vote_count")),
            budget=_int_or_none(data.get("budget")) or None,
            revenue=_int_or_none(data.get("revenue")) or None,
            tagline=data.get("tagline") or None,
            tagline_ru=tagline_ru,
            number_of_seasons=_int_or_none(data.get("number_of_seasons")),
            number_of_episodes=_int_or_none(data.get("number_of_episodes")),
            watch=self._watch(data.get("watch/providers")) if watch else None,
            **(self._extended(data, tv, certification_country) if extended else {}),
        )

    @staticmethod
    def _watch(raw: object) -> TmdbWatch:
        """Parse ``watch/providers``: ``results[CC]`` holds ``flatrate``/``free``/``ads``/``rent``/
        ``buy`` lists of services. Unknown kinds, malformed entries and countries without a
        service are skipped; a service listed twice in one kind counts once."""
        results = raw.get("results") if isinstance(raw, dict) else None
        countries: dict[str, dict[str, list[int]]] = {}
        providers: dict[int, TmdbWatchProvider] = {}
        for code, entry in results.items() if isinstance(results, dict) else ():
            if not isinstance(entry, dict) or not isinstance(code, str):
                continue
            if not re.fullmatch(r"[A-Z]{2}", code):
                continue
            kinds: dict[str, list[int]] = {}
            for tmdb_kind, kind in WATCH_KINDS.items():
                ids: list[int] = []
                for item in entry.get(tmdb_kind) or []:
                    if not isinstance(item, dict):
                        continue
                    pid = _int_or_none(item.get("provider_id"))
                    name = item.get("provider_name")
                    if pid is None or not isinstance(name, str) or not name.strip():
                        continue
                    if pid not in ids:
                        ids.append(pid)
                    priority = _int_or_none(item.get("display_priority"))
                    known = providers.get(pid)
                    if known is None or (
                        priority is not None and priority < known.display_priority
                    ):
                        logo = item.get("logo_path")
                        providers[pid] = TmdbWatchProvider(
                            id=pid,
                            name=name.strip(),
                            logo_path=logo if isinstance(logo, str) and logo else None,
                            display_priority=priority if priority is not None else 1000,
                        )
                if ids:
                    kinds[kind] = ids
            if kinds:
                countries[code] = kinds
        return TmdbWatch(countries=countries, providers=list(providers.values()))

    @classmethod
    def _extended(cls, data: dict, tv: bool, country: str) -> dict:
        ratings = cls._certifications(data, tv)
        return {
            "extended": True,
            "credits": cls._credits(data, tv),
            "keywords": cls._keywords(data.get("keywords"), tv),
            "certification": cls._certification(data, tv, country),
            "certification_us": ratings.get("US"),
            "certification_ru": ratings.get("RU"),
        }

    @staticmethod
    def _keywords(raw: object, tv: bool) -> list[tuple[int, str]]:
        """``keywords.results`` for TV, ``keywords.keywords`` for movies."""
        items = raw.get("results" if tv else "keywords") if isinstance(raw, dict) else None
        return [
            (k["id"], k["name"])
            for k in items or []
            if isinstance(k, dict) and _int_or_none(k.get("id")) is not None and k.get("name")
        ]

    @staticmethod
    def _certifications(data: dict, tv: bool) -> dict[str, str]:
        """Country code -> the first non-empty age rating of that country."""
        block = data.get("content_ratings" if tv else "release_dates")
        results = block.get("results") if isinstance(block, dict) else None
        found: dict[str, str] = {}
        for entry in results or []:
            if not isinstance(entry, dict) or not isinstance(entry.get("iso_3166_1"), str):
                continue
            if tv:
                values = [entry.get("rating")]
            else:
                values = [
                    r.get("certification")
                    for r in entry.get("release_dates") or []
                    if isinstance(r, dict)
                ]
            rating = next((v for v in values if isinstance(v, str) and v.strip()), None)
            if rating:
                found.setdefault(entry["iso_3166_1"], rating.strip())
        return found

    @classmethod
    def _certification(cls, data: dict, tv: bool, country: str) -> tuple[str, str] | None:
        """``(country, rating)``: the first non-empty rating of ``country``, else of US."""
        found = cls._certifications(data, tv)
        for code in (country, DEFAULT_CERTIFICATION_COUNTRY):
            if code in found:
                return code, found[code]
        return None

    @staticmethod
    def _credits(data: dict, tv: bool) -> list[TmdbCredit]:
        """People of the movie, limited per role (see ``CREDIT_LIMITS``).

        Movies: ``credits`` (cast by ``order``, crew by ``job``). TV: ``created_by`` of the base
        answer are the creators and ``aggregate_credits`` give the cast and crew (``roles`` /
        ``jobs`` lists); TV directors are not kept, there are too many of them.
        """
        block = data.get("aggregate_credits" if tv else "credits")
        block = block if isinstance(block, dict) else {}

        def person(raw: object) -> tuple[int, str, str | None] | None:
            if not isinstance(raw, dict) or _int_or_none(raw.get("id")) is None:
                return None
            if not raw.get("name"):
                return None
            return raw["id"], raw["name"], raw.get("profile_path") or None

        by_role: dict[str, list[tuple[tuple[int, str, str | None], str | None]]] = {}

        def add(role: str, raw: object, character: str | None = None) -> None:
            info = person(raw)
            entries = by_role.setdefault(role, [])
            if info is not None and all(e[0][0] != info[0] for e in entries):
                entries.append((info, character))

        for raw in data.get("created_by") or []:
            add("creator", raw)
        cast = [c for c in block.get("cast") or [] if isinstance(c, dict)]
        cast.sort(key=lambda c: c["order"] if _int_or_none(c.get("order")) is not None else 10**9)
        for raw in cast:
            if tv:
                roles = [r for r in raw.get("roles") or [] if isinstance(r, dict)]
                character = next((r["character"] for r in roles if r.get("character")), None)
            else:
                character = raw.get("character")
            add("cast", raw, character or None)
        for raw in block.get("crew") or []:
            if not isinstance(raw, dict):
                continue
            if tv:
                jobs = {j.get("job") for j in raw.get("jobs") or [] if isinstance(j, dict)}
            else:
                jobs = {raw.get("job")}
            for role, names in CREDIT_JOBS.items():
                if jobs & names and not (tv and role == "director"):
                    add(role, raw)
        credits = []
        for role, limit in CREDIT_LIMITS.items():
            for order, ((person_id, name, profile), character) in enumerate(
                by_role.get(role, [])[:limit]
            ):
                credits.append(TmdbCredit(person_id, name, profile, role, character, order))
        return credits

    def changes(self, tmdb_type: str, start: date, end: date) -> Iterator[int]:
        """Ids of records of ``tmdb_type`` created or changed in ``start..end`` (inclusive).

        Walks every page of ``/{movie|tv}/changes``; windows over 14 days are split into parts.
        ``adult`` records are skipped and an id seen twice (windows may overlap in time) is
        yielded once.
        """
        if tmdb_type not in MEDIA_TYPES:
            raise ValueError(f"unknown tmdb_type: {tmdb_type!r}")
        seen: set[int] = set()
        for window_start, window_end in date_windows(start, end):
            page, total_pages = 1, 1
            while page <= total_pages:
                data = self._get_json(
                    f"/{tmdb_type}/changes",
                    start_date=window_start.isoformat(),
                    end_date=window_end.isoformat(),
                    page=page,
                )
                results = (data or {}).get("results")
                if data is None or not isinstance(results, list):
                    raise TmdbError("TMDB returned an unexpected response")
                pages = _int_or_none(data.get("total_pages"))
                total_pages = pages if pages is not None else page
                page += 1
                for raw in results:
                    tmdb_id = _int_or_none(raw.get("id")) if isinstance(raw, dict) else None
                    if tmdb_id is None or raw.get("adult") is True or tmdb_id in seen:
                        continue
                    seen.add(tmdb_id)
                    yield tmdb_id

    def fetch_collection_name_ru(self, collection_id: int) -> str | None:
        """The collection name in Russian (``/collection/{id}?language=ru-RU``).

        TMDB answers with the original name when it has no translation, so the caller must
        check the script. ``None`` if the collection is unknown or the name is empty.
        """
        data = self._get_json(f"/collection/{int(collection_id)}", language="ru-RU")
        name = data.get("name") if isinstance(data, dict) else None
        return name.strip() if isinstance(name, str) and name.strip() else None

    @staticmethod
    def _collection(raw: object) -> tuple[int, str] | None:
        if not isinstance(raw, dict) or _int_or_none(raw.get("id")) is None or not raw.get("name"):
            return None
        return raw["id"], raw["name"]

    @staticmethod
    def _companies(raw: object) -> list[tuple[int, str, str | None]]:
        return [
            (c["id"], c["name"], c.get("logo_path") or None)
            for c in raw or []
            if isinstance(c, dict) and _int_or_none(c.get("id")) is not None and c.get("name")
        ]

    @staticmethod
    def _countries(data: dict, tv: bool) -> list[str]:
        """ISO 3166-1 codes: ``origin_country`` for TV, ``production_countries`` for movies."""
        if tv:
            codes = data.get("origin_country") or []
        else:
            codes = [
                c.get("iso_3166_1")
                for c in data.get("production_countries") or []
                if isinstance(c, dict)
            ]
        return [code for code in codes if isinstance(code, str) and code]

    @staticmethod
    def _russian(translations: object, tv: bool) -> tuple[str | None, str | None, str | None]:
        """Title, overview and tagline from the ``ru`` entry of ``translations``; ``None`` for
        an empty one."""
        entries = translations.get("translations") if isinstance(translations, dict) else None
        for entry in entries or []:
            if isinstance(entry, dict) and entry.get("iso_639_1") == "ru":
                data = entry.get("data")
                if not isinstance(data, dict):
                    return None, None, None
                return (
                    data.get("name" if tv else "title") or None,
                    data.get("overview") or None,
                    data.get("tagline") or None,
                )
        return None, None, None


def fetch_many(
    client: TmdbClient,
    items: Iterable[tuple[str, int]],
    workers: int = DEFAULT_WORKERS,
    extended: Container[tuple[str, int]] = (),
    watch: bool = False,
) -> Iterator[tuple[tuple[str, int], TmdbDetails | None]]:
    """``client.fetch_details`` for each ``(tmdb_type, tmdb_id)``, ``workers`` at a time.

    Pairs in ``extended`` are requested with ``extended=True``; with ``watch`` every request
    also asks for ``watch/providers``.

    Yields ``((tmdb_type, tmdb_id), details)`` in completion order, in the calling thread (so the
    caller may use a database session there); ``details`` is ``None`` for a 404. At most
    ``2 * workers`` requests are submitted ahead. When a request fails (any exception, including
    ``KeyboardInterrupt`` in the caller or a worker) nothing new is sent, requests already running
    finish and their results are yielded, then the first error is raised. ``workers == 1`` runs
    in the calling thread, one request after another.
    """
    if workers < 1:
        raise ValueError("workers must be >= 1")

    def fetch(pair: tuple[str, int]) -> TmdbDetails | None:
        options = {"extended": True} if pair in extended else {}
        if watch:
            options["watch"] = True
        return client.fetch_details(*pair, **options)

    if workers == 1:
        for pair in items:
            yield pair, fetch(pair)
        return
    iterator = iter(items)
    pending: dict[Future, tuple[str, int]] = {}
    error: BaseException | None = None
    executor = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="tmdb")
    try:
        while True:
            while error is None and len(pending) < 2 * workers:
                pair = next(iterator, None)
                if pair is None:
                    break
                pending[executor.submit(fetch, pair)] = pair
            if not pending:
                break
            try:
                done, _ = wait(pending, return_when=FIRST_COMPLETED)
            except BaseException as exc:  # noqa: BLE001 - Ctrl+C while waiting
                error, done = error or exc, set()
            for future in done:
                pair = pending.pop(future)
                if future.cancelled():
                    continue
                try:
                    details = future.result()
                except BaseException as exc:  # noqa: BLE001 - a worker may raise anything
                    error = error or exc
                else:
                    yield pair, details
            if error is not None:
                for future in list(pending):
                    if future.cancel():
                        del pending[future]
        if error is not None:
            raise error
    finally:
        executor.shutdown(wait=True, cancel_futures=True)
