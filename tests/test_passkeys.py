"""Passkey sign-in with a fake authenticator (a P-256 key that signs like a device would)."""

import base64
import hashlib
import json
import os
from datetime import timedelta

import cbor2
import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from cinemate.api.app import create_app
from cinemate.db.models import (
    Movie,
    PasskeyChallenge,
    PasskeyCredential,
    Rating,
    User,
    UserIdentity,
)
from cinemate.services.passkeys import MAX_LIVE_CHALLENGES, PasskeySettings

ORIGIN = "https://mycinemate.com"
SETTINGS = PasskeySettings.from_env({"PUBLIC_BASE_URL": ORIGIN + "/"})
RP_HASH = hashlib.sha256(b"mycinemate.com").digest()


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


class Authenticator:
    """A device with one passkey."""

    def __init__(self):
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.credential_id = os.urandom(32)
        self.counter = 0

    def _client_data(self, kind, challenge, origin):
        return json.dumps(
            {"type": kind, "challenge": challenge, "origin": origin, "crossOrigin": False}
        ).encode()

    def register(self, options, origin=ORIGIN, flags=0x45):
        numbers = self.key.public_key().public_numbers()
        cose = cbor2.dumps(
            {
                1: 2,
                3: -7,
                -1: 1,
                -2: numbers.x.to_bytes(32, "big"),
                -3: numbers.y.to_bytes(32, "big"),
            }
        )
        auth_data = (
            RP_HASH
            + bytes([flags])
            + self.counter.to_bytes(4, "big")
            + bytes(16)
            + len(self.credential_id).to_bytes(2, "big")
            + self.credential_id
            + cose
        )
        attestation = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": auth_data})
        client = self._client_data("webauthn.create", options["challenge"], origin)
        return {
            "id": b64(self.credential_id),
            "rawId": b64(self.credential_id),
            "type": "public-key",
            "response": {"clientDataJSON": b64(client), "attestationObject": b64(attestation)},
        }

    def sign_in(self, options, origin=ORIGIN, flags=0x05, key=None, bump=True):
        if bump:
            self.counter += 1
        auth_data = RP_HASH + bytes([flags]) + self.counter.to_bytes(4, "big")
        client = self._client_data("webauthn.get", options["challenge"], origin)
        signed = auth_data + hashlib.sha256(client).digest()
        signature = (key or self.key).sign(signed, ec.ECDSA(hashes.SHA256()))
        return {
            "id": b64(self.credential_id),
            "rawId": b64(self.credential_id),
            "type": "public-key",
            "response": {
                "clientDataJSON": b64(client),
                "authenticatorData": b64(auth_data),
                "signature": b64(signature),
            },
        }


@pytest.fixture
def app():
    app = create_app("sqlite:///:memory:", passkey_settings=SETTINGS, warm_matrices=False)
    with app.state.session_factory() as s:
        s.add_all([Movie(id=i, title=f"M{i}") for i in (1, 2, 3)])
        s.commit()
    return app


def device(app, lang="en"):
    client = TestClient(app, base_url="http://testserver")
    assert client.post("/api/session", headers={"accept-language": lang}).status_code == 200
    return client


def add_passkey(client, auth=None):
    auth = auth or Authenticator()
    options = client.post("/api/passkey/register/options").json()
    reply = client.post("/api/passkey/register/verify", json={"credential": auth.register(options)})
    assert reply.status_code == 200, reply.text
    return auth


def login(client, credential_for):
    options = client.post("/api/passkey/login/options").json()
    return client.post("/api/passkey/login/verify", json={"credential": credential_for(options)})


def rate(client, movie_id, value=1):
    assert (
        client.post("/api/ratings", json={"movie_id": movie_id, "value": value}).status_code == 200
    )


def rated(client):
    return {i["movie_id"] for i in client.get("/api/profile").json()["items"]}


def test_settings_from_base_url():
    assert PasskeySettings("mycinemate.com", ORIGIN) == SETTINGS
    local = PasskeySettings.from_env({"PUBLIC_BASE_URL": "http://localhost:3000"})
    assert local == PasskeySettings("localhost", "http://localhost:3000")
    assert PasskeySettings.from_env({}) is None
    assert PasskeySettings.from_env({"PUBLIC_BASE_URL": "mycinemate.com"}) is None


def test_off_without_settings():
    app = create_app("sqlite:///:memory:", passkey_settings=None, warm_matrices=False)
    app.state.passkey_settings = None
    client = device(app)
    assert client.post("/api/passkey/register/options").status_code == 404
    assert client.post("/api/passkey/login/options").status_code == 404
    assert "passkey" not in client.get("/api/profile").json()["oauth_providers"]


@pytest.mark.parametrize("lang", ["en", "ru"])
def test_profile_lists_passkey_for_both_pools(app, lang):
    client = device(app, lang)
    assert "passkey" in client.get("/api/profile").json()["oauth_providers"]


