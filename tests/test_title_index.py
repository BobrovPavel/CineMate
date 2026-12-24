"""Search over the whole base: filters, text, sorts and the agreement with the catalogue."""

from datetime import date

import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import ExternalRating, Movie, MovieGenre, Rating, SeenMark, User
from cinemate.services.browse import CatalogFilter, query_catalog
from cinemate.services.title_index import (
    TitleIndexCache,
    build_index,
    search_titles,
    title_facets,
)

DRAMA, COMEDY = 18, 35
TODAY = date(2025, 6, 1)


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
    """1-4 films (1 drama US 2023, 2 comedy FR 2015, 3 drama+comedy US/FR 2015, 4 no poster),
    5 a series (drama KR 2021), 6 "Lonely hit" outside the open set (the public limit is 3)."""
    monkeypatch.setenv("PUBLIC_MOVIES_LIMIT", "3")
    monkeypatch.setenv("PUBLIC_SERIES_LIMIT", "0")
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as s:
        s.add_all(
            [
                _movie(1, title="Alpha", release_date=date(2023, 5, 1)),
                _movie(2, title="Alpha Two", year=2015, countries=["FR"]),
                _movie(3, year=2015, countries=["US", "FR"], release_date=date(2015, 3, 1)),
                _movie(4, title="Alpha No Poster", poster_path=None),
                _movie(5, tmdb_type="tv", year=2021, countries=["KR"], title="Alpha Show"),
                _movie(6, title="Lonely hit", tmdb_popularity=1.0, year=2001, countries=["JP"]),
                _movie(7, tmdb_id=None, tmdb_type=None, title="Alpha Unmatched"),
            ]
        )
        s.flush()
        s.add_all(
            [
                MovieGenre(movie_id=1, genre_id=DRAMA),
                MovieGenre(movie_id=2, genre_id=COMEDY),
                MovieGenre(movie_id=3, genre_id=DRAMA),
                MovieGenre(movie_id=3, genre_id=COMEDY),
                MovieGenre(movie_id=5, genre_id=DRAMA),
                MovieGenre(movie_id=6, genre_id=DRAMA),
                ExternalRating(movie_id=2, source="imdb", value=9.0, votes=5000),
                ExternalRating(movie_id=1, source="imdb", value=7.0, votes=5000),
            ]
        )
        users = [User(is_synthetic=True, pool="world") for _ in range(10)]
        s.add_all(users)
        s.flush()
        s.add_all(Rating(user_id=u.id, movie_id=3, value=1) for u in users)
        s.commit()
    return app


def _find(app, **kw):
    text = kw.pop("text", "")
    sort = kw.pop("sort", "popular")
    page = kw.pop("page", 1)
    with app.state.session_factory() as s:
        index = build_index(s)
        return search_titles(
            s, index, CatalogFilter(**kw), text=text, pool="world", sort=sort, page=page,
            today=TODAY,
        )  # fmt: skip


def test_index_holds_every_movie_with_a_tmdb_pair(app):
    with app.state.session_factory() as s:
        index = build_index(s)
    assert len(index) == 6
    assert [int(i) for i in index.ids] == [1, 2, 3, 4, 5, 6]  # popularity order


@pytest.mark.parametrize(
    ("flt", "ids"),
    [
        ({"genre_id": DRAMA}, [1, 3, 5, 6]),
        ({"genre_id": COMEDY}, [2, 3]),
        ({"year": 2015}, [2, 3]),
        ({"decade": 2010}, [2, 3]),
        ({"decade": 2020}, [1, 5]),
        ({"country": "FR"}, [2, 3]),
        ({"type": "tv"}, [5]),
        ({"type": "movie"}, [1, 2, 3, 6]),  # movie 4 has no poster
        ({"genre_id": DRAMA, "country": "US", "decade": 2010}, [3]),
        ({"genre_id": DRAMA, "type": "tv", "year": 2021, "country": "KR"}, [5]),
        ({"genre_id": 9999}, []),
    ],
)
def test_filters_without_text(app, flt, ids):
    assert _find(app, **flt).movie_ids == ids


def test_without_text_the_whole_base_is_searched_not_the_open_set(app):
    assert 6 in _find(app, country="JP").movie_ids  # the public limit is 3


def test_text_search_keeps_its_order_and_filters_narrow_it(app):
    everything = _find(app, text="alpha")
    assert everything.sort == "relevance"
    assert 7 not in everything.movie_ids  # no TMDB pair
    assert 4 in everything.movie_ids  # text finds movies without a poster
    assert _find(app, text="alpha", genre_id=COMEDY).movie_ids == [2]
    assert _find(app, text="alpha", type="tv").movie_ids == [5]
    assert _find(app, text="lonely", country="JP").movie_ids == [6]
    assert _find(app, text="lonely", country="US").movie_ids == []


