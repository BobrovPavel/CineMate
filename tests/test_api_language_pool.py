"""Page language and recommendation pool: the pool at session creation, the follow-the-language
rule below the ratings threshold, and the explicit choice in the profile."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from cinemate.api.app import create_app
from cinemate.db.models import Movie, User
from cinemate.services.users import POOL_FOLLOWS_LANGUAGE_BELOW


@pytest.fixture
def client():
    app = create_app("sqlite:///:memory:")
    with TestClient(app) as c:
        c.app_state = app.state
        yield c


def _movies(client, n):
    with client.app_state.session_factory() as session:
        for i in range(1, n + 1):
            session.add(Movie(id=i, title=f"M{i}"))
        session.commit()


def _rate(client, n):
    for i in range(1, n + 1):
        assert client.post("/api/ratings", json={"movie_id": i, "value": 1}).status_code == 200


def test_session_pool_from_page_language_header(client):
    r = client.post("/api/session", headers={"X-Page-Lang": "ru"})
    assert r.json()["pool"] == "ru"


def test_session_page_language_beats_cookie_and_browser(client):
    client.cookies.set("cinemate_lang", "ru")
    r = client.post("/api/session", headers={"X-Page-Lang": "en", "Accept-Language": "ru"})
    assert r.json()["pool"] == "world"


def test_session_without_header_falls_back_to_cookie_then_browser(client):
    assert client.post("/api/session", headers={"Accept-Language": "ru"}).json()["pool"] == "ru"
    other = TestClient(client.app)
    other.cookies.set("cinemate_lang", "ru")
    assert other.post("/api/session").json()["pool"] == "ru"


def test_unknown_page_language_is_ignored(client):
    r = client.post("/api/session", headers={"X-Page-Lang": "xx", "Accept-Language": "ru"})
    assert r.json()["pool"] == "ru"


def test_language_switch_moves_pool_before_threshold(client):
    client.post("/api/session", headers={"X-Page-Lang": "ru"})
    r = client.post("/api/session/language", json={"lang": "en"})
    assert r.json()["pool"] == "world"
    assert client.post("/api/session/language", json={"lang": "ru"}).json()["pool"] == "ru"


def test_language_switch_moves_pool_just_below_threshold(client):
    _movies(client, POOL_FOLLOWS_LANGUAGE_BELOW)
    client.post("/api/session", headers={"X-Page-Lang": "ru"})
    _rate(client, POOL_FOLLOWS_LANGUAGE_BELOW - 1)
    assert client.post("/api/session/language", json={"lang": "en"}).json()["pool"] == "world"


def test_language_switch_keeps_pool_from_threshold(client):
    _movies(client, POOL_FOLLOWS_LANGUAGE_BELOW)
    client.post("/api/session", headers={"X-Page-Lang": "ru"})
    _rate(client, POOL_FOLLOWS_LANGUAGE_BELOW)
    assert client.post("/api/session/language", json={"lang": "en"}).json()["pool"] == "ru"


def test_language_switch_rejects_unknown_language(client):
    client.post("/api/session")
    assert client.post("/api/session/language", json={"lang": "xx"}).status_code == 422


def test_language_switch_needs_session(client):
    assert client.post("/api/session/language", json={"lang": "en"}).status_code == 401


def test_explicit_pool_choice_works_after_threshold(client):
    _movies(client, POOL_FOLLOWS_LANGUAGE_BELOW)
    client.post("/api/session", headers={"X-Page-Lang": "ru"})
    _rate(client, POOL_FOLLOWS_LANGUAGE_BELOW)
    r = client.post("/api/pool", json={"pool": "world"})
    assert r.json()["pool"] == "world"
    assert client.get("/api/me").json()["pool"] == "world"
    with client.app_state.session_factory() as session:
        assert session.scalars(select(User.pool)).all() == ["world"]


def test_explicit_pool_choice_validates_and_needs_session(client):
    assert client.post("/api/pool", json={"pool": "world"}).status_code == 401
    client.post("/api/session")
    assert client.post("/api/pool", json={"pool": "mars"}).status_code == 422


def test_oauth_back_goes_to_russian_profile_for_ru_start():
    from cinemate.api.oauth_routes import OAUTH_LANG_COOKIE, _back

    class R:
        def __init__(self, cookies):
            self.cookies = cookies

    assert _back(R({}), None).headers["location"] == "/profile?oauth=ok"
    assert (
        _back(R({OAUTH_LANG_COOKIE: "ru"}), "failed").headers["location"]
        == "/ru/profile?oauth_error=failed"
    )
