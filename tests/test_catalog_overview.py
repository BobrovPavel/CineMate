"""Shelves and genre tiles of the collections page: ``catalog_overview`` and its endpoint."""

import sys
import time
import timeit
from datetime import date

import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import ExternalRating, Movie, MovieGenre, Rating, User
from cinemate.services.browse import CatalogSnapshot, _Entry
from cinemate.services.catalog_overview import (
    MIN_SHELF_ITEMS,
    SHELF_SIZE,
    TILE_POSTERS,
    catalog_overview,
    pick,
)

COMEDY, DRAMA, MYSTERY = 35, 18, 9648
TODAY = date(2026, 6, 1)


def _movie(id, **kw):
    base = {
        "id": id,
        "tmdb_type": "movie",
        "tmdb_id": 1000 + id,
        "title": f"Movie {id}",
        "poster_path": f"/p{id}.jpg",
        "overview": "text",
        "tmdb_popularity": 1000.0 - id,
        "year": 2020,
        "release_date": date(2020, 1, 1),
        "countries": ["US"],
    }
    return Movie(**{**base, **kw})


@pytest.fixture
def app(monkeypatch):
    """Films 1-30: comedies (1-25 also dramas), films 1-3 not released yet (2027), 31-40 series
    (mystery). IMDb rating falls with the id, so low ids are the best known."""
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as s:
        s.add_all(
            _movie(i, year=2027, release_date=date(2027, 3, 1))
            if i <= 3
            else _movie(i, release_date=date(2020, 1, 1 + i % 28))
            for i in range(1, 31)
        )
        s.add_all(_movie(i, tmdb_type="tv", year=2023) for i in range(31, 51))
        s.flush()
        s.add_all(MovieGenre(movie_id=i, genre_id=COMEDY) for i in range(1, 31))
        s.add_all(MovieGenre(movie_id=i, genre_id=DRAMA) for i in range(1, 26))
        s.add_all(MovieGenre(movie_id=i, genre_id=MYSTERY) for i in range(31, 51))
        s.add_all(
            ExternalRating(movie_id=i, source="imdb", value=9.0 - i / 10, votes=50_000)
            for i in range(1, 51)
        )
        s.commit()
    return app


def _overview(app, type="movie", pool="world", **kw):
    with app.state.session_factory() as s:
        return catalog_overview(s, pool=pool, type=type, today=TODAY, **kw)


def _shelf(overview, key):
    return next((sh for sh in overview.shelves if sh.key == key), None)


def test_shelves_hold_only_released_movies(app):
    overview = _overview(app)
    assert [sh.key for sh in overview.shelves] == ["new", "imdb", "popular"]  # no ratings: no liked
    for shelf in overview.shelves:
        ids = [r.movie.id for r in shelf.rows]
        assert len(ids) == SHELF_SIZE
        assert not {1, 2, 3} & set(ids)  # these come out in 2027
        assert all(i <= 30 for i in ids)  # films only


def test_shelf_orders(app):
    overview = _overview(app)
    popular = [r.movie.id for r in _shelf(overview, "popular").rows]
    assert popular == list(range(4, 16))
    best = [r.movie.id for r in _shelf(overview, "imdb").rows]
    assert best == list(range(4, 16))  # the rating falls with the id
    dates = [r.movie.release_date for r in _shelf(overview, "new").rows]
    assert dates == sorted(dates, reverse=True)


def test_liked_shelf_needs_ratings_of_the_pool(app):
    with app.state.session_factory() as s:
        users = [User(is_synthetic=True, pool="world") for _ in range(10)]
        s.add_all(users)
        s.flush()
        for movie_id in range(10, 20):
            s.add_all(
                Rating(user_id=u.id, movie_id=movie_id, value=1 if k < 9 else -1)
                for k, u in enumerate(users)
            )
        s.commit()
    liked = _shelf(_overview(app), "liked")
    assert liked is not None and len(liked.rows) == 10
    assert {r.like_percent for r in liked.rows} == {90.0}
    assert _shelf(_overview(app, pool="ru"), "liked") is None  # other pool: no ratings


def test_shelf_with_too_few_movies_is_left_out(app):
    with app.state.session_factory() as s:
        s.query(Movie).filter(Movie.id.between(31, 50 - MIN_SHELF_ITEMS + 1)).delete()
        s.commit()
    assert _overview(app, type="tv").shelves == []


def test_series_are_apart_from_films(app):
    overview = _overview(app, type="tv")
    ids = {r.movie.id for sh in overview.shelves for r in sh.rows}
    assert ids and all(31 <= i <= 50 for i in ids)
    assert [g.genre.id for g in overview.genres] == [MYSTERY]


