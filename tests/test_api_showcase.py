from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import Movie, Rating, User
from cinemate.services.showcase import ShowcaseCache, build_showcase


def _seed(app):
    with app.state.session_factory() as session:
        session.add_all(
            [
                Movie(id=1, title="A", poster_path="/a.jpg"),
                Movie(id=2, title="B", poster_path="/b.jpg"),
                Movie(id=3, title="C", poster_path=None),
                Movie(id=4, title="D", poster_path="/d.jpg"),
            ]
        )
        ru = [User(is_synthetic=True, pool="ru") for _ in range(3)]
        world = [User(is_synthetic=True, pool="world") for _ in range(2)]
        session.add_all(ru + world)
        session.flush()
        # ru: movie 3 (no poster) most liked, then 2, then 1; movie 4 only disliked
        for user in ru:
            session.add(Rating(user_id=user.id, movie_id=3, value=1))
        for user in ru[:2]:
            session.add(Rating(user_id=user.id, movie_id=2, value=1))
        session.add(Rating(user_id=ru[0].id, movie_id=1, value=1))
        session.add(Rating(user_id=ru[0].id, movie_id=4, value=-1))
        for user in world:
            session.add(Rating(user_id=user.id, movie_id=4, value=1))
        session.commit()


def test_showcase_public_without_cookie_by_language():
    app = create_app("sqlite:///:memory:")
    _seed(app)
    with TestClient(app) as client:
        ru = client.get("/api/showcase", headers={"accept-language": "ru"})
        world = client.get("/api/showcase", headers={"accept-language": "en"})
    assert ru.status_code == 200
    body = ru.json()
    assert [p["movie_id"] for p in body["posters"]] == [2, 1]
    assert body["posters"][0]["poster_path"] == "/b.jpg"
    assert body["ratings_count"] == 3 + 2 + 1 + 1 + 2
    assert body["movies_count"] == 4
    assert [p["movie_id"] for p in world.json()["posters"]] == [4]


def test_showcase_empty_database():
    with TestClient(create_app("sqlite:///:memory:")) as client:
        response = client.get("/api/showcase")
    assert response.json() == {"posters": [], "ratings_count": 0, "movies_count": 0}


def test_showcase_limits_wall_size():
    app = create_app("sqlite:///:memory:")
    _seed(app)
    with app.state.session_factory() as session:
        assert len(build_showcase(session, "ru", size=1).posters) == 1


def test_cache_reuses_value_until_ttl():
    app = create_app("sqlite:///:memory:")
    _seed(app)
    now = [0.0]
    cache = ShowcaseCache(ttl=10, clock=lambda: now[0])
    with app.state.session_factory() as session:
        first = cache.get(session, "ru")
        session.add(Movie(id=9, title="Z"))
        session.commit()
        assert cache.get(session, "ru") is first
        now[0] = 11.0
        assert cache.get(session, "ru").movies_count == 5
