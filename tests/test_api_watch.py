"""``GET /api/public/movies/{id}/watch``."""

import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import Movie, MovieWatch, WatchProvider


@pytest.fixture
def client():
    app = create_app("sqlite:///:memory:")
    with app.state.session_factory() as session:
        session.add_all(
            [
                Movie(id=1, tmdb_type="movie", tmdb_id=603, title="Matrix", year=1999),
                Movie(id=2, tmdb_type="tv", tmdb_id=1396, title="Show", year=2008),
                Movie(id=3, title="No TMDB"),
                WatchProvider(id=8, name="Netflix", logo_path="/n.png", display_priority=2),
                WatchProvider(id=9, name="Prime Video", logo_path=None, display_priority=1),
                WatchProvider(id=2, name="Apple TV", logo_path="/a.png", display_priority=3),
            ]
        )
        session.add(
            MovieWatch(
                movie_id=1,
                providers={
                    "US": {"subscription": [8, 9], "rent": [2], "buy": [2, 777]},
                    "DE": {"rent": [2]},
                },
            )
        )
        session.add(MovieWatch(movie_id=2, providers={}))
        session.commit()
    return TestClient(app)


def test_services_by_kind_in_display_order(client):
    r = client.get("/api/public/movies/1/watch?country=US")
    assert r.status_code == 200
    body = r.json()
    assert body["source"] == "JustWatch"
    assert body["country"] == "US"
    assert body["link"] == "https://www.themoviedb.org/movie/603/watch?locale=US"
    assert body["checked_at"] is not None
    assert [s["name"] for s in body["subscription"]] == ["Prime Video", "Netflix"]
    assert body["subscription"][1] == {"id": 8, "name": "Netflix", "logo_path": "/n.png"}
    assert [s["id"] for s in body["buy"]] == [2]  # 777 is not in the directory
    assert body["free"] == [] and body["ads"] == []


def test_default_country_and_lower_case(client):
    assert client.get("/api/public/movies/1/watch").json()["country"] == "US"
    assert client.get("/api/public/movies/1/watch?country=de").json()["rent"][0]["id"] == 2


def test_country_without_data_gives_empty_lists(client):
    body = client.get("/api/public/movies/1/watch?country=FR").json()
    assert body["subscription"] == [] and body["rent"] == []
    assert body["link"].endswith("/watch?locale=FR")
    assert body["source"] == "JustWatch"


def test_movie_without_data(client):
    for movie_id in (2, 3):  # checked with nothing found; never checked, no TMDB pair
        body = client.get(f"/api/public/movies/{movie_id}/watch?country=US").json()
        assert all(body[k] == [] for k in ("subscription", "free", "ads", "rent", "buy"))
    assert client.get("/api/public/movies/3/watch").json()["link"] is None
    assert client.get("/api/public/movies/3/watch").json()["checked_at"] is None


@pytest.mark.parametrize("country", ["XX", "USA", "1", "", "U"])
def test_unknown_country_is_422(client, country):
    assert client.get(f"/api/public/movies/1/watch?country={country}").status_code == 422


def test_unknown_movie_is_404(client):
    assert client.get("/api/public/movies/99/watch").status_code == 404
