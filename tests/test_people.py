import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import Movie, MovieCredit, Person, Rating, User
from cinemate.services.people import PERSON_MIN_PUBLIC_MOVIES
from cinemate.services.ratings import CINEMATE_MIN_RATINGS


def _movie(id, pop, **kw):
    base = {
        "id": id,
        "tmdb_type": "movie",
        "tmdb_id": 1000 + id,
        "title": f"Movie {id}",
        "poster_path": "/p.jpg",
        "overview": "text",
        "tmdb_popularity": pop,
        "year": 2020,
    }
    return Movie(**{**base, **kw})


def _credit(movie_id, person_id, role, character=None):
    return MovieCredit(movie_id=movie_id, person_id=person_id, role=role, character=character)


@pytest.fixture
def app(monkeypatch):
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as s:
        s.add_all(_movie(i, 100.0 - i) for i in range(1, 9))
        s.add_all([_movie(9, 50.0, poster_path=None), _movie(10, 40.0, tmdb_type="tv")])
        s.add_all(
            [
                Person(id=1, name="Ann Star", name_ru="Анна Стар", profile_path="/a.jpg"),
                Person(id=2, name="Bob Four", profile_path="/b.jpg"),
                Person(id=3, name="Cy NoPhoto"),
                Person(id=4, name="Di Mixed", profile_path="/d.jpg"),
                Person(id=5, name="Ed Hidden", profile_path="/e.jpg"),
            ]
        )
        s.flush()
        # 1: acts in 1..5 (5 public) + in closed movie 9; 2: acts in 1..4 only
        s.add_all(_credit(i, 1, "cast", f"Role {i}") for i in (1, 2, 3, 4, 5, 9))
        s.add_all(_credit(i, 2, "cast") for i in (1, 2, 3, 4))
        s.add_all(_credit(i, 3, "cast") for i in range(1, 7))
        # 4: acts in 6, directs 1, 2, 3, 4, 5 and creates the series 10
        s.add(_credit(6, 4, "cast", "Cameo"))
        s.add_all(_credit(i, 4, "director") for i in (1, 2, 3, 4, 5))
        s.add(_credit(10, 4, "creator"))
        s.add(_credit(9, 5, "cast"))
        s.flush()
        # movie 3 liked by 10 of 10 world viewers, movie 2 by 5 of 10
        for n in range(CINEMATE_MIN_RATINGS):
            u = User(pool="world")
            s.add(u)
            s.flush()
            s.add(Rating(user_id=u.id, movie_id=3, value=1))
            s.add(Rating(user_id=u.id, movie_id=2, value=1 if n < 5 else -1))
        s.commit()
    return app


def _get(app, path):
    return TestClient(app).get(path)


def test_threshold_is_five():
    assert PERSON_MIN_PUBLIC_MOVIES == 5


def test_open_actor_page_orders_liked_first_and_hides_closed_movies(app):
    data = _get(app, "/api/public/people/1?lang=en").json()
    assert data["public"] is True and data["director"] == []
    ids = [m["id"] for m in data["actor"]]
    assert ids == [3, 2, 1, 4, 5]  # liked 100%, liked 50%, then popularity; 9 is closed
    assert data["actor"][0]["cinemate"] == {"like_percent": 100.0, "ratings_count": 10}
    assert data["actor"][2]["cinemate"] is None
    assert data["actor"][0]["role"] == "Role 3"


def test_four_movies_is_not_public_but_answers(app):
    data = _get(app, "/api/public/people/2").json()
    assert data["public"] is False and len(data["actor"]) == 4


def test_no_photo_is_not_public(app):
    data = _get(app, "/api/public/people/3").json()
    assert data["public"] is False and len(data["actor"]) == 6 and data["profile_path"] is None


def test_actor_and_director_lists(app):
    data = _get(app, "/api/public/people/4").json()
    assert [m["id"] for m in data["actor"]] == [6]
    assert [(m["id"], m["role"]) for m in data["director"]] == [
        (3, "director"),
        (2, "director"),
        (1, "director"),
        (4, "director"),
        (5, "director"),
        (10, "creator"),
    ]
    assert data["public"] is True  # five directing films


def test_person_with_only_closed_movies(app):
    data = _get(app, "/api/public/people/5").json()
    assert data == {**data, "public": False, "actor": [], "director": []}


def test_both_languages(app):
    ru = _get(app, "/api/public/people/1?lang=ru").json()
    assert (ru["name"], ru["second_name"], ru["lang"]) == ("Анна Стар", "Ann Star", "ru")
    en = _get(app, "/api/public/people/1?lang=en").json()
    assert (en["name"], en["second_name"]) == ("Ann Star", None)
    no_ru = _get(app, "/api/public/people/2?lang=ru").json()
    assert (no_ru["name"], no_ru["second_name"]) == ("Bob Four", None)


def test_likes_are_per_pool(app):
    ru = _get(app, "/api/public/people/1?lang=ru").json()
    assert all(m["cinemate"] is None for m in ru["actor"])  # no ratings in the ru pool


def test_unknown_person_404(app):
    assert _get(app, "/api/public/people/999").status_code == 404


def test_closed_set_hides_everything(app, monkeypatch):
    monkeypatch.setenv("PUBLIC_MOVIES_LIMIT", "0")
    data = _get(app, "/api/public/people/1").json()
    assert data["public"] is False and data["actor"] == []


def test_sitemap_lists_open_people_and_is_cached(app):
    data = _get(app, "/api/public/sitemap/people").json()
    assert data == [{"id": 4, "name": "Di Mixed"}, {"id": 1, "name": "Ann Star"}]
    with app.state.session_factory() as s:
        s.add(_credit(7, 2, "cast"))
        s.commit()
    assert _get(app, "/api/public/sitemap/people").json() == data  # still the snapshot
    app.state.people_cache.invalidate()
    assert [p["id"] for p in _get(app, "/api/public/sitemap/people").json()] == [4, 1, 2]
