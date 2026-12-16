import gzip
import threading
import urllib.error
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from cinemate import __version__
from cinemate.kinopoisk import (
    CAPTCHA_PAUSE,
    LIST_URL,
    RETRY_PAUSES,
    USER_AGENT,
    KinopoiskClient,
    KinopoiskStop,
    Response,
    UrllibTransport,
    classify_page,
    parse_count,
    parse_list_page,
    parse_rating,
)

FIXTURES = Path(__file__).parent / "fixtures" / "kinopoisk"
LIST = (FIXTURES / "list.html").read_text(encoding="utf-8")
SSO = (FIXTURES / "sso.html").read_text(encoding="utf-8")
CAPTCHA = (FIXTURES / "captcha.html").read_text(encoding="utf-8")
NO_CARDS = (FIXTURES / "no_cards.html").read_text(encoding="utf-8")
SSO_URL = "https://sso.passport.yandex.ru/push?retpath=x"


def _card(
    kp="1",
    kind="film",
    title="Фильм",
    extra="",
    rating='<span class="a_kinopoiskValue__x">7.5</span>',
    votes="1 234 оценки",
):
    return (
        '<div data-test-id="movie-list-item">'
        f'<a href="/{kind}/{kp}/"><span class="a_mainTitle__x">{title}</span></a>{extra}'
        f"{rating}"
        f'<div class="a_srRoot__x">{votes}</div><span class="a_kinopoiskCount__x">1K</span>'
        "</div>"
    )


# ------------------------------------------------------------- parsing


def test_parse_fixture_page_fields():
    items = {i.kp_id: i for i in parse_list_page(LIST)}
    assert len(items) == 6
    green = items[435]
    assert (green.media_type, green.title, green.original_title) == (
        "movie",
        "Зеленая миля",
        "The Green Mile",
    )
    assert (green.year, green.rating) == (1999, 9.1)


def test_votes_come_from_the_screen_reader_text_not_the_shortened_count():
    green = next(i for i in parse_list_page(LIST) if i.kp_id == 435)
    assert green.votes == 1_115_981  # the visible count says "1 116K"
    assert "1 116K" in LIST


def test_series_range_gives_start_year_and_type():
    items = {i.kp_id: i for i in parse_list_page(LIST)}
    assert (items[404900].media_type, items[404900].year) == ("tv", 2008)
    assert (items[4531254].media_type, items[4531254].year) == ("tv", 2022)
    assert "2022–..." in LIST


def test_film_without_original_title():
    item = next(i for i in parse_list_page(LIST) if i.kp_id == 44386)
    assert item.original_title is None and item.year == 1971 and item.title


def test_film_without_rating_has_no_rating_or_votes():
    item = next(i for i in parse_list_page(LIST) if i.kp_id == 44745)
    assert item.rating is None and item.votes is None and item.title


def test_votes_text_is_the_second_srroot_not_the_rating_one():
    items = parse_list_page(_card(votes="3 012 860 оценок"))
    assert items[0].votes == 3_012_860


def test_votes_fall_back_to_the_shortened_count():
    html = (
        '<div data-test-id="movie-list-item"><a href="/film/9/"></a>'
        '<span class="a_kinopoiskValue__x">8,9</span>'
        '<div class="a_srRoot__x">Рейтинг Кинопоиска 8.9</div>'
        '<span class="a_kinopoiskCount__x">3 013K</span></div>'
    )
    item = parse_list_page(html)[0]
    assert (item.rating, item.votes) == (8.9, 3_013_000)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("3 012 860", 3_012_860),
        ("3\xa0012\xa0860", 3_012_860),
        ("3 012", 3012),
        ("3 013K", 3_013_000),
        ("1,5K", 1500),
        ("12K", 12_000),
        ("12К", 12_000),  # cyrillic K
        ("1,5", None),
        ("abc", None),
        ("", None),
    ],
)
def test_parse_count(text, expected):
    assert parse_count(text) == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("8.9", 8.9),
        ("8,9", 8.9),
        (" 10 ", 10.0),
        ("—", None),
        ("", None),
        ("0", None),
        ("11", None),
    ],
)
def test_parse_rating(text, expected):
    assert parse_rating(text) == expected


def test_parse_ignores_cards_without_a_film_link_and_hashes_in_class_names():
    html = (
        _card(kp="5", kind="series").replace("a_", "zz_")
        + '<div data-test-id="movie-list-item"></div>'
    )
    items = parse_list_page(html)
    assert [(i.kp_id, i.media_type) for i in items] == [(5, "tv")]


def test_classify_pages():
    assert classify_page(SSO_URL, SSO) == "sso"
    assert classify_page("https://www.kinopoisk.ru/showcaptcha?x=1", "") == "captcha"
    assert classify_page("https://www.kinopoisk.ru/checkcaptcha", "") == "captcha"
    assert classify_page("https://www.kinopoisk.ru/lists/movies/", CAPTCHA) == "captcha"
    assert classify_page("https://www.kinopoisk.ru/lists/movies/", LIST) == "page"
    assert classify_page("https://www.kinopoisk.ru/lists/movies/", NO_CARDS) == "page"


