"""Open selections by TMDB keyword (English version only), #416."""

import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import Keyword, Movie, MovieKeyword
from cinemate.services.browse import (
    EXCLUDED_KEYWORDS,
    MAX_PAGE_KEYWORDS,
    MIN_INDEXABLE_MOVIES,
    CatalogFilter,
    build_snapshot,
    indexable_keywords,
    keyword_info,
    movie_keywords,
    query_catalog,
)

TIME_TRAVEL, HEIST, STINGER = 1, 2, 3
HEIST_MOVIES = MIN_INDEXABLE_MOVIES - 1  # one short of the threshold


def _movie(id, pop):
    return Movie(
        id=id,
        tmdb_type="movie",
        tmdb_id=1000 + id,
        title=f"Movie {id}",
        poster_path="/p.jpg",
        overview="text",
        tmdb_popularity=pop,
        year=2020,
        countries=["US"],
    )


@pytest.fixture
def app(monkeypatch):
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as s:
        s.add_all(_movie(i, 200.0 - i) for i in range(1, 41))
        s.add_all(
            [
                Keyword(id=TIME_TRAVEL, name="time travel"),
                Keyword(id=HEIST, name="heist"),
                Keyword(id=STINGER, name="aftercreditsstinger"),
            ]
        )
        s.flush()
        # time travel: 20 movies (exactly the threshold); heist: 19; the service word: all 40
        s.add_all(MovieKeyword(movie_id=i, keyword_id=TIME_TRAVEL) for i in range(1, 21))
        s.add_all(MovieKeyword(movie_id=i, keyword_id=HEIST) for i in range(21, 21 + HEIST_MOVIES))
        s.add_all(MovieKeyword(movie_id=i, keyword_id=STINGER) for i in range(1, 41))
        s.commit()
    return app


def _client(app):
    return TestClient(app)


def test_threshold_19_is_not_indexable_and_20_is(app):
    with app.state.session_factory() as s:
        snap = build_snapshot(s, 1000)
        heist = keyword_info(s, snap, HEIST)
        travel = keyword_info(s, snap, TIME_TRAVEL)
    assert (heist.count, heist.indexable) == (19, False)
    assert (travel.count, travel.indexable) == (20, True)
    assert [k for k, _, _ in indexable_keywords(snap)] == [TIME_TRAVEL]


def test_excluded_words_have_no_page_and_no_link(app):
    assert "aftercreditsstinger" in EXCLUDED_KEYWORDS
    assert "duringcreditsstinger" in EXCLUDED_KEYWORDS
    with app.state.session_factory() as s:
        snap = build_snapshot(s, 1000)
        assert keyword_info(s, snap, STINGER) is None
        assert STINGER not in snap.keyword_names
        assert all(k != STINGER for k, _ in movie_keywords(snap, 1))
    assert _client(app).get(f"/api/public/catalog?keyword={STINGER}&lang=en").status_code == 404
    assert STINGER not in {i["id"] for i in _client(app).get("/api/public/sitemap/keywords").json()}


def test_filter_selects_only_movies_with_the_keyword(app):
    with app.state.session_factory() as s:
        page = query_catalog(s, CatalogFilter(keyword_id=TIME_TRAVEL), pool="en", page_size=60)
    assert sorted(r.movie.id for r in page.rows) == list(range(1, 21))


def test_api_keyword_page(app):
    body = _client(app).get(f"/api/public/catalog?keyword={TIME_TRAVEL}&lang=en").json()
    assert body["total"] == 20
    assert body["keyword"] == {
        "id": TIME_TRAVEL,
        "name": "time travel",
        "count": 20,
        "indexable": True,
    }
    thin = _client(app).get(f"/api/public/catalog?keyword={HEIST}&lang=en").json()
    assert thin["keyword"]["indexable"] is False and thin["total"] == 19


def test_api_unknown_keyword_and_russian_are_404(app):
    c = _client(app)
    assert c.get("/api/public/catalog?keyword=999&lang=en").status_code == 404
    assert c.get(f"/api/public/catalog?keyword={TIME_TRAVEL}&lang=ru").status_code == 404
    assert c.get("/api/public/catalog?lang=en").json()["keyword"] is None


def test_sitemap_lists_only_indexable_keywords(app):
    got = _client(app).get("/api/public/sitemap/keywords").json()
    assert got == [{"id": TIME_TRAVEL, "name": "time travel"}]


def test_movie_links_only_indexable_keywords_in_english(app):
    c = _client(app)
    en = c.get("/api/public/movies/1?lang=en").json()
    assert en["keywords"] == [{"id": TIME_TRAVEL, "name": "time travel"}]
    # movie 25 has only the 19-movie keyword and the excluded one: nothing to link
    assert c.get("/api/public/movies/25?lang=en").json()["keywords"] == []
    assert c.get("/api/public/movies/1?lang=ru").json()["keywords"] == []


def test_movie_keywords_capped_at_eight(monkeypatch):
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as s:
        s.add_all(_movie(i, 100.0 - i) for i in range(1, 25))
        s.add_all(Keyword(id=100 + k, name=f"word {k}") for k in range(10))
        s.flush()
        s.add_all(
            MovieKeyword(movie_id=i, keyword_id=100 + k) for i in range(1, 25) for k in range(10)
        )
        s.commit()
        snap = build_snapshot(s, 1000)
    assert len(movie_keywords(snap, 1)) == MAX_PAGE_KEYWORDS
