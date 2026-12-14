from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from cinemate.api.app import create_app
from cinemate.api.oauth_routes import OAUTH_COOKIE
from cinemate.db.models import Event, Movie, Rating, UserIdentity
from cinemate.services.oauth import (
    OAuthError,
    OAuthSettings,
    fetch_identifier,
    start_auth,
)

ENV = {
    "PUBLIC_BASE_URL": "https://mycinemate.com/",
    "YANDEX_CLIENT_ID": "y-id",
    "YANDEX_CLIENT_SECRET": "y-secret",
    "VK_CLIENT_ID": "vk-id",
}


class FakeProviders:
    """Stands in for Yandex ID and VK ID; ``ids`` maps the code to the provider user id."""

    def __init__(self):
        self.calls = []
        self.ids = {"code-a": "1001", "code-b": "1002"}
        self.fail = False

    def __call__(self, method, url, data, headers):
        self.calls.append((method, url, dict(data or {}), dict(headers)))
        if self.fail:
            raise OAuthError("down")
        if url == "https://oauth.yandex.ru/token":
            return {"access_token": f"tok-{data['code']}"}
        if url.startswith("https://login.yandex.ru/info"):
            return {"id": self.ids[headers["Authorization"].removeprefix("OAuth tok-")]}
        if url == "https://id.vk.com/oauth2/auth":
            raw = self.ids[data["code"]]
            return {"user_id": int(raw) if raw else raw, "access_token": "x"}
        raise AssertionError(url)


@pytest.fixture
def fake():
    return FakeProviders()


@pytest.fixture
def app(fake):
    app = create_app(
        "sqlite:///:memory:",
        oauth_settings=OAuthSettings.from_env(ENV),
        oauth_http=fake,
        warm_matrices=False,
    )
    with app.state.session_factory() as s:
        s.add_all([Movie(id=i, title=f"M{i}") for i in (1, 2, 3)])
        s.commit()
    return app


def _device(app, language="ru"):
    client = TestClient(app, follow_redirects=False)
    client.cookies.set("cinemate_lang", language)
    client.post("/api/session")
    return client


def _flow(client, provider, code, **extra):
    """Start, then come back from the provider with ``code``; returns the callback answer."""
    start = client.get(f"/api/oauth/{provider}/start")
    assert start.status_code == 302
    state = parse_qs(urlparse(start.headers["location"]).query)["state"][0]
    return client.get(
        f"/api/oauth/{provider}/callback", params={"code": code, "state": state, **extra}
    )


def _rate(client, movie_id, value=1):
    assert client.post("/api/ratings", json={"movie_id": movie_id, "value": value}).json()["ok"]


def _items(client):
    return {i["movie_id"]: i["value"] for i in client.get("/api/profile").json()["items"]}


def test_settings_hide_providers_without_keys():
    assert OAuthSettings.from_env({}).enabled() == []
    assert OAuthSettings.from_env({**ENV, "PUBLIC_BASE_URL": ""}).enabled() == []
    only_yandex = {k: v for k, v in ENV.items() if k != "VK_CLIENT_ID"}
    assert OAuthSettings.from_env(only_yandex).enabled() == ["yandex"]
    assert OAuthSettings.from_env(ENV).enabled() == ["yandex", "vk"]


def test_start_urls_carry_state_and_pkce():
    settings = OAuthSettings.from_env(ENV)
    vk = start_auth(settings, "vk")
    query = parse_qs(urlparse(vk.url).query)
    assert urlparse(vk.url).netloc == "id.vk.com"
    assert query["state"] == [vk.state]
    assert query["code_challenge_method"] == ["S256"]
    assert query["redirect_uri"] == ["https://mycinemate.com/api/oauth/vk/callback"]
    assert "code_verifier" not in query and vk.verifier not in vk.url
    yandex = parse_qs(urlparse(start_auth(settings, "yandex").url).query)
    assert "code_challenge" not in yandex and yandex["client_id"] == ["y-id"]
    assert start_auth(settings, "vk").state != vk.state


