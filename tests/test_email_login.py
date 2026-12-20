"""Sign-in by a one-time email link (world pool) with a fake mailer and a fake SMTP server."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from cinemate.api.app import create_app
from cinemate.db.models import EmailLoginToken, Movie, UserIdentity
from cinemate.services import email_login
from cinemate.services.email_login import (
    EmailSettings,
    MailError,
    build_message,
    normalize_email,
    smtp_mailer,
)

ENV = {
    "PUBLIC_BASE_URL": "https://mycinemate.com/",
    "EMAIL_HMAC_KEY": "k" * 32,
    "SMTP_HOST": "smtp.example.com",
    "SMTP_PORT": "587",
    "SMTP_USER": "bot@example.com",
    "SMTP_PASSWORD": "pw",
    "SMTP_FROM": "CineMate <noreply@mycinemate.com>",
}
SETTINGS = EmailSettings.from_env(ENV)
ADDRESS = "Alice@Example.COM"
EN = {"accept-language": "en"}


class Outbox:
    def __init__(self):
        self.sent = []
        self.fail = False

    def __call__(self, message):
        if self.fail:
            raise MailError("down")
        self.sent.append(message)

    def token(self, index=-1):
        body = self.sent[index].get_body(("plain",)).get_content()
        return re.search(r"/login/email/(\S+)", body).group(1)


@pytest.fixture
def outbox():
    return Outbox()


@pytest.fixture
def app(outbox):
    app = create_app(
        "sqlite:///:memory:", email_settings=SETTINGS, email_mailer=outbox, warm_matrices=False
    )
    with app.state.session_factory() as s:
        s.add_all([Movie(id=i, title=f"M{i}") for i in (1, 2, 3)])
        s.commit()
    return app


def device(app, lang="en"):
    client = TestClient(app)
    assert client.post("/api/session", headers={"accept-language": lang}).status_code == 200
    return client


def ask(client, email=ADDRESS, **kwargs):
    return client.post("/api/email/request", json={"email": email}, **kwargs)


def test_settings_need_every_value_and_hide_the_method_otherwise():
    assert EmailSettings.from_env({}) is None
    assert EmailSettings.from_env({**ENV, "SMTP_HOST": ""}) is None
    assert EmailSettings.from_env({**ENV, "EMAIL_HMAC_KEY": ""}) is None
    assert EmailSettings.from_env({**ENV, "SMTP_PORT": "x"}) is None
    assert EmailSettings.from_env({**ENV, "EMAIL_HMAC_KEY": "short"}) is None
    assert SETTINGS.base_url == "https://mycinemate.com"
    assert EmailSettings.from_env({k: v for k, v in ENV.items() if k != "SMTP_PORT"}).port == 587


def test_normalize_email():
    assert normalize_email("  Alice@Example.COM ") == "alice@example.com"
    for bad in ("", "alice", "a@b", "a b@c.d", "a@b.c\r\nBcc: x@y.z", "a@b.c,d@e.f", "x" * 260):
        assert normalize_email(bad) is None


def test_profile_lists_email_only_for_world_pool(app):
    assert "email" in device(app, "en").get("/api/profile").json()["oauth_providers"]
    assert "email" not in device(app, "ru").get("/api/profile").json()["oauth_providers"]
    off = create_app("sqlite:///:memory:", warm_matrices=False)
    assert "email" not in device(off).get("/api/profile").json()["oauth_providers"]


def test_request_sends_a_letter_and_stores_only_hashes(app, outbox):
    client = device(app)
    assert ask(client).json() == {"ok": True}
    message = outbox.sent[0]
    assert message["To"] == "alice@example.com"
    assert message["From"] == ENV["SMTP_FROM"]
    assert message["Subject"] == "Sign in to CineMate"
    html = message.get_body(("html",)).get_content()
    assert "<img" not in html and "http://" not in html
    token = outbox.token()
    assert f"https://mycinemate.com/login/email/{token}" in html
    with app.state.session_factory() as s:
        row = s.scalars(select(EmailLoginToken)).one()
        assert row.token_hash != token and len(row.token_hash) == 64
        assert row.expires_at.replace(tzinfo=UTC) - row.created_at.replace(tzinfo=UTC) == (
            timedelta(minutes=15)
        )
        for column in (row.email_hash, row.ip_hash, row.token_hash):
            assert "example" not in column and "alice" not in column.lower()
    dump = str(app.state.engine.url)
    assert "alice" not in dump


def test_letter_language_follows_the_request(app, outbox):
    client = device(app)
    ask(client, headers={"accept-language": "ru"})
    assert outbox.sent[0]["Subject"] == "Вход в CineMate"
    ask(client, "other@example.com", headers=EN)
    assert outbox.sent[1]["Subject"] == "Sign in to CineMate"


def test_request_rejects_bad_address_off_method_ru_pool_and_no_session(app, outbox):
    client = device(app)
    assert ask(client, "not-an-email").status_code == 422
    assert ask(device(app, "ru")).status_code == 404
    assert TestClient(app).post("/api/email/request", json={"email": ADDRESS}).status_code == 401
    off = TestClient(create_app("sqlite:///:memory:", warm_matrices=False))
    off.post("/api/session", headers=EN)
    assert ask(off).status_code == 404
    assert off.post("/api/email/verify", json={"token": "x" * 40}).status_code == 404
    assert outbox.sent == []


def test_mail_failure_gives_503_and_still_counts(app, outbox):
    client = device(app)
    outbox.fail = True
    assert ask(client).status_code == 503
    with app.state.session_factory() as s:
        assert len(s.scalars(select(EmailLoginToken)).all()) == 1


def test_link_attaches_the_address_to_the_requesting_profile_and_works_on_another_device(
    app, outbox
):
    first = device(app)
    first.post("/api/ratings", json={"movie_id": 1, "value": 1})
    assert first.get("/api/profile").json()["saved"] is False
    ask(first)
    second = TestClient(app)  # another device: no session yet
    answer = second.post("/api/email/verify", json={"token": outbox.token()})
    assert answer.status_code == 200
    assert answer.json()["pool"] == "world"
    profile = second.get("/api/profile").json()
    assert profile["saved"] is True and profile["providers"] == ["email"]
    assert [i["movie_id"] for i in profile["items"]] == [1]
    with app.state.session_factory() as s:
        identity = s.scalars(select(UserIdentity)).one()
        assert identity.provider == "email"
        assert identity.identifier == email_login.email_identifier(SETTINGS, "alice@example.com")
        assert "alice" not in identity.identifier


def test_known_address_signs_a_new_device_in_to_its_profile(app, outbox):
    first = device(app)
    first.post("/api/ratings", json={"movie_id": 2, "value": 1})
    ask(first)
    first.post("/api/email/verify", json={"token": outbox.token()})
    other = device(app)  # a fresh anonymous profile with its own rating
    other.post("/api/ratings", json={"movie_id": 3, "value": -1})
    ask(other, "alice@example.com")
    assert other.post("/api/email/verify", json={"token": outbox.token()}).status_code == 200
    items = {i["movie_id"]: i["value"] for i in other.get("/api/profile").json()["items"]}
    assert items == {2: 1, 3: -1}  # the anonymous profile was merged into the saved one


def test_link_is_single_use(app, outbox):
    client = device(app)
    ask(client)
    token = outbox.token()
    assert client.post("/api/email/verify", json={"token": token}).status_code == 200
    assert TestClient(app).post("/api/email/verify", json={"token": token}).status_code == 404


def test_link_expires_after_15_minutes(app, outbox):
    client = device(app)
    ask(client)
    token = outbox.token()
    with app.state.session_factory() as s:
        row = s.scalars(select(EmailLoginToken)).one()
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        s.commit()
    assert client.post("/api/email/verify", json={"token": token}).status_code == 404
    with app.state.session_factory() as s:
        assert s.scalars(select(UserIdentity)).all() == []


def test_unknown_token_is_rejected(app):
    assert device(app).post("/api/email/verify", json={"token": "z" * 43}).status_code == 404


def test_limit_of_three_letters_an_hour_per_address(app, outbox):
    client = device(app)
    for _ in range(3):
        assert ask(client).status_code == 200
    assert ask(client, "ALICE@example.com ").status_code == 429  # same address, normalised
    assert len(outbox.sent) == 3
    assert ask(client, "bob@example.com").status_code == 200  # another address is fine


def test_limit_of_ten_letters_an_hour_per_ip(app, outbox):
    client = device(app)
    busy = {"x-forwarded-for": "9.9.9.9"}
    for i in range(10):
        assert ask(client, f"user{i}@example.com", headers=busy).status_code == 200
    assert ask(client, "late@example.com", headers=busy).status_code == 429
    quiet = {"x-forwarded-for": "8.8.8.8"}
    assert ask(client, "late@example.com", headers=quiet).status_code == 200


def test_limit_window_moves_on(app, outbox):
    client = device(app)
    for _ in range(3):
        ask(client)
    with app.state.session_factory() as s:
        for row in s.scalars(select(EmailLoginToken)):
            row.created_at = datetime.now(UTC) - timedelta(minutes=61)
        s.commit()
    assert ask(client).status_code == 200


def test_old_rows_are_purged(app):
    client = device(app)
    ask(client)
    with app.state.session_factory() as s:
        s.scalars(select(EmailLoginToken)).one().created_at = datetime.now(UTC) - timedelta(days=2)
        s.commit()
    ask(client, "bob@example.com")
    with app.state.session_factory() as s:
        assert len(s.scalars(select(EmailLoginToken)).all()) == 1


def test_answer_is_the_same_for_known_and_unknown_addresses(app, outbox):
    first = device(app)
    ask(first)
    first.post("/api/email/verify", json={"token": outbox.token()})
    other = device(app)
    known = ask(other, ADDRESS)
    unknown = ask(other, "new@example.com")
    assert (known.status_code, known.json()) == (unknown.status_code, unknown.json())
    assert len(outbox.sent) == 3


def test_message_has_both_languages_and_no_tracking():
    for lang, word in (("ru", "15 минут"), ("en", "15 minutes")):
        message = build_message(SETTINGS, "a@b.co", "https://x.test/login/email/t", lang)
        assert word in message.get_body(("plain",)).get_content()
        html = message.get_body(("html",)).get_content()
        assert (
            "<img" not in html and "<script" not in html and "https://x.test/login/email/t" in html
        )


class FakeSmtp:
    instances = []

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port, self.calls = host, port, []
        self.starttls_used = False
        FakeSmtp.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self, context=None):
        self.starttls_used = True

    def login(self, user, password):
        self.calls.append(("login", user, password))

    def send_message(self, message):
        self.calls.append(("send", message["To"]))


def test_smtp_mailer_uses_starttls_login_and_send(monkeypatch):
    FakeSmtp.instances = []
    monkeypatch.setattr(email_login.smtplib, "SMTP", FakeSmtp)
    message = build_message(SETTINGS, "a@b.co", "https://x.test/l", "en")
    smtp_mailer(SETTINGS)(message)
    smtp = FakeSmtp.instances[0]
    assert (smtp.host, smtp.port, smtp.starttls_used) == ("smtp.example.com", 587, True)
    assert smtp.calls == [("login", "bot@example.com", "pw"), ("send", "a@b.co")]


def test_smtp_mailer_uses_implicit_tls_on_465_and_hides_errors(monkeypatch):
    class Broken(FakeSmtp):
        def login(self, user, password):
            raise email_login.smtplib.SMTPAuthenticationError(535, b"bad pw secret-detail")

    monkeypatch.setattr(email_login.smtplib, "SMTP_SSL", Broken)
    settings = EmailSettings.from_env({**ENV, "SMTP_PORT": "465"})
    with pytest.raises(MailError) as caught:
        smtp_mailer(settings)(build_message(settings, "a@b.co", "https://x.test/l", "en"))
    assert Broken.instances[-1].port == 465
    assert "secret-detail" not in str(caught.value) and "pw" not in str(caught.value)


def test_forged_first_forwarded_entry_does_not_reset_the_ip_limit(app):
    client = device(app)
    for i in range(10):
        forged = {"x-forwarded-for": f"1.1.1.{i}, 9.9.9.9"}
        assert ask(client, f"user{i}@example.com", headers=forged).status_code == 200
    forged = {"x-forwarded-for": "2.2.2.2, 9.9.9.9"}
    assert ask(client, "late@example.com", headers=forged).status_code == 429


def test_link_is_not_burned_when_it_cannot_be_used(app, outbox):
    client = device(app)
    ask(client)
    token = outbox.token()
    ru = device(app, "ru")  # a device of the other pool cannot use it
    assert ru.post("/api/email/verify", json={"token": token}).status_code == 404
    assert client.post("/api/email/verify", json={"token": token}).status_code == 200


def test_parallel_use_of_one_link_redeems_it_once(app, outbox):
    client = device(app)
    ask(client)
    token = outbox.token()
    with app.state.session_factory() as s:
        first = email_login.redeem_login_link(s, SETTINGS, None, token)
        s.commit()
    with app.state.session_factory() as s:
        assert email_login.redeem_login_link(s, SETTINGS, None, token) is None
    assert first is not None


def test_smtp_failure_is_logged_without_secrets(monkeypatch, caplog):
    class Broken(FakeSmtp):
        def login(self, user, password):
            raise email_login.smtplib.SMTPAuthenticationError(535, b"secret-detail")

    monkeypatch.setattr(email_login.smtplib, "SMTP", Broken)
    with pytest.raises(MailError), caplog.at_level("WARNING"):
        smtp_mailer(SETTINGS)(build_message(SETTINGS, "a@b.co", "https://x.test/l", "en"))
    assert "SMTPAuthenticationError 535" in caplog.text
    assert "secret-detail" not in caplog.text and "a@b.co" not in caplog.text


def test_link_url_follows_language():
    from cinemate.services.email_login import link_url

    assert link_url(SETTINGS, "t", "en") == f"{SETTINGS.base_url}/login/email/t"
    assert link_url(SETTINGS, "t", "ru") == f"{SETTINGS.base_url}/ru/login/email/t"
