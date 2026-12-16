import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from cinemate.api.app import create_app
from cinemate.config import RecommenderSettings
from cinemate.db.models import Event, Movie, MovieGenre, Rating, SeenMark, User
from cinemate.services.users import set_rating
from cinemate.services.watchlist import (
    AlreadyRated,
    add_to_watchlist,
    get_watchlist,
    remove_from_watchlist,
)


@pytest.fixture
def app():
    app = create_app(
        "sqlite:///:memory:", recommender_settings=RecommenderSettings(min_user_ratings=5)
    )
    with app.state.session_factory() as session:
        session.add_all(
            [Movie(id=i, title=f"M{i}", title_ru=f"Ру{i}", year=2000 + i) for i in range(1, 9)]
        )
        session.add(MovieGenre(movie_id=1, genre_id=18))
        for _ in range(6):
            other = User(is_synthetic=True)
            session.add(other)
            session.flush()
            for movie_id in range(1, 8):
                session.add(Rating(user_id=other.id, movie_id=movie_id, value=1))
        session.commit()
    return app


@pytest.fixture
def client(app):
    with TestClient(app) as client:
        client.post("/api/session")
        yield client


def _marks(app):
    with app.state.session_factory() as session:
        return [(m.movie_id, m.type) for m in session.scalars(select(SeenMark))]


def test_requires_session(app):
    with TestClient(app) as anon:
        assert anon.get("/api/watchlist").status_code == 401
        assert anon.post("/api/watchlist", json={"movie_id": 1}).status_code == 401
        assert anon.delete("/api/watchlist/1").status_code == 401


def test_add_list_and_remove(client, app):
    assert client.get("/api/watchlist").json() == []
    assert client.post("/api/watchlist", json={"movie_id": 1}).json() == {
        "ok": True,
        "rated_count": 0,
    }
    client.post("/api/watchlist", json={"movie_id": 2})
    items = client.get("/api/watchlist").json()
    assert [i["movie_id"] for i in items] == [2, 1]  # newest first
    assert items[1]["title"] == "M1"
    assert items[1]["title_ru"] == "Ру1"
    assert items[1]["genres"] == ["Drama"]
    assert items[1]["genres_ru"] == ["драма"]
    assert items[1]["added_at"] is not None
    assert client.delete("/api/watchlist/1").json()["ok"] is True
    assert [i["movie_id"] for i in client.get("/api/watchlist").json()] == [2]
    assert _marks(app) == [(2, "want")]


def test_add_twice_keeps_one_entry_and_the_date(client, app):
    client.post("/api/watchlist", json={"movie_id": 1})
    first = client.get("/api/watchlist").json()[0]["added_at"]
    client.post("/api/watchlist", json={"movie_id": 1})
    items = client.get("/api/watchlist").json()
    assert len(items) == 1
    assert items[0]["added_at"] == first


def test_remove_missing_is_ok_and_keeps_other_marks(client, app):
    client.post("/api/seen", json={"movie_id": 3, "type": "watched"})
    assert client.delete("/api/watchlist/3").json()["ok"] is True
    assert client.delete("/api/watchlist/999").json()["ok"] is True
    assert _marks(app) == [(3, "watched")]


def test_unknown_movie_is_404_and_rated_movie_is_409(client):
    assert client.post("/api/watchlist", json={"movie_id": 999}).status_code == 404
    client.post("/api/ratings", json={"movie_id": 1, "value": 1})
    assert client.post("/api/watchlist", json={"movie_id": 1}).status_code == 409


def test_want_replaces_another_mark(client, app):
    client.post("/api/seen", json={"movie_id": 3, "type": "not_interested"})
    client.post("/api/watchlist", json={"movie_id": 3})
    assert _marks(app) == [(3, "want")]


@pytest.mark.parametrize("value", [1, -1])
def test_rating_removes_the_movie_from_the_list(client, app, value):
    client.post("/api/watchlist", json={"movie_id": 2})
    client.post("/api/watchlist", json={"movie_id": 3})
    client.post("/api/ratings", json={"movie_id": 2, "value": value})
    assert [i["movie_id"] for i in client.get("/api/watchlist").json()] == [3]
    assert _marks(app) == [(3, "want")]
    assert client.get("/api/movies/2").json()["user_mark"] is None


def test_rating_keeps_other_marks(client, app):
    client.post("/api/seen", json={"movie_id": 2, "type": "watched"})
    client.post("/api/ratings", json={"movie_id": 2, "value": 1})
    assert _marks(app) == [(2, "watched")]


def test_want_does_not_create_a_rating(client):
    client.post("/api/watchlist", json={"movie_id": 2})
    assert client.get("/api/profile").json()["items"] == []
    assert client.get("/api/me").json()["rated_count"] == 0


def test_movie_page_shows_the_mark(client):
    assert client.get("/api/movies/2").json()["user_mark"] is None
    client.post("/api/watchlist", json={"movie_id": 2})
    assert client.get("/api/movies/2").json()["user_mark"] == "want"