def test_text_exact_match_comes_first(app):
    assert _find(app, text="alpha").movie_ids[0] == 1  # exact title before the longer ones


def test_a_movie_outside_the_open_set_is_found(app):
    assert _find(app, text="lonely hit").movie_ids == [6]


def test_unknown_sort_and_bad_country_are_rejected(app):
    with pytest.raises(ValueError):
        _find(app, sort="random")
    with pytest.raises(ValueError):
        _find(app, country="usa")


def test_imdb_and_new_orders(app):
    assert _find(app, sort="imdb", type="movie").movie_ids[:2] == [2, 1]
    new = _find(app, sort="new", type="movie").movie_ids
    assert new[0] == 1 and new[1] == 3  # newest release date first


def test_liked_falls_back_to_popular_without_ratings(app):
    got = _find(app, country="KR", sort="liked")
    assert got.sort == "popular" and "liked" not in got.sorts
    ranked = _find(app, genre_id=DRAMA, sort="liked")
    assert ranked.sort == "liked" and ranked.movie_ids[0] == 3


@pytest.mark.parametrize("sort", ["popular", "new", "imdb", "liked"])
def test_agrees_with_the_catalogue(app, monkeypatch, sort):
    """On the open set the index lists the same movies in the same order as ``query_catalog``."""
    monkeypatch.setenv("PUBLIC_MOVIES_LIMIT", "100")
    monkeypatch.setenv("PUBLIC_SERIES_LIMIT", "100")
    flt = CatalogFilter(decade=2010)
    with app.state.session_factory() as s:
        want = query_catalog(s, flt, pool="world", sort=sort, today=TODAY)
        got = search_titles(
            s, build_index(s), flt, pool="world", sort=sort, today=TODAY
        )  # fmt: skip
    assert got.movie_ids == [r.movie.id for r in want.rows]
    assert got.total == want.total and got.sort == want.sort


def test_agrees_with_the_catalogue_without_filters(app, monkeypatch):
    monkeypatch.setenv("PUBLIC_MOVIES_LIMIT", "100")
    monkeypatch.setenv("PUBLIC_SERIES_LIMIT", "100")
    with app.state.session_factory() as s:
        for sort in ("popular", "new", "imdb", "liked"):
            want = query_catalog(s, CatalogFilter(), pool="world", sort=sort, today=TODAY)
            got = search_titles(
                s, build_index(s), CatalogFilter(), pool="world", sort=sort, today=TODAY
            )
            wanted = [r.movie.id for r in want.rows if r.movie.poster_path]
            assert got.movie_ids == wanted


def test_paging(app):
    with app.state.session_factory() as s:
        index = build_index(s)
        pages = [
            search_titles(s, index, CatalogFilter(type="movie"), pool="world", page=p, page_size=3)
            for p in (1, 2)
        ]
    assert [p.movie_ids for p in pages] == [[1, 2, 3], [6]]
    assert pages[0].total == 4


def test_cache_builds_once_and_rebuilds_in_background(app):
    now = [0.0]
    cache = TitleIndexCache(app.state.session_factory, ttl=10, clock=lambda: now[0])
    first = cache.get()
    assert cache.get() is first
    with app.state.session_factory() as s:
        s.add(_movie(8, title="New one"))
        s.commit()
    assert cache.get() is first  # not expired
    now[0] = 11.0
    assert cache.get() is first  # the expired one is served while it rebuilds
    cache.thread.join()
    assert len(cache.get()) == len(first) + 1


# ---- API ----


@pytest.fixture
def client(app):
    with TestClient(app) as c:
        c.post("/api/session")
        yield c


def test_api_requires_session(app):
    with TestClient(app) as anonymous:
        assert anonymous.get("/api/search/titles", params={"genre": DRAMA}).status_code == 401
        assert anonymous.get("/api/search/facets").status_code == 401


def test_api_empty_query_is_422(client):
    assert client.get("/api/search/titles").status_code == 422
    assert client.get("/api/search/titles", params={"q": "  "}).status_code == 422
    assert client.get("/api/search/titles", params={"sort": "new"}).status_code == 422
    assert client.get("/api/search/titles", params={"country": "usa"}).status_code == 422


def test_api_filter_page(client):
    body = client.get("/api/search/titles", params={"genre": DRAMA, "type": "movie"}).json()
    assert (body["total"], body["page"], body["pages"]) == (3, 1, 1)
    assert [i["movie_id"] for i in body["items"]] == [1, 3, 6]
    assert body["sort"] == "popular" and "liked" in body["sorts"]  # the default sort
    item = body["items"][0]
    assert {
        "tmdb_type",
        "tmdb_id",
        "title",
        "poster_path",
        "user_value",
        "wanted",
        "ratings",
    } <= set(item)