# ------------------------------------------------------------- client


class FakeWorld:
    """Scripted transport and clocks: sleeping advances time, nothing really waits."""

    def __init__(self, script):
        self.script = list(script)
        self.calls: list[tuple[str, dict]] = []
        self.sleeps: list[float] = []
        self.now = 1000.0
        self.request_times: list[float] = []

    def transport(self, url, headers):
        self.calls.append((url, headers))
        self.request_times.append(self.now)
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds

    def client(self, delay=4.0, jitter=lambda a, b: 0.0):
        return KinopoiskClient(
            transport=self.transport,
            delay=delay,
            sleep=self.sleep,
            monotonic=lambda: self.now,
            jitter=jitter,
        )


def _ok(page=2, body=LIST):
    return Response(200, LIST_URL.format(page=page), body)


def test_minimum_delay_is_enforced():
    with pytest.raises(ValueError):
        KinopoiskClient(delay=1.9)


def test_user_agent_gzip_and_pauses_between_requests():
    world = FakeWorld([_ok(1), _ok(2), _ok(3)])
    client = world.client()
    for page in (1, 2, 3):
        client.fetch_page(page)
    assert world.sleeps == [4.0, 4.0]  # nothing before the first request
    headers = world.calls[0][1]
    assert (
        headers["User-Agent"] == USER_AGENT == f"CineMate/{__version__} (+https://mycinemate.com)"
    )
    assert headers["Accept-Encoding"] == "gzip"


def test_pause_never_goes_below_the_minimum_even_with_jitter():
    world = FakeWorld([_ok(1), _ok(2), _ok(3)])
    client = world.client(delay=2.0, jitter=lambda a, b: a)  # worst case: -1 s
    for page in (1, 2, 3):
        client.fetch_page(page)
    assert all(s >= 2.0 for s in world.sleeps) and len(world.sleeps) == 2


def test_jitter_range_is_one_second():
    seen = []

    def jitter(a, b):
        seen.append((a, b))
        return 1.0

    world = FakeWorld([_ok(1), _ok(2)])
    client = world.client(jitter=jitter)
    client.fetch_page(1)
    client.fetch_page(2)
    assert seen == [(-1.0, 1.0)] and world.sleeps == [5.0]


def test_page_one_may_lose_its_page_parameter():
    world = FakeWorld([Response(200, "https://www.kinopoisk.ru/lists/movies/?sort=votes", LIST)])
    assert world.client().fetch_page(1)


def test_sso_page_is_retried_once_and_then_the_list_comes():
    world = FakeWorld([Response(200, SSO_URL, SSO), _ok(2)])
    assert world.client().fetch_page(2)
    assert [c[0] for c in world.calls] == [LIST_URL.format(page=2)] * 2
    assert world.sleeps == [4.0]


def test_sso_twice_stops_with_code_3_and_not_4():
    world = FakeWorld([Response(200, SSO_URL, SSO)] * 2)
    with pytest.raises(KinopoiskStop) as stop:
        world.client().fetch_page(2)
    assert stop.value.code == 3
    assert stop.value.message == (
        "Кинопоиск требует синхронизацию входа Яндекса — сбор без браузера невозможен"
    )
    assert len(world.calls) == 2


def test_captcha_by_redirect_waits_once_and_retries():
    world = FakeWorld([Response(200, "https://www.kinopoisk.ru/showcaptcha?r=1", CAPTCHA), _ok(2)])
    assert world.client().fetch_page(2)
    assert CAPTCHA_PAUSE in world.sleeps and len(world.calls) == 2


def test_captcha_by_html_twice_stops_with_the_message_and_code_3():
    page = Response(200, LIST_URL.format(page=7), CAPTCHA)
    world = FakeWorld([page, page])
    with pytest.raises(KinopoiskStop) as stop:
        world.client().fetch_page(7)
    assert stop.value.code == 3
    assert stop.value.message == (
        "Кинопоиск показывает капчу, прогон остановлен на странице 7; "
        "продолжится при следующем запуске"
    )
    assert world.sleeps.count(CAPTCHA_PAUSE) == 1


@pytest.mark.parametrize("status", [429, 500, 503])
def test_retries_with_growing_pauses_then_succeeds(status):
    world = FakeWorld([Response(status, "u", ""), Response(status, "u", ""), _ok(2)])
    assert world.client().fetch_page(2)
    assert world.sleeps == [30.0, 120.0]


def test_gives_up_after_three_retries_with_code_3():
    world = FakeWorld([Response(503, "u", "")] * 4)
    with pytest.raises(KinopoiskStop) as stop:
        world.client().fetch_page(5)
    assert stop.value.code == 3 and "на странице 5" in stop.value.message
    assert len(world.calls) == 4
    assert [s for s in world.sleeps if s in RETRY_PAUSES] == list(RETRY_PAUSES)


