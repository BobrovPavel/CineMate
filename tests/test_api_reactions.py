"""``GET /api/reactions``: the visitor's own marks for a batch of cards."""

import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import Movie, Rating, SeenMark, User


@pytest.fixture
def app():
    app = create_app("sqlite:///:memory:")
    with app.state.session_factory() as session:
        session.add_all([Movie(id=i, title=f"M{i}") for i in (1, 2, 3, 4)])
        other = User(is_synthetic=True)
        session.add(other)
        session.flush()
        session.add_all(
            [
                Rating(user_id=other.id, movie_id=1, value=-1),
                SeenMark(user_id=other.id, movie_id=4, type="want"),
            ]
        )
        session.commit()
    return app


@pytest.fixture
def client(app):
    with TestClient(app) as client:
        client.post("/api/session")
        yield client


def _me(app, client):
    with app.state.session_factory() as session:
        return session.get(User, client.get("/api/me").json()["user_id"])


def test_returns_only_own_reactions(app, client):
    user = _me(app, client)
    with app.state.session_factory() as session:
        session.add_all(
            [
                Rating(user_id=user.id, movie_id=2, value=1),
                SeenMark(user_id=user.id, movie_id=3, type="want"),
            ]
        )
        session.commit()
    body = client.get("/api/reactions", params={"ids": "1,2,3,4"}).json()
    assert body == [
        {"movie_id": 2, "user_value": 1, "user_mark": None},
        {"movie_id": 3, "user_value": None, "user_mark": "want"},
    ]


def test_unknown_ids_are_skipped(client):
    assert client.get("/api/reactions", params={"ids": "999,1000"}).json() == []


def test_more_than_60_ids_is_422(client):
    ids = ",".join(str(i) for i in range(1, 62))
    assert client.get("/api/reactions", params={"ids": ids}).status_code == 422
    ok = ",".join(str(i) for i in range(1, 61))
    assert client.get("/api/reactions", params={"ids": ok}).status_code == 200


def test_bad_ids_are_422(client):
    assert client.get("/api/reactions", params={"ids": "1,x"}).status_code == 422


def test_without_session_is_401(app):
    with TestClient(app) as anonymous:
        assert anonymous.get("/api/reactions", params={"ids": "1"}).status_code == 401