def test_api_text_with_filter_finds_a_movie_outside_the_open_set(client):
    body = client.get("/api/search/titles", params={"q": "lonely", "country": "jp"}).json()
    assert [i["movie_id"] for i in body["items"]] == [6]
    assert body["sort"] == "relevance"


def test_api_marks_rating_and_want(app, client):
    with app.state.session_factory() as s:
        user = s.query(User).filter(User.is_synthetic.is_(False)).one()
        s.add(Rating(user_id=user.id, movie_id=2, value=1))
        s.add(SeenMark(user_id=user.id, movie_id=2, type="want"))
        s.commit()
    items = client.get("/api/search/titles", params={"genre": COMEDY}).json()["items"]
    mine = next(i for i in items if i["movie_id"] == 2)
    assert mine["user_value"] == 1 and mine["wanted"] is True


def test_api_page_past_the_end_is_404_but_empty_first_page_is_ok(client):
    assert client.get("/api/search/titles", params={"genre": DRAMA, "page": 2}).status_code == 404
    empty = client.get("/api/search/titles", params={"genre": 9999})
    assert empty.status_code == 200 and empty.json()["items"] == []
    assert client.get("/api/search/titles", params={"q": "nothing", "page": 3}).status_code == 404


def test_api_old_search_still_works(client):
    r = client.get("/api/search", params={"q": "lonely"})
    assert r.status_code == 200 and [i["movie_id"] for i in r.json()] == [6]


def test_api_facets_cover_the_whole_base(client):
    body = client.get("/api/search/facets").json()
    assert dict(body["countries"])["JP"] == 1  # outside the open set
    assert dict(body["years"])[2001] == 1
    assert {g["id"]: g["count"] for g in body["genres"]}[DRAMA] == 4
    series = client.get("/api/search/facets", params={"type": "tv"}).json()
    assert dict(series["countries"]) == {"KR": 1}


def test_empty_base(monkeypatch):
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as s:
        index = build_index(s)
        got = search_titles(s, index, CatalogFilter(type="tv"), pool="world")
        assert len(index) == 0 and (got.total, got.movie_ids) == (0, [])
        assert search_titles(s, index, CatalogFilter(), text="x", pool="world").total == 0
        facets = title_facets(s, index)
        assert (facets.genres, facets.years, facets.countries) == ([], [], [])


def test_cache_invalidate_and_failed_rebuild(app, monkeypatch):
    now = [0.0]
    cache = TitleIndexCache(app.state.session_factory, ttl=10, clock=lambda: now[0])
    first = cache.get()
    cache.invalidate()
    assert cache.get() is not first
    kept = cache.get()
    monkeypatch.setattr(cache, "_build", lambda: (_ for _ in ()).throw(RuntimeError("boom")))
    now[0] = 11.0
    assert cache.get() is kept
    cache.thread.join()
    again = cache.get()  # the old index stays, backed off for one ttl
    assert len(again) == len(kept) and cache.thread.is_alive() is False


def test_new_order_matches_the_catalogue_for_odd_dates(app):
    with app.state.session_factory() as s:
        s.add_all(
            [
                _movie(21, year=None, title="No year", tmdb_popularity=90.0),
                _movie(22, year=2030, title="Future year", tmdb_popularity=80.0),
                _movie(23, release_date=date(2031, 1, 1), year=2031, tmdb_popularity=70.0),
                _movie(24, year=2023, title="Year only", tmdb_popularity=60.0),
            ]
        )
        s.commit()
    import os

    os.environ["PUBLIC_MOVIES_LIMIT"] = "100"
    try:
        with app.state.session_factory() as s:
            want = query_catalog(s, CatalogFilter(), pool="world", sort="new", today=TODAY)
            got = search_titles(
                s, build_index(s), CatalogFilter(type="movie"), pool="world", sort="new",
                page_size=60, today=TODAY,
            )  # fmt: skip
    finally:
        del os.environ["PUBLIC_MOVIES_LIMIT"]
    assert got.movie_ids == [r.movie.id for r in want.rows if r.movie.tmdb_type != "tv"]


def test_api_punctuation_only_text_is_422(client):
    assert client.get("/api/search/titles", params={"q": "!!!"}).status_code == 422


def test_api_facets_by_type_and_cached(client):
    films = client.get("/api/search/facets", params={"type": "movie"}).json()
    assert dict(films["countries"]) == {"US": 2, "FR": 2, "JP": 1}
    assert client.get("/api/search/facets", params={"type": "movie"}).json() == films
