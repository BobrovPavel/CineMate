"""Sign-in through Google and Telegram (world pool), with the providers substituted."""

import base64
import hashlib
import hmac
import json
import time
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from cinemate.api.app import create_app
from cinemate.api.oauth_routes import OAUTH_COOKIE
from cinemate.db.models import Event, Movie, UserIdentity
from cinemate.services.oauth import (
    OAuthError,
    OAuthSettings,
    fetch_identifier,
    start_auth,
    verify_telegram,
)

ENV = {
    "PUBLIC_BASE_URL": "https://mycinemate.com/",
    "GOOGLE_CLIENT_ID": "g-id",
    "GOOGLE_CLIENT_SECRET": "g-secret",
    "TELEGRAM_BOT_USERNAME": "@cinemate_bot",
    "TELEGRAM_BOT_TOKEN": "123:bot-token",
    "YANDEX_CLIENT_ID": "y-id",
    "YANDEX_CLIENT_SECRET": "y-secret",
}


def id_token(sub="g-1", **claims):
    body = {"iss": "https://accounts.google.com", "aud": "g-id", "exp": time.time() + 600}
    body.update(sub=sub, **claims)
    raw = base64.urlsafe_b64encode(json.dumps(body).encode()).rstrip(b"=").decode()
    return f"h.{raw}.s"


class FakeGoogle:
    def __init__(self):
        self.calls = []
        self.tokens = {"code-a": id_token("g-1"), "code-b": id_token("g-2")}

    def __call__(self, method, url, data, headers):
        self.calls.append((method, url, dict(data or {})))
        assert url == "https://oauth2.googleapis.com/token"
        return {"id_token": self.tokens[data["code"]], "access_token": "x"}


def signed(token="123:bot-token", **fields):
    fields = {"id": "777", "first_name": "A", "auth_date": str(int(time.time())), **fields}
    check = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    key = hashlib.sha256(token.encode()).digest()
    fields["hash"] = hmac.new(key, check.encode(), hashlib.sha256).hexdigest()
    return fields


@pytest.fixture
def fake():
    return FakeGoogle()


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


def _device(app, language="en"):
    client = TestClient(app, follow_redirects=False)
    client.cookies.set("cinemate_lang", language)
    client.post("/api/session")
    return client


def _state(client, provider):
    start = client.get(f"/api/oauth/{provider}/start")
    assert start.status_code == 302
    return parse_qs(urlparse(start.headers["location"]).query)["state"][0]


def _google(client, code, state=None):
    state = state or _state(client, "google")
    return client.get("/api/oauth/google/callback", params={"code": code, "state": state})


def _telegram(client, fields, state=None):
    if state is None:
        widget = client.get("/api/oauth/telegram/widget").json()
        state = parse_qs(urlparse(widget["auth_url"]).query)["state"][0]
    return client.get("/api/oauth/telegram/callback", params={**fields, "state": state})


def _rate(client, movie_id, value=1):
    assert client.post("/api/ratings", json={"movie_id": movie_id, "value": value}).json()["ok"]


def _items(client):
    return {i["movie_id"]: i["value"] for i in client.get("/api/profile").json()["items"]}


def test_settings_enable_by_pool():
    settings = OAuthSettings.from_env(ENV)
    assert settings.enabled("world") == ["google", "telegram"]
    assert settings.enabled("ru") == ["yandex"]
    assert OAuthSettings.from_env({}).enabled("world") == []
    no_base = {**ENV, "PUBLIC_BASE_URL": ""}
    assert OAuthSettings.from_env(no_base).enabled("world") == []
    half = {k: v for k, v in ENV.items() if k not in ("GOOGLE_CLIENT_SECRET", "TELEGRAM_BOT_TOKEN")}
    assert OAuthSettings.from_env(half).enabled("world") == []


def test_profile_lists_world_methods_only_for_world(app):
    with _device(app, "en") as world, _device(app, "ru") as ru:
        assert world.get("/api/profile").json()["oauth_providers"] == ["google", "telegram"]
        assert ru.get("/api/profile").json()["oauth_providers"] == ["yandex"]


def test_google_start_url_asks_only_for_openid_with_pkce():
    start = start_auth(OAuthSettings.from_env(ENV), "google")
    query = parse_qs(urlparse(start.url).query)
    assert urlparse(start.url).netloc == "accounts.google.com"
    assert query["scope"] == ["openid"]
    assert query["state"] == [start.state]
    assert query["code_challenge_method"] == ["S256"]
    assert query["redirect_uri"] == ["https://mycinemate.com/api/oauth/google/callback"]


