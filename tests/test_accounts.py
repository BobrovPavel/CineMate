from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from cinemate.api.app import create_app
from cinemate.db.models import (
    DeviceSession,
    Event,
    Movie,
    Rating,
    SeenMark,
    User,
    UserIdentity,
)


@pytest.fixture
def app():
    app = create_app("sqlite:///:memory:")
    with app.state.session_factory() as s:
        s.add_all([Movie(id=i, title=f"M{i}") for i in (1, 2, 3)])
        s.commit()
    return app


def _device(app):
    """A fresh client = a fresh device with its own cookie jar."""
    return TestClient(app)


def _rate(client, movie_id, value):
    assert client.post("/api/ratings", json={"movie_id": movie_id, "value": value}).json()["ok"]


def _link(client):
    return client.post("/api/profile/link").json()["token"]


def _items(client):
    return {i["movie_id"]: i["value"] for i in client.get("/api/profile").json()["items"]}


def test_profile_is_not_saved_by_default(app):
    with _device(app) as client:
        client.post("/api/session")
        body = client.get("/api/profile").json()
    assert (body["saved"], body["providers"]) == (False, [])


def test_link_opens_the_same_profile_on_another_device(app):
    with _device(app) as phone, _device(app) as laptop:
        phone.post("/api/session")
        _rate(phone, 1, 1)
        token = _link(phone)
        laptop.post("/api/session")  # anonymous laptop with no ratings
        user = laptop.post("/api/login", json={"token": token}).json()
        assert user["user_id"] == phone.post("/api/session").json()["user_id"]
        assert _items(laptop) == {1: 1}
        assert laptop.get("/api/profile").json()["providers"] == ["secret_link"]
        _rate(laptop, 2, -1)  # both devices rate the same profile
        _rate(phone, 3, 1)
        assert _items(phone) == _items(laptop) == {1: 1, 2: -1, 3: 1}


def test_login_without_a_session_sets_cookie(app):
    with _device(app) as phone, _device(app) as laptop:
        phone.post("/api/session")
        token = _link(phone)
        response = laptop.post("/api/login", json={"token": token})
        assert "cinemate_session=" in response.headers["set-cookie"]
        assert laptop.get("/api/me").status_code == 200


def test_tokens_are_stored_only_as_hashes(app):
    with _device(app) as client:
        client.post("/api/session")
        cookie = client.cookies.get("cinemate_session")
        token = _link(client)
        assert len(token) >= 22  # 128+ bits of urlsafe base64
    with app.state.session_factory() as s:
        stored = [d.token_hash for d in s.scalars(select(DeviceSession))]
        stored += [i.identifier for i in s.scalars(select(UserIdentity))]
    assert token not in stored and cookie not in stored
    assert all(len(v) == 64 for v in stored)


def test_new_link_disables_the_old_one(app):
    with _device(app) as phone, _device(app) as other:
        phone.post("/api/session")
        old = _link(phone)
        new = _link(phone)
        assert old != new
        assert other.post("/api/login", json={"token": old}).status_code == 404
        assert other.post("/api/login", json={"token": new}).status_code == 200
    with app.state.session_factory() as s:
        assert len(s.scalars(select(UserIdentity)).all()) == 1


def test_unknown_link_is_404(app):
    with _device(app) as client:
        client.post("/api/session")
        assert client.post("/api/login", json={"token": "x" * 43}).status_code == 404
        assert client.post("/api/login", json={"token": "short"}).status_code == 422


def test_login_merges_the_anonymous_profile(app):
    with _device(app) as phone, _device(app) as laptop:
        phone.post("/api/session")
        _rate(phone, 1, 1)
        _rate(phone, 2, 1)
        phone.post("/api/seen", json={"movie_id": 3, "type": "watched"})
        token = _link(phone)
        anon = laptop.post("/api/session").json()["user_id"]
        _rate(laptop, 2, -1)  # later than the phone's rating of movie 2: wins
        _rate(laptop, 3, 1)
        laptop.post("/api/seen", json={"movie_id": 1, "type": "not_interested"})
        laptop.post("/api/login", json={"token": token})
        assert _items(laptop) == {1: 1, 2: -1, 3: 1}
        assert _items(phone) == {1: 1, 2: -1, 3: 1}
    with app.state.session_factory() as s:
        assert s.scalars(select(Rating).where(Rating.user_id == anon)).all() == []
        marks = {m.movie_id: m.type for m in s.scalars(select(SeenMark))}
    assert marks == {3: "watched", 1: "not_interested"}


def test_earlier_anonymous_rating_does_not_override(app):
    with _device(app) as phone, _device(app) as laptop:
        laptop.post("/api/session")
        _rate(laptop, 1, -1)
        phone.post("/api/session")
        _rate(phone, 1, 1)  # later
        token = _link(phone)
        laptop.post("/api/login", json={"token": token})
        assert _items(laptop) == {1: 1}