def test_genre_tiles(app):
    overview = _overview(app)
    by_genre = {g.genre.id: g for g in overview.genres}
    assert [g.genre.id for g in overview.genres] == [COMEDY, DRAMA]  # the biggest first
    assert by_genre[COMEDY].count == 30 and by_genre[DRAMA].count == 25
    posters = [i for g in overview.genres for i, _ in g.posters]
    assert all(len(g.posters) == TILE_POSTERS for g in overview.genres)
    assert len(posters) == len(set(posters))  # one movie, one tile
    # the smaller genre chooses first: the two best-known movies of drama, the next ones comedy
    assert [i for i, _ in by_genre[DRAMA].posters] == [1, 2]
    assert [i for i, _ in by_genre[COMEDY].posters] == [3, 4]
    assert by_genre[COMEDY].posters[0][1] == "/p3.jpg"


def test_small_genres_get_no_tile(app):
    with app.state.session_factory() as s:
        s.add(MovieGenre(movie_id=40, genre_id=COMEDY))
        s.query(MovieGenre).filter(MovieGenre.genre_id == DRAMA, MovieGenre.movie_id > 10).delete()
        s.commit()
    assert [g.genre.id for g in _overview(app).genres] == [COMEDY]


def test_empty_public_set(app):
    assert _overview(app, limit=0).shelves == []


def test_api_overview(app):
    client = TestClient(app)
    body = client.get("/api/public/catalog/overview?lang=en&type=movie").json()
    assert body["type"] == "movie" and body["lang"] == "en"
    assert [s["key"] for s in body["shelves"]] == ["new", "imdb", "popular"]
    first = body["shelves"][2]["items"][0]
    assert first["id"] == 4 and first["year"] == 2020
    assert first["ratings"][0]["source"] == "imdb"
    assert [g["id"] for g in body["genres"]] == [COMEDY, DRAMA]
    assert body["genres"][0]["posters"][0] == {"id": 3, "poster_path": "/p3.jpg"}
    series = client.get("/api/public/catalog/overview?lang=ru&type=tv").json()
    assert series["type"] == "tv" and [g["id"] for g in series["genres"]] == [MYSTERY]
    assert client.get("/api/public/catalog/overview?type=x").status_code == 422
    assert client.get("/api/public/catalog/overview").json()["type"] == "movie"


def test_api_overview_is_cached_per_language_and_section(app):
    client = TestClient(app)
    first = client.get("/api/public/catalog/overview?lang=en&type=movie").json()
    with app.state.session_factory() as s:
        s.query(Movie).delete()
        s.commit()
    assert client.get("/api/public/catalog/overview?lang=en&type=movie").json() == first
    assert client.get("/api/public/catalog/overview?lang=ru&type=movie").json()["lang"] == "ru"


def _synthetic(n: int, today: date) -> CatalogSnapshot:
    """A public set of ``n`` movies: ranks by popularity, three genres each, most with an IMDb
    rating, a tenth not released yet, a third of them series."""
    entries = tuple(
        _Entry(
            id=i,
            year=2000 + i % 26,
            countries=frozenset({"US"}),
            genres=frozenset({i % 19, (i * 7) % 19, (i * 3) % 19}),
            type="tv" if i % 3 == 0 else "movie",
            imdb=(5 + (i % 40) / 10) if i % 5 else None,
            imdb_votes=1000 + (i * 37) % 90_000,
            release_date=date(2000 + i % 26, 1 + i % 12, 1 + i % 28),
        )
        for i in range(n)
    )
    likes = {"world": {i: (7 + i % 3, 10 + i % 3) for i in range(0, n, 20)}}
    return CatalogSnapshot(entries, likes, 0.0)


def _picking_cost(n: int) -> float:
    """The CPU time of one pick from ``n`` movies, the least of five. ``timeit`` keeps the garbage
    collector off, and coverage tracing is off too: it makes the code several times slower and
    hides its real cost. The clock counts this thread only: waiting for others is not our code."""
    snap = _synthetic(n, TODAY)
    assert snap.wilson  # computed once per snapshot, not per request
    tracer = sys.gettrace()
    sys.settrace(None)
    try:
        return min(
            timeit.repeat(
                lambda: pick(snap, pool="world", type="movie", today=TODAY),
                timer=time.thread_time,
                number=1,
                repeat=5,
            )
        )
    finally:
        sys.settrace(tracer)


def test_picking_time_grows_in_step_with_the_public_set():
    """The page stays fast on the whole public set. No limit in seconds on purpose: it would
    measure the CI machine. Two sizes on one machine are comparable: ten times more movies cost
    about ten times more, while a step that compares movies with each other would cost a hundred
    times more."""
    small, large = _picking_cost(6_000), _picking_cost(60_000)
    assert large < small * 30, f"10 times more movies took {large / small:.0f} times longer"


def test_picking_from_the_whole_public_set():
    picked = pick(_synthetic(60_000, TODAY), pool="world", type="movie", today=TODAY)
    assert all(len(ids) == 16 for ids in picked.shelves.values())
    assert len(picked.genre_counts) == 19