def test_vk_exchange_sends_verifier_and_device_id(fake):
    settings = OAuthSettings.from_env(ENV)
    got = fetch_identifier(settings, "vk", "code-a", "ver", fake, state="st", device_id="dev")
    assert got == "1001"
    _, _, data, _ = fake.calls[0]
    assert (data["code_verifier"], data["device_id"], data["state"]) == ("ver", "dev", "st")


def test_profile_lists_providers_only_for_ru_pool(app):
    with _device(app, "ru") as ru, _device(app, "en") as world:
        assert ru.get("/api/profile").json()["oauth_providers"] == ["yandex", "vk"]
        assert world.get("/api/profile").json()["oauth_providers"] == []


def test_profile_hides_providers_without_settings(fake):
    app = create_app(
        "sqlite:///:memory:",
        oauth_settings=OAuthSettings.from_env({}),
        oauth_http=fake,
        warm_matrices=False,
    )
    with _device(app) as client:
        assert client.get("/api/profile").json()["oauth_providers"] == []
        assert client.get("/api/oauth/yandex/start").status_code == 404


def test_world_pool_cannot_start(app):
    with _device(app, "en") as client:
        assert client.get("/api/oauth/vk/start").status_code == 404


@pytest.mark.parametrize("provider", ["yandex", "vk"])
def test_anonymous_profile_is_saved_and_opens_elsewhere(app, provider):
    with _device(app) as phone, _device(app) as laptop:
        _rate(phone, 1)
        done = _flow(phone, provider, "code-a")
        assert (done.status_code, done.headers["location"]) == (302, "/profile?oauth=ok")
        body = phone.get("/api/profile").json()
        assert body["saved"] and body["providers"] == [provider]
        # another device signs in with the same provider id and sees the ratings
        _rate(laptop, 2, -1)
        assert _flow(laptop, provider, "code-a").headers["location"] == "/profile?oauth=ok"
        assert _items(laptop) == {1: 1, 2: -1}
    with app.state.session_factory() as s:
        assert [(i.provider, i.identifier) for i in s.scalars(select(UserIdentity))] == [
            (provider, "1001")
        ]
        types = [e.type for e in s.scalars(select(Event))]
        assert types.count("profile_saved") == 1 and types.count("login") == 1


def test_relinking_the_same_id_changes_nothing(app):
    with _device(app) as client:
        _flow(client, "yandex", "code-a")
        assert _flow(client, "yandex", "code-a").headers["location"] == "/profile?oauth=ok"
    with app.state.session_factory() as s:
        assert len(list(s.scalars(select(UserIdentity)))) == 1


def test_second_method_joins_the_saved_profile(app):
    with _device(app) as client:
        _flow(client, "yandex", "code-a")
        _flow(client, "vk", "code-b")
        assert client.get("/api/profile").json()["providers"] == ["yandex", "vk"]


def test_id_of_another_profile_enters_it_and_merges_ratings(app):
    with _device(app) as owner, _device(app) as other:
        _rate(owner, 1)
        _flow(owner, "yandex", "code-a")
        owner_id = owner.post("/api/session").json()["user_id"]
        _rate(other, 3)
        _flow(other, "yandex", "code-a")
        assert other.post("/api/session").json()["user_id"] == owner_id
        assert _items(other) == {1: 1, 3: 1}


def test_bad_state_is_rejected_without_calling_the_provider(app, fake):
    with _device(app) as client:
        client.get("/api/oauth/yandex/start")
        wrong = client.get("/api/oauth/yandex/callback", params={"code": "code-a", "state": "x"})
        assert wrong.headers["location"] == "/profile?oauth_error=state"
        # without a start there is no state cookie at all
    with _device(app) as client:
        res = client.get("/api/oauth/yandex/callback", params={"code": "code-a", "state": "x"})
        assert res.headers["location"] == "/profile?oauth_error=state"
    assert fake.calls == []


