"""Films and series are counted and listed apart: ``type`` in the catalogue and its facets."""

import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import Movie, MovieGenre
from cinemate.services.browse import CatalogFilter, facets, is_type, query_catalog

MYSTERY, COMEDY, TALK = 9648, 35, 10767


def _movie(id, **kw):
    base = {
        "id": id,
        "tmdb_type": "movie",
        "tmdb_id": 1000 + id,
        "title": f"Title {id}",
        "poster_path": "/p.jpg",
        "overview": "text",
        "tmdb_popularity": 500.0 - id,
        "year": 2023,
        "countries": ["US"],
    }
    return Movie(**{**base, **kw})


@pytest.fixture
def app(monkeypatch):
    """Films 1-5 (mystery 2023), series 101-120 (20 mystery 2023 KR), 121-139 (19 comedy 2022
    JP)."""
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as s:
        s.add_all(_movie(i) for i in range(1, 6))
        s.add_all(_movie(i, tmdb_type="tv", countries=["KR"]) for i in range(101, 121))
        s.add_all(_movie(i, tmdb_type="tv", year=2022, countries=["JP"]) for i in range(121, 140))
        s.flush()
        s.add_all(
            MovieGenre(movie_id=i, genre_id=MYSTERY) for i in [*range(1, 6), *range(101, 121)]
        )
        s.add_all(MovieGenre(movie_id=i, genre_id=COMEDY) for i in range(121, 140))
        s.commit()
    return app


def test_is_type():
    assert is_type("tv", "tv") and not is_type("tv", "movie")
    assert is_type("movie", "movie") and is_type(None, "movie") and not is_type(None, "tv")


def test_facets_are_counted_apart(app):
    with app.state.session_factory() as s:
        films, series, both = facets(s, type="movie"), facets(s, type="tv"), facets(s)
    assert dict(films.years) == {2023: 5}
    assert dict(series.years) == {2023: 20, 2022: 19}
    assert dict(both.years) == {2023: 25, 2022: 19}
    assert dict(series.countries) == {"KR": 20, "JP": 19}
    assert {g.id: n for g, n in series.genres} == {MYSTERY: 20, COMEDY: 19}
    assert {g.id: n for g, n in films.genres} == {MYSTERY: 5}


def test_threshold_is_twenty_series(app):
    with app.state.session_factory() as s:
        series = facets(s, type="tv")
    assert series.genre_year == [(MYSTERY, 2023, 20)]  # 19 comedy series of 2022: no pair
    assert series.genre_country == [(MYSTERY, "KR", 20)]
    with app.state.session_factory() as s:
        assert facets(s, type="movie").genre_year == []


def test_catalog_lists_one_type_and_total_matches(app):
    with app.state.session_factory() as s:
        for type_, total in (("movie", 5), ("tv", 39)):
            page = query_catalog(
                s, CatalogFilter(type=type_), pool="world", sort="popular", page_size=60
            )
            assert page.total == total
            assert all(is_type(r.movie.tmdb_type, type_) for r in page.rows)
        mystery = query_catalog(
            s, CatalogFilter(type="tv", genre_id=MYSTERY, year=2023), pool="world"
        )
        assert mystery.total == 20


def test_api_facets_and_catalog(app):
    client = TestClient(app)
    series = client.get("/api/public/catalog/facets?type=tv").json()
    assert series["type"] == "tv" and series["min_indexable"] == 20
    assert series["genre_year"] == [[MYSTERY, 2023, 20]]
    films = client.get("/api/public/catalog/facets?type=movie").json()
    assert films["type"] == "movie" and films["genre_year"] == []
    assert client.get("/api/public/catalog/facets").json()["type"] is None
    assert client.get("/api/public/catalog/facets?type=x").status_code == 422
    page = client.get(f"/api/public/catalog?type=tv&genre={MYSTERY}&year=2023&sort=popular").json()
    assert page["total"] == 20 and {i["type"] for i in page["items"]} == {"tv"}
    page = client.get(f"/api/public/catalog?type=movie&genre={MYSTERY}&sort=popular").json()
    assert page["total"] == 5 and {i["type"] for i in page["items"]} == {"movie"}