def test_watchlist_leaves_the_feed_and_does_not_come_back(client):
    for movie_id in range(1, 4):
        client.post("/api/ratings", json={"movie_id": movie_id, "value": 1})
    for movie_id in (4, 5):
        client.post("/api/ratings", json={"movie_id": movie_id, "value": 1})
    ids = lambda: [i["movie"]["id"] for i in client.get("/api/recommendations").json()["items"]]  # noqa: E731
    assert {6, 7} <= set(ids())
    client.post("/api/watchlist", json={"movie_id": 6})
    assert 6 not in ids()
    assert 7 in ids()
    client.delete("/api/watchlist/6")
    assert 6 in ids()


def test_reaction_event_only_with_session_id(client, app):
    client.post("/api/watchlist", json={"movie_id": 1})
    client.post("/api/watchlist", json={"movie_id": 2, "session_id": "s1"})
    with app.state.session_factory() as session:
        events = [(e.type, e.movie_id, e.session_id) for e in session.scalars(select(Event))]
    assert events == [("want", 2, "s1")]


def test_search_marks_wanted_movies(client, app):
    with app.state.session_factory() as session:
        for movie_id in (1, 2):
            movie = session.get(Movie, movie_id)
            movie.tmdb_type, movie.tmdb_id, movie.title = "movie", 100 + movie_id, "Findme"
        session.commit()
    client.post("/api/watchlist", json={"movie_id": 2})
    results = client.get("/api/search", params={"q": "Findme"}).json()
    assert {r["movie_id"]: r["wanted"] for r in results} == {1: False, 2: True}


def test_service_functions(app):
    with app.state.session_factory() as session:
        user = User()
        session.add(user)
        session.flush()
        add_to_watchlist(session, user, 1)
        assert [e.movie.id for e in get_watchlist(session, user)] == [1]
        assert remove_from_watchlist(session, user, 1) is True
        assert remove_from_watchlist(session, user, 1) is False
        add_to_watchlist(session, user, 1)
        set_rating(session, user, 1, -1)
        assert get_watchlist(session, user) == []
        with pytest.raises(AlreadyRated):
            add_to_watchlist(session, user, 1)


def _mark(client, movie_id, type):
    client.post("/api/seen", json={"movie_id": movie_id, "type": type})


def test_marks_by_type_newest_first(client):
    _mark(client, 1, "not_interested")
    _mark(client, 2, "watched")
    _mark(client, 3, "not_interested")
    hidden = client.get("/api/marks", params={"type": "not_interested"}).json()
    assert [i["movie_id"] for i in hidden] == [3, 1]
    assert hidden[1]["title_ru"] == "Ру1"
    assert hidden[1]["genres"] == ["Drama"]
    assert hidden[1]["added_at"] is not None
    watched = client.get("/api/marks", params={"type": "watched"}).json()
    assert [i["movie_id"] for i in watched] == [2]


def test_marks_rejects_other_types_and_anonymous(app, client):
    assert client.get("/api/marks", params={"type": "want"}).status_code == 422
    assert client.get("/api/marks").status_code == 422
    with TestClient(app) as anon:
        assert anon.get("/api/marks", params={"type": "watched"}).status_code == 401
        assert anon.delete("/api/seen/1").status_code == 401


def test_marks_of_another_user_are_not_shown(app, client):
    _mark(client, 1, "watched")
    with TestClient(app) as other:
        other.post("/api/session")
        assert other.get("/api/marks", params={"type": "watched"}).json() == []
        assert other.delete("/api/seen/1").status_code == 404
    assert _marks(app) == [(1, "watched")]


def test_delete_seen_removes_mark_once(client, app):
    _mark(client, 1, "not_interested")
    assert client.delete("/api/seen/1").json()["ok"] is True
    assert _marks(app) == []
    assert client.delete("/api/seen/1").status_code == 404
    assert client.delete("/api/seen/999").status_code == 404


def test_delete_seen_keeps_want(client, app):
    client.post("/api/watchlist", json={"movie_id": 2})
    assert client.delete("/api/seen/2").status_code == 404
    assert _marks(app) == [(2, "want")]


def test_unhidden_movie_returns_to_recommendations(client):
    def feed_ids():
        return {i["movie"]["id"] for i in client.get("/api/recommendations").json()["items"]}

    assert 1 in feed_ids()
    _mark(client, 1, "not_interested")
    assert 1 not in feed_ids()
    client.delete("/api/seen/1")
    assert 1 in feed_ids()


def test_watched_list_leaves_out_rated_movies(client):
    _mark(client, 1, "watched")
    _mark(client, 2, "watched")
    client.post("/api/ratings", json={"movie_id": 1, "value": 1})
    watched = client.get("/api/marks", params={"type": "watched"}).json()
    assert [i["movie_id"] for i in watched] == [2]
