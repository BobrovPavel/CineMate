import pytest
from fastapi.testclient import TestClient
from sqlalchemy import inspect

from cinemate.api.app import create_app
from cinemate.db.models import Collection, Movie


def _movie(id, pop, **kw):
    base = {
        "id": id,
        "tmdb_type": "movie",
        "tmdb_id": 100 + id,
        "title": f"Movie {id}",
        "poster_path": "/p.jpg",
        "overview": "text",
        "tmdb_popularity": pop,
    }
    return Movie(**{**base, **kw})


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("PUBLIC_MOVIES_LIMIT", "100")
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as session:
        session.add_all(
            [
                Collection(id=1, name="Wizards", name_ru="Волшебники"),
                Collection(id=2, name="Lonely"),
                _movie(1, 50, title="Part 2", year=2005, collection_id=1, certification_us="PG-13"),
                _movie(
                    2,
                    40,
                    title="Part 1",
                    year=2001,
                    collection_id=1,
                    certification_us="PG",
                    certification_ru="12+",
                ),
                _movie(3, 30, title="Part 3", year=None, collection_id=1),
                _movie(4, 20, title="Hidden", year=2010, collection_id=1, poster_path=None),
                _movie(5, 10, title="Alone", year=2000, collection_id=2),
                _movie(6, 9, title="No collection", year=2000),
            ]
        )
        session.commit()
    with TestClient(app) as c:
        yield c


def test_franchise_ordered_by_year_current_marked(client):
    body = client.get("/api/public/movies/1?lang=en").json()
    franchise = body["franchise"]
    assert franchise["name"] == "Wizards"
    assert [(m["id"], m["current"]) for m in franchise["movies"]] == [
        (2, False),
        (1, True),
        (3, False),  # no year: last
    ]
    assert franchise["movies"][0]["title"] == "Part 1" and franchise["movies"][0]["year"] == 2001


def test_franchise_skips_movies_outside_public_set(client):
    ids = [m["id"] for m in client.get("/api/public/movies/2").json()["franchise"]["movies"]]
    assert 4 not in ids


def test_franchise_name_in_russian(client):
    assert client.get("/api/public/movies/1?lang=ru").json()["franchise"]["name"] == "Волшебники"


def test_single_film_series_is_not_shown(client):
    assert client.get("/api/public/movies/5").json()["franchise"] is None


def test_no_collection_no_franchise(client):
    body = client.get("/api/public/movies/6").json()
    assert body["franchise"] is None and body["certification"] is None


def test_certification_per_language_and_fallback(client):
    assert client.get("/api/public/movies/2?lang=ru").json()["certification"] == "12+"
    assert client.get("/api/public/movies/2?lang=en").json()["certification"] == "PG"
    # no Russian rating: the American one
    assert client.get("/api/public/movies/1?lang=ru").json()["certification"] == "PG-13"


def test_movie_page_for_signed_in_user_has_franchise(client):
    assert client.post("/api/session").status_code == 200
    body = client.get("/api/movies/1").json()
    assert [m["id"] for m in body["franchise"]["movies"]] == [2, 1, 3]
    assert body["franchise"]["movies"][1]["current"] is True


def test_collection_id_is_indexed():
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    names = {i["name"] for i in inspect(app.state.engine).get_indexes("movies")}
    assert "ix_movies_collection_id" in names