def test_network_errors_are_retried_like_5xx():
    world = FakeWorld([urllib.error.URLError("down"), TimeoutError(), _ok(2)])
    assert world.client().fetch_page(2)


def test_other_4xx_stops_with_the_start_of_the_answer():
    world = FakeWorld([Response(403, "u", "x" * 500)])
    with pytest.raises(KinopoiskStop) as stop:
        world.client().fetch_page(2)
    assert stop.value.code == 3
    assert stop.value.message == "Кинопоиск ответил HTTP 403: " + "x" * 200
    assert len(world.calls) == 1


def test_another_page_after_redirects_is_code_4():
    other = Response(200, "https://www.kinopoisk.ru/lists/movies/?sort=votes&page=5", LIST)
    with pytest.raises(KinopoiskStop) as stop:
        FakeWorld([other]).client().fetch_page(2)
    assert stop.value.code == 4
    home = Response(200, "https://www.kinopoisk.ru/", LIST)
    with pytest.raises(KinopoiskStop) as stop:
        FakeWorld([home]).client().fetch_page(2)
    assert stop.value.code == 4


def test_page_without_cards_is_code_4_with_the_message():
    with pytest.raises(KinopoiskStop) as stop:
        FakeWorld([_ok(9, NO_CARDS)]).client().fetch_page(9)
    assert stop.value.code == 4
    assert stop.value.message == (
        "на странице 9 не найдено ни одной карточки — вероятно, поменялась вёрстка Кинопоиска"
    )


def test_sso_and_captcha_pages_are_never_a_layout_error():
    for first in (Response(200, SSO_URL, SSO), Response(200, "https://x/showcaptcha", CAPTCHA)):
        with pytest.raises(KinopoiskStop) as stop:
            FakeWorld([first, first]).client().fetch_page(2)
        assert stop.value.code == 3


ROBOTS_OK = Response(
    200, "https://www.kinopoisk.ru/robots.txt", "User-agent: *\nDisallow: /name/\n"
)


def test_robots_allows_the_list():
    world = FakeWorld([ROBOTS_OK])
    world.client().check_robots()
    assert world.calls[0][0] == "https://www.kinopoisk.ru/robots.txt"


def test_robots_forbidding_the_list_stops_with_code_3():
    body = "User-agent: *\nDisallow: /lists/\n"
    world = FakeWorld([Response(200, "https://www.kinopoisk.ru/robots.txt", body)])
    with pytest.raises(KinopoiskStop) as stop:
        world.client().check_robots()
    assert stop.value.code == 3 and "robots.txt" in stop.value.message


def test_robots_forbidding_our_agent_by_name_stops():
    body = "User-agent: CineMate\nDisallow: /\n"
    world = FakeWorld([Response(200, "https://www.kinopoisk.ru/robots.txt", body)])
    with pytest.raises(KinopoiskStop):
        world.client().check_robots()


def test_missing_robots_allows_but_a_server_error_stops():
    FakeWorld([Response(404, "u", "")]).client().check_robots()
    with pytest.raises(KinopoiskStop) as stop:
        FakeWorld([Response(403, "u", "")]).client().check_robots()
    assert stop.value.code == 3


# ------------------------------------------------------------- transport (local server)


class _Handler(BaseHTTPRequestHandler):
    seen: list[dict] = []

    def log_message(self, *args):
        pass

    def do_GET(self):  # noqa: N802
        type(self).seen.append({"cookie": self.headers.get("Cookie"), "path": self.path})
        if self.path == "/start":
            self.send_response(302)
            self.send_header("Set-Cookie", "yandexuid=42; Path=/")
            self.send_header("Location", "/final?x=1")
            self.end_headers()
        elif self.path.startswith("/final"):
            body = gzip.compress("привет".encode())
            self.send_response(200)
            self.send_header("Content-Encoding", "gzip")
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.end_headers()
            self.wfile.write(b"nope")


@pytest.fixture
def local_server():
    _Handler.seen = []
    server = HTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()
    thread.join(timeout=5)


def test_transport_follows_redirects_unzips_and_keeps_cookies(local_server):
    transport = UrllibTransport(timeout=5)
    first = transport(local_server + "/start", {"Accept-Encoding": "gzip"})
    assert (first.status, first.body, first.url) == (200, "привет", local_server + "/final?x=1")
    transport(local_server + "/final", {})
    assert _Handler.seen[0]["cookie"] is None
    assert _Handler.seen[1]["cookie"] == "yandexuid=42"  # sent on the redirect
    assert _Handler.seen[-1]["cookie"] == "yandexuid=42"  # and with the next request


def test_a_new_transport_starts_without_cookies(local_server):
    UrllibTransport(timeout=5)(local_server + "/start", {})
    UrllibTransport(timeout=5)(local_server + "/final", {})
    assert _Handler.seen[-1]["cookie"] is None


def test_transport_returns_http_errors_as_responses(local_server):
    response = UrllibTransport(timeout=5)(local_server + "/missing", {})
    assert (response.status, response.body) == (404, "nope")