def test_options_ask_for_a_discoverable_key_with_user_verification(app):
    client = device(app)
    options = client.post("/api/passkey/register/options").json()
    assert options["rp"]["id"] == "mycinemate.com"
    assert options["authenticatorSelection"]["residentKey"] == "required"
    assert options["authenticatorSelection"]["userVerification"] == "required"
    login_options = client.post("/api/passkey/login/options").json()
    assert login_options["rpId"] == "mycinemate.com"
    assert login_options["userVerification"] == "required"
    assert "allowCredentials" not in login_options or not login_options["allowCredentials"]


def test_register_requires_a_session(app):
    assert TestClient(app).post("/api/passkey/register/options").status_code == 401


def test_registration_saves_the_profile_and_stores_only_the_public_key(app):
    client = device(app)
    auth = add_passkey(client)
    profile = client.get("/api/profile").json()
    assert profile["saved"] is True
    assert profile["providers"] == ["passkey"]
    with app.state.session_factory() as s:
        identity = s.scalars(select(UserIdentity)).one()
        stored = s.scalars(select(PasskeyCredential)).one()
        assert identity.provider == "passkey"
        assert identity.identifier == hashlib.sha256(b64(auth.credential_id).encode()).hexdigest()
        assert unb64(stored.credential_id) == auth.credential_id
        # a public key in COSE form: no private key material anywhere
        assert cbor2.loads(stored.public_key)[1] == 2
        assert s.scalar(select(func.count()).select_from(PasskeyChallenge)) == 0


def test_passkey_opens_the_same_profile_on_another_device(app):
    first = device(app)
    rate(first, 1)
    auth = add_passkey(first)
    other = device(app)
    rate(other, 2, -1)
    reply = login(other, auth.sign_in)
    assert reply.status_code == 200
    assert reply.json()["pool"] == "world"
    assert rated(other) == {1, 2}  # its own anonymous ratings moved into the profile
    assert other.get("/api/profile").json()["providers"] == ["passkey"]


def test_passkey_signs_in_a_browser_without_a_session(app):
    first = device(app)
    rate(first, 1)
    auth = add_passkey(first)
    fresh = TestClient(app)
    reply = login(fresh, auth.sign_in)
    assert reply.status_code == 200
    assert "cinemate_session" in fresh.cookies
    assert rated(fresh) == {1}


def test_login_does_not_merge_into_a_saved_profile_of_the_device(app):
    first = device(app)
    auth = add_passkey(first)
    saved_other = device(app)
    add_passkey(saved_other)
    rate(saved_other, 3)
    assert login(saved_other, auth.sign_in).status_code == 200
    with app.state.session_factory() as s:
        assert s.scalar(select(func.count()).select_from(Rating)) == 1  # still with its owner


def test_foreign_key_is_rejected(app):
    client = device(app)
    auth = add_passkey(client)
    thief = device(app)
    # signed by another key, claiming the credential id of the real one
    assert (
        login(
            thief, lambda o: auth.sign_in(o, key=ec.generate_private_key(ec.SECP256R1()))
        ).status_code
        == 401
    )
    assert thief.get("/api/profile").json()["saved"] is False


def test_unknown_credential_is_rejected(app):
    client = device(app)
    add_passkey(client)
    stranger = Authenticator()
    assert login(device(app), stranger.sign_in).status_code == 401


def test_challenge_cannot_be_replayed(app):
    client = device(app)
    auth = add_passkey(client)
    options = client.post("/api/passkey/login/options").json()
    credential = auth.sign_in(options)
    assert (
        client.post("/api/passkey/login/verify", json={"credential": credential}).status_code == 200
    )
    assert (
        client.post("/api/passkey/login/verify", json={"credential": credential}).status_code == 401
    )


def test_registration_challenge_cannot_be_replayed(app):
    client = device(app)
    auth = Authenticator()
    options = client.post("/api/passkey/register/options").json()
    credential = auth.register(options)
    assert (
        client.post("/api/passkey/register/verify", json={"credential": credential}).status_code
        == 200
    )
    assert (
        client.post("/api/passkey/register/verify", json={"credential": credential}).status_code
        == 400
    )
    with app.state.session_factory() as s:
        assert s.scalar(select(func.count()).select_from(PasskeyCredential)) == 1


def test_challenge_made_up_by_the_client_is_rejected(app):
    client = device(app)
    auth = Authenticator()
    options = {"challenge": b64(os.urandom(32))}
    reply = client.post("/api/passkey/register/verify", json={"credential": auth.register(options)})
    assert reply.status_code == 400
    assert client.get("/api/profile").json()["saved"] is False


def test_login_challenge_does_not_serve_registration(app):
    client = device(app)
    auth = Authenticator()
    options = client.post("/api/passkey/login/options").json()
    reply = client.post("/api/passkey/register/verify", json={"credential": auth.register(options)})
    assert reply.status_code == 400