def test_saved_profile_of_the_device_is_not_merged(app):
    with _device(app) as a, _device(app) as b:
        a.post("/api/session")
        _rate(a, 1, 1)
        b.post("/api/session")
        _rate(b, 2, 1)
        _link(b)
        token_a = _link(a)
        b.post("/api/login", json={"token": token_a})  # b was saved: switch only
        assert _items(b) == {1: 1}
        assert _items(a) == {1: 1}
    with app.state.session_factory() as s:
        owners = {r.movie_id: r.user_id for r in s.scalars(select(Rating))}
    assert owners[2] != owners[1]  # b's own profile kept its rating, nothing was merged


def test_login_invalidates_the_matrix(app):
    with _device(app) as phone, _device(app) as laptop:
        phone.post("/api/session")
        token = _link(phone)
        laptop.post("/api/session")
        _rate(laptop, 1, 1)
        calls = []
        store = app.state.matrix_store
        original = store.invalidate
        store.invalidate = lambda *a, **k: (calls.append(a), original(*a, **k))[1]
        laptop.post("/api/login", json={"token": token})
    assert calls


def test_events_for_save_and_login(app):
    with _device(app) as phone, _device(app) as laptop:
        phone.post("/api/session")
        _link(phone)
        _link(phone)  # a second link is not a second save
        new = _link(phone)
        laptop.post("/api/login", json={"token": new})
    with app.state.session_factory() as s:
        types = [e.type for e in s.scalars(select(Event).order_by(Event.id))]
    assert types == ["profile_saved", "login"]


def test_logout_gives_a_new_anonymous_session(app):
    with _device(app) as phone, _device(app) as laptop:
        first = phone.post("/api/session").json()["user_id"]
        _rate(phone, 1, 1)
        token = _link(phone)
        laptop.post("/api/login", json={"token": token})
        fresh = laptop.post("/api/session/logout").json()["user_id"]
        assert fresh != first
        assert _items(laptop) == {}
        assert laptop.get("/api/profile").json()["saved"] is False
        assert _items(phone) == {1: 1}  # the other device stays signed in
        assert laptop.post("/api/login", json={"token": token}).status_code == 200
        assert _items(laptop) == {1: 1}


def test_logout_ends_only_this_device_session(app):
    with _device(app) as phone, _device(app) as laptop:
        phone.post("/api/session")
        token = _link(phone)
        laptop.post("/api/login", json={"token": token})
        old_cookie = laptop.cookies.get("cinemate_session")
        laptop.post("/api/session/logout")
        laptop.cookies.set("cinemate_session", old_cookie)
        assert laptop.get("/api/me").status_code == 401


def test_logout_requires_a_saved_profile(app):
    with _device(app) as client:
        client.post("/api/session")
        _rate(client, 1, 1)
        assert client.post("/api/session/logout").status_code == 409
        assert _items(client) == {1: 1}
    with _device(app) as client:
        assert client.post("/api/session/logout").status_code == 401


def test_identity_is_unique_per_provider(app):
    with app.state.session_factory() as s:
        u = User()
        s.add(u)
        s.flush()
        s.add(UserIdentity(user_id=u.id, provider="yandex", identifier="42"))
        s.commit()
        s.add(UserIdentity(user_id=u.id, provider="yandex", identifier="42"))
        with pytest.raises(IntegrityError):
            s.commit()
        s.rollback()
        s.add(UserIdentity(user_id=u.id, provider="vk", identifier="42"))
        s.commit()


def test_last_seen_is_refreshed_rarely(app):
    with _device(app) as client:
        client.post("/api/session")
        with app.state.session_factory() as s:
            device = s.scalars(select(DeviceSession)).one()
            device.last_seen_at = datetime.now(UTC) - timedelta(days=2)
            s.commit()
        client.get("/api/me")
        with app.state.session_factory() as s:
            seen = s.scalars(select(DeviceSession)).one().last_seen_at
            assert datetime.now(UTC) - seen.replace(tzinfo=UTC) < timedelta(minutes=1)


def test_login_keeps_a_rated_movie_off_the_watchlist(app):
    with _device(app) as phone, _device(app) as laptop:
        phone.post("/api/session")
        _rate(phone, 1, 1)  # saved profile rated 1 ...
        phone.post("/api/watchlist", json={"movie_id": 2})  # ... and wants 2
        token = _link(phone)
        laptop.post("/api/session")
        laptop.post("/api/watchlist", json={"movie_id": 1})  # anonymous wants 1 ...
        _rate(laptop, 2, -1)  # ... and rated 2
        laptop.post("/api/watchlist", json={"movie_id": 3})
        laptop.post("/api/login", json={"token": token})
        assert _items(laptop) == {1: 1, 2: -1}
        assert [i["movie_id"] for i in laptop.get("/api/watchlist").json()] == [3]