def test_google_exchange_sends_secret_and_verifier(fake):
    settings = OAuthSettings.from_env(ENV)
    assert fetch_identifier(settings, "google", "code-a", "ver", fake) == "g-1"
    _, _, data = fake.calls[0]
    assert (data["client_secret"], data["code_verifier"]) == ("g-secret", "ver")


@pytest.mark.parametrize(
    "token",
    [
        id_token(iss="https://evil.example"),
        id_token(aud="other"),
        id_token(exp=time.time() - 5),
        id_token(sub=""),
        id_token(sub=None),
        "not-a-token",
        "a.!!!.c",
    ],
)
def test_odd_google_tokens_are_rejected(token):
    settings = OAuthSettings.from_env(ENV)
    with pytest.raises(OAuthError):
        fetch_identifier(settings, "google", "c", "v", lambda *a: {"id_token": token})


def test_google_saves_profile_and_opens_elsewhere(app):
    with _device(app) as phone, _device(app) as laptop:
        _rate(phone, 1)
        done = _google(phone, "code-a")
        assert (done.status_code, done.headers["location"]) == (302, "/profile?oauth=ok")
        body = phone.get("/api/profile").json()
        assert body["saved"] and body["providers"] == ["google"]
        _rate(laptop, 2, -1)
        assert _google(laptop, "code-a").headers["location"] == "/profile?oauth=ok"
        assert _items(laptop) == {1: 1, 2: -1}
    with app.state.session_factory() as s:
        assert [(i.provider, i.identifier) for i in s.scalars(select(UserIdentity))] == [
            ("google", "g-1")
        ]
        types = [e.type for e in s.scalars(select(Event))]
        assert types.count("profile_saved") == 1 and types.count("login") == 1


def test_google_relinking_changes_nothing(app):
    with _device(app) as client:
        _google(client, "code-a")
        assert _google(client, "code-a").headers["location"] == "/profile?oauth=ok"
    with app.state.session_factory() as s:
        assert len(list(s.scalars(select(UserIdentity)))) == 1


def test_google_bad_state_does_not_reach_the_provider(app, fake):
    with _device(app) as client:
        client.get("/api/oauth/google/start")
        res = _google(client, "code-a", state="forged")
        assert res.headers["location"] == "/profile?oauth_error=state"
    assert fake.calls == []


def test_google_not_for_ru_pool_and_not_telegram_start(app):
    with _device(app, "ru") as ru:
        assert ru.get("/api/oauth/google/start").status_code == 404
        assert ru.get("/api/oauth/telegram/widget").status_code == 404
    with _device(app, "en") as world:
        assert world.get("/api/oauth/yandex/start").status_code == 404
        assert world.get("/api/oauth/telegram/start").status_code == 404


def test_world_callback_for_ru_pool_is_404(app):
    with _device(app, "ru") as ru:
        ru.cookies.set(OAUTH_COOKIE, "google.s.v", path="/api/oauth")
        res = ru.get("/api/oauth/google/callback", params={"code": "c", "state": "s"})
        assert res.status_code == 404


def test_methods_are_hidden_without_settings(fake):
    app = create_app(
        "sqlite:///:memory:",
        oauth_settings=OAuthSettings.from_env({}),
        oauth_http=fake,
        warm_matrices=False,
    )
    with _device(app) as client:
        assert client.get("/api/profile").json()["oauth_providers"] == []
        assert client.get("/api/oauth/google/start").status_code == 404
        assert client.get("/api/oauth/telegram/widget").status_code == 404


def test_telegram_widget_needs_a_session(app):
    with TestClient(app) as client:
        assert client.get("/api/oauth/telegram/widget").status_code == 401


def test_telegram_widget_gives_bot_and_stateful_return_address(app):
    with _device(app) as client:
        body = client.get("/api/oauth/telegram/widget").json()
        assert body["bot"] == "cinemate_bot"
        url = urlparse(body["auth_url"])
        assert (url.netloc, url.path) == ("mycinemate.com", "/api/oauth/telegram/callback")
        assert parse_qs(url.query)["state"][0] in client.cookies[OAUTH_COOKIE]