def test_state_cookie_of_another_provider_is_rejected(app):
    with _device(app) as client:
        start = client.get("/api/oauth/yandex/start")
        state = parse_qs(urlparse(start.headers["location"]).query)["state"][0]
        res = client.get("/api/oauth/vk/callback", params={"code": "code-a", "state": state})
        assert res.headers["location"] == "/profile?oauth_error=state"


def test_state_is_single_use(app):
    with _device(app) as client:
        start = client.get("/api/oauth/yandex/start")
        state = parse_qs(urlparse(start.headers["location"]).query)["state"][0]
        params = {"code": "code-a", "state": state}
        assert client.get("/api/oauth/yandex/callback", params=params).headers["location"] == (
            "/profile?oauth=ok"
        )
        assert OAUTH_COOKIE not in client.cookies
        again = client.get("/api/oauth/yandex/callback", params=params)
        assert again.headers["location"] == "/profile?oauth_error=state"


def test_user_declining_is_reported_and_saves_nothing(app, fake):
    with _device(app) as client:
        start = client.get("/api/oauth/vk/start")
        state = parse_qs(urlparse(start.headers["location"]).query)["state"][0]
        res = client.get(
            "/api/oauth/vk/callback", params={"error": "access_denied", "state": state}
        )
        assert res.headers["location"] == "/profile?oauth_error=denied"
        assert client.get("/api/profile").json()["saved"] is False
    assert fake.calls == []


def test_provider_error_is_reported(app, fake):
    fake.fail = True
    with _device(app) as client:
        res = _flow(client, "yandex", "code-a")
        assert res.headers["location"] == "/profile?oauth_error=failed"
        assert client.get("/api/profile").json()["saved"] is False


def test_provider_answer_without_id_fails(app, fake):
    fake.ids["code-a"] = ""
    with _device(app) as client:
        assert _flow(client, "vk", "code-a").headers["location"] == "/profile?oauth_error=failed"


def test_callback_without_session_goes_back(app):
    with _device(app) as client:
        start = client.get("/api/oauth/yandex/start")
        state = parse_qs(urlparse(start.headers["location"]).query)["state"][0]
        client.cookies.delete("cinemate_session")
        res = client.get("/api/oauth/yandex/callback", params={"code": "code-a", "state": state})
        assert res.headers["location"] == "/profile?oauth_error=session"


def test_only_provider_ids_are_stored(app):
    with _device(app) as client:
        _flow(client, "vk", "code-a")
    with app.state.session_factory() as s:
        (identity,) = s.scalars(select(UserIdentity))
        assert identity.identifier == "1001"


def test_callback_for_world_pool_and_unknown_provider_is_404(app):
    with _device(app, "en") as world:
        world.cookies.set(OAUTH_COOKIE, "yandex.s.v", path="/api/oauth")
        res = world.get("/api/oauth/yandex/callback", params={"code": "c", "state": "s"})
        assert res.status_code == 404
    with _device(app) as ru:
        assert ru.get("/api/oauth/google/callback", params={"code": "c"}).status_code == 404
        assert ru.get("/api/oauth/google/start").status_code == 404


def test_start_without_session_goes_back():
    app = create_app(
        "sqlite:///:memory:", oauth_settings=OAuthSettings.from_env(ENV), warm_matrices=False
    )
    with TestClient(app, follow_redirects=False) as client:
        res = client.get("/api/oauth/yandex/start")
        assert res.headers["location"] == "/profile?oauth_error=session"


def test_other_provider_error_and_missing_code_are_failures(app, fake):
    with _device(app) as client:
        for params in ({"error": "server_error"}, {}):
            start = client.get("/api/oauth/yandex/start")
            state = parse_qs(urlparse(start.headers["location"]).query)["state"][0]
            res = client.get("/api/oauth/yandex/callback", params={"state": state, **params})
            assert res.headers["location"] == "/profile?oauth_error=failed"
    assert fake.calls == []