def test_registration_challenge_of_another_profile_is_rejected(app):
    alice, mallory = device(app), device(app)
    options = alice.post("/api/passkey/register/options").json()
    reply = mallory.post(
        "/api/passkey/register/verify", json={"credential": Authenticator().register(options)}
    )
    assert reply.status_code == 400
    assert mallory.get("/api/profile").json()["saved"] is False


def test_expired_challenge_is_rejected(app):
    client = device(app)
    auth = add_passkey(client)
    options = client.post("/api/passkey/login/options").json()
    with app.state.session_factory() as s:
        row = s.scalars(select(PasskeyChallenge)).one()
        row.expires_at = row.expires_at - timedelta(minutes=10)
        s.commit()
    assert (
        client.post(
            "/api/passkey/login/verify", json={"credential": auth.sign_in(options)}
        ).status_code
        == 401
    )


def test_other_site_origin_is_rejected(app):
    client = device(app)
    options = client.post("/api/passkey/register/options").json()
    reply = client.post(
        "/api/passkey/register/verify",
        json={"credential": Authenticator().register(options, origin="https://evil.example")},
    )
    assert reply.status_code == 400
    auth = add_passkey(client)
    options = client.post("/api/passkey/login/options").json()
    credential = auth.sign_in(options, origin="https://evil.example")
    assert (
        client.post("/api/passkey/login/verify", json={"credential": credential}).status_code == 401
    )


def test_user_verification_is_required(app):
    client = device(app)
    options = client.post("/api/passkey/register/options").json()
    credential = Authenticator().register(options, flags=0x41)  # present but not verified
    assert (
        client.post("/api/passkey/register/verify", json={"credential": credential}).status_code
        == 400
    )
    auth = add_passkey(client)
    options = client.post("/api/passkey/login/options").json()
    assert (
        client.post(
            "/api/passkey/login/verify", json={"credential": auth.sign_in(options, flags=0x01)}
        ).status_code
        == 401
    )


def test_counter_that_goes_back_is_rejected_and_progress_is_stored(app):
    client = device(app)
    auth = add_passkey(client)
    assert login(client, auth.sign_in).status_code == 200
    assert login(client, auth.sign_in).status_code == 200
    with app.state.session_factory() as s:
        assert s.scalars(select(PasskeyCredential)).one().sign_count == 2
    auth.counter = 1  # a clone that is behind
    assert login(client, lambda o: auth.sign_in(o, bump=False)).status_code == 401


def test_same_passkey_cannot_be_added_twice(app):
    client = device(app)
    auth = add_passkey(client)
    other = device(app)
    options = other.post("/api/passkey/register/options").json()
    reply = other.post("/api/passkey/register/verify", json={"credential": auth.register(options)})
    assert reply.status_code == 400
    with app.state.session_factory() as s:
        assert s.scalar(select(func.count()).select_from(PasskeyCredential)) == 1


def test_garbage_answers_are_rejected(app):
    client = device(app)
    for body in ({"credential": {}}, {"credential": {"response": {"clientDataJSON": "!!"}}}):
        assert client.post("/api/passkey/login/verify", json=body).status_code == 401
        assert client.post("/api/passkey/register/verify", json=body).status_code == 400


def test_passkey_of_the_other_pool_does_not_sign_in(app):
    ru = device(app, "ru")
    auth = add_passkey(ru)
    world = device(app, "en")
    assert login(world, auth.sign_in).status_code == 401
    assert world.get("/api/profile").json()["saved"] is False


def test_second_passkey_goes_to_the_same_profile(app):
    client = device(app)
    first = add_passkey(client)
    second = add_passkey(client)
    assert client.get("/api/profile").json()["providers"] == ["passkey"]
    with app.state.session_factory() as s:
        assert s.scalar(select(func.count()).select_from(PasskeyCredential)) == 2
        assert len({i.user_id for i in s.scalars(select(UserIdentity))}) == 1
    other = device(app)
    assert login(other, second.sign_in).status_code == 200
    assert first.credential_id != second.credential_id


def test_waiting_challenges_are_capped_and_old_ones_purged(app):
    client = device(app)
    with app.state.session_factory() as s:
        user_id = s.scalars(select(User.id)).first()
        assert user_id is not None
        for i in range(MAX_LIVE_CHALLENGES):
            s.add(
                PasskeyChallenge(
                    challenge=f"c{i}",
                    purpose="login",
                    expires_at=s.scalar(select(func.now())) + timedelta(minutes=1),
                )
            )
        s.commit()
    assert client.post("/api/passkey/login/options").status_code == 429
    with app.state.session_factory() as s:
        for row in s.scalars(select(PasskeyChallenge)):
            row.expires_at = row.expires_at - timedelta(days=1)
        s.commit()
    assert client.post("/api/passkey/login/options").status_code == 200
    with app.state.session_factory() as s:
        assert s.scalar(select(func.count()).select_from(PasskeyChallenge)) == 1