def test_telegram_saves_profile_and_opens_elsewhere(app):
    with _device(app) as phone, _device(app) as laptop:
        _rate(phone, 1)
        done = _telegram(phone, signed())
        assert (done.status_code, done.headers["location"]) == (302, "/profile?oauth=ok")
        assert phone.get("/api/profile").json()["providers"] == ["telegram"]
        _rate(laptop, 3)
        assert _telegram(laptop, signed()).headers["location"] == "/profile?oauth=ok"
        assert _items(laptop) == {1: 1, 3: 1}
    with app.state.session_factory() as s:
        assert [(i.provider, i.identifier) for i in s.scalars(select(UserIdentity))] == [
            ("telegram", "777")
        ]


def test_telegram_relinking_and_second_method_share_a_profile(app):
    with _device(app) as client:
        _telegram(client, signed())
        _telegram(client, signed())
        _google(client, "code-b")
        assert client.get("/api/profile").json()["providers"] == ["telegram", "google"]
    with app.state.session_factory() as s:
        assert len(list(s.scalars(select(UserIdentity)))) == 2


def test_telegram_wrong_signature_is_rejected(app):
    with _device(app) as client:
        for bad in (signed(token="999:other"), {**signed(), "id": "778"}, {**signed(), "hash": ""}):
            assert _telegram(client, bad).headers["location"] == "/profile?oauth_error=failed"
        no_hash = {k: v for k, v in signed().items() if k != "hash"}
        assert _telegram(client, no_hash).headers["location"] == "/profile?oauth_error=failed"
        assert client.get("/api/profile").json()["saved"] is False


def test_telegram_stale_data_is_rejected(app):
    old = signed(auth_date=str(int(time.time()) - 3600))
    future = signed(auth_date=str(int(time.time()) + 3600))
    with _device(app) as client:
        for data in (old, future):
            assert _telegram(client, data).headers["location"] == "/profile?oauth_error=failed"
        assert client.get("/api/profile").json()["saved"] is False


def test_telegram_requires_state(app):
    with _device(app) as client:
        client.get("/api/oauth/telegram/widget")
        assert _telegram(client, signed(), state="forged").headers["location"] == (
            "/profile?oauth_error=state"
        )
    with _device(app) as client:  # no widget call: no cookie at all
        assert _telegram(client, signed(), state="x").headers["location"] == (
            "/profile?oauth_error=state"
        )


def test_telegram_state_is_single_use(app):
    with _device(app) as client:
        widget = client.get("/api/oauth/telegram/widget").json()
        state = parse_qs(urlparse(widget["auth_url"]).query)["state"][0]
        data = signed()
        assert _telegram(client, data, state=state).headers["location"] == "/profile?oauth=ok"
        assert _telegram(client, data, state=state).headers["location"] == (
            "/profile?oauth_error=state"
        )


def test_telegram_state_cookie_of_google_is_rejected(app):
    with _device(app) as client:
        state = _state(client, "google")
        res = _telegram(client, signed(), state=state)
        assert res.headers["location"] == "/profile?oauth_error=state"


def test_unsigned_extra_query_fields_do_not_break_the_signature(app):
    with _device(app) as client:
        res = _telegram(client, {**signed(), "utm": "x"})
        assert res.headers["location"] == "/profile?oauth=ok"


def test_telegram_id_of_another_profile_enters_it(app):
    with _device(app) as owner, _device(app) as other:
        _rate(owner, 1)
        _telegram(owner, signed())
        owner_id = owner.post("/api/session").json()["user_id"]
        _rate(other, 2)
        _telegram(other, signed())
        assert other.post("/api/session").json()["user_id"] == owner_id
        assert _items(other) == {1: 1, 2: 1}


def test_verify_telegram_directly():
    settings = OAuthSettings.from_env(ENV)
    now = time.time()
    assert verify_telegram(settings, signed(), now) == "777"
    with pytest.raises(OAuthError):
        verify_telegram(settings, signed(id="abc"), now)
    with pytest.raises(OAuthError):
        verify_telegram(settings, signed(auth_date="soon"), now)
    with pytest.raises(OAuthError):
        verify_telegram(settings, signed(), now + 601)


def test_only_ids_are_stored(app):
    with _device(app) as client:
        _telegram(client, signed(first_name="Name", username="nick"))
    with app.state.session_factory() as s:
        (identity,) = s.scalars(select(UserIdentity))
        assert identity.identifier == "777"
        assert "Name" not in repr(
            [(c.name, getattr(identity, c.name)) for c in identity.__table__.columns]
        )