def test_wrong_state_keeps_the_running_login(app):
    with _device(app) as client:
        start = client.get("/api/oauth/yandex/start")
        state = parse_qs(urlparse(start.headers["location"]).query)["state"][0]
        client.get("/api/oauth/yandex/callback", params={"code": "code-a", "state": "bad"})
        res = client.get("/api/oauth/yandex/callback", params={"code": "code-a", "state": state})
        assert res.headers["location"] == "/profile?oauth=ok"


def test_code_challenge_is_s256_of_the_verifier():
    import base64
    import hashlib

    start = start_auth(OAuthSettings.from_env(ENV), "vk")
    expected = (
        base64.urlsafe_b64encode(hashlib.sha256(start.verifier.encode()).digest())
        .rstrip(b"=")
        .decode()
    )
    assert parse_qs(urlparse(start.url).query)["code_challenge"] == [expected]
    assert 43 <= len(start.verifier) <= 128


def test_yandex_exchange_sends_secret_and_token(fake):
    settings = OAuthSettings.from_env(ENV)
    assert fetch_identifier(settings, "yandex", "code-b", "v", fake) == "1002"
    (m1, u1, d1, _), (m2, _, _, h2) = fake.calls
    assert (m1, u1) == ("POST", "https://oauth.yandex.ru/token")
    assert d1["client_secret"] == "y-secret" and d1["code"] == "code-b"
    assert (m2, h2) == ("GET", {"Authorization": "OAuth tok-code-b"})


def test_odd_user_ids_are_rejected():
    settings = OAuthSettings.from_env(ENV)
    for value in ("x" * 129, None, 1.5, [1], ""):
        with pytest.raises(OAuthError):
            fetch_identifier(settings, "vk", "c", "v", lambda *a, v=value: {"user_id": v})


def test_urllib_http_json(monkeypatch):
    import io
    import urllib.error

    from cinemate.services import oauth

    def opener(body):
        def fake_open(request, timeout):
            return io.BytesIO(body)

        return fake_open

    monkeypatch.setattr(oauth.urllib.request, "urlopen", opener(b'{"a": 1}'))
    assert oauth.urllib_http_json("GET", "https://x", None, {}) == {"a": 1}
    monkeypatch.setattr(oauth.urllib.request, "urlopen", opener(b"[1]"))
    with pytest.raises(OAuthError):
        oauth.urllib_http_json("POST", "https://x", {"k": "v"}, {})
    monkeypatch.setattr(oauth.urllib.request, "urlopen", opener(b"<html>"))
    with pytest.raises(OAuthError):
        oauth.urllib_http_json("GET", "https://x", None, {})

    def boom(request, timeout):
        raise urllib.error.URLError("secret-host")

    monkeypatch.setattr(oauth.urllib.request, "urlopen", boom)
    with pytest.raises(OAuthError) as caught:
        oauth.urllib_http_json("GET", "https://x", None, {})
    assert "secret-host" not in str(caught.value)


def test_saved_profile_switches_to_the_other_one_without_merging(app):
    with _device(app) as a, _device(app) as b:
        _rate(a, 1)
        _flow(a, "yandex", "code-a")
        a_id = a.post("/api/session").json()["user_id"]
        _rate(b, 2)
        _flow(b, "vk", "code-b")  # b is saved on its own
        b_id = b.post("/api/session").json()["user_id"]
        _flow(b, "yandex", "code-a")  # b's device now enters a's profile
        assert b.post("/api/session").json()["user_id"] == a_id
        assert _items(b) == {1: 1}
        assert b_id != a_id
    with app.state.session_factory() as s:
        # b's old profile keeps its rating and its own way in
        assert {r.user_id: r.movie_id for r in s.scalars(select(Rating))} == {a_id: 1, b_id: 2}
