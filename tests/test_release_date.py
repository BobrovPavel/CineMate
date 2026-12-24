from datetime import UTC, date, datetime

import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from cinemate.api.app import create_app
from cinemate.db.catalog import movie_from_details
from cinemate.db.enrich import enrich_movies
from cinemate.db.migrations import alembic_config
from cinemate.db.models import Movie
from cinemate.db.session import create_all, make_engine
from cinemate.services.browse import CatalogFilter, query_catalog
from cinemate.tmdb import TmdbClient, TmdbDetails

TODAY = date(2026, 12, 24)


def _movie(id, pop, **kw):
    base = {
        "id": id,
        "tmdb_type": "movie",
        "tmdb_id": 1000 + id,
        "title": f"Movie {id}",
        "poster_path": "/p.jpg",
        "overview": "text",
        "tmdb_popularity": pop,
        "year": 2023,
    }
    return Movie(**{**base, **kw})


def _order(app, movies, today=TODAY):
    with app.state.session_factory() as s:
        s.add_all(movies)
        s.commit()
        page = query_catalog(
            s, CatalogFilter(), pool="world", sort="new", page_size=60, today=today
        )
    return [r.movie.id for r in page.rows]


@pytest.fixture
def app(monkeypatch):
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    return create_app("sqlite:///:memory:", warm_matrices=False)


def test_one_year_goes_from_late_to_early_date(app):
    movies = [
        _movie(1, 90.0, release_date=date(2023, 3, 1)),
        _movie(2, 80.0, release_date=date(2023, 11, 5)),
        _movie(3, 70.0, release_date=date(2023, 7, 20)),
    ]
    assert _order(app, movies) == [2, 3, 1]


def test_future_last_and_today_first(app):
    movies = [
        _movie(1, 99.0, year=2029, release_date=date(2029, 5, 1)),  # not released
        _movie(2, 90.0, release_date=date(2026, 12, 20)),
        _movie(3, 80.0, year=2026, release_date=TODAY),  # today: released, the newest
        _movie(4, 70.0, year=2028),  # only a future year
        _movie(5, 60.0, release_date=date(2026, 12, 25)),  # tomorrow
        _movie(6, 50.0, year=None),
    ]
    assert _order(app, movies) == [3, 2, 6, 5, 4, 1]


def test_year_only_follows_dated_movies_of_its_year(app):
    movies = [
        _movie(1, 99.0, year=2022),
        _movie(2, 90.0, year=2023),  # no date
        _movie(3, 80.0, release_date=date(2023, 1, 2)),
        _movie(4, 70.0, year=2026),  # this year, date unknown: not "future"
    ]
    assert _order(app, movies) == [4, 3, 2, 1]


def _session(movies):
    engine = make_engine("sqlite:///:memory:")
    create_all(engine)
    session = Session(engine)
    session.add_all(movies)
    session.commit()
    return session


def _details(tmdb_id, release_date=None):
    return TmdbDetails(
        tmdb_type="movie",
        tmdb_id=tmdb_id,
        title="T",
        original_title=None,
        year=release_date.year if release_date else None,
        poster_path=None,
        runtime=None,
        release_date=release_date,
        extended=True,
    )


class Client(TmdbClient):
    def __init__(self, dates):
        self.dates = dates
        self.requested = []

    def fetch_details(self, tmdb_type, tmdb_id, extended=False, **kwargs):
        self.requested.append(tmdb_id)
        if tmdb_id not in self.dates:
            return None
        return _details(tmdb_id, self.dates[tmdb_id])


def _public(i, pop):
    return _movie(i, pop, tmdb_id=i, release_date=None)


def test_extended_fills_date_and_does_not_ask_again_without_one():
    session = _session([_public(1, 5.0), _public(2, 50.0)])
    # 1 has a date, 2 has none in TMDB
    client = Client({1: date(2024, 2, 3), 2: None})
    enrich_movies(session, client, extended=True, public_limit=5, workers=1)
    assert client.requested[0] == 2  # the most popular first
    by_id = {m.id: m for m in session.scalars(select(Movie))}
    assert by_id[1].release_date == date(2024, 2, 3) and by_id[1].year == 2024
    assert by_id[2].release_date is None and by_id[2].release_date_checked_at is not None
    again = Client({1: date(2024, 2, 3), 2: None})
    enrich_movies(session, again, extended=True, public_limit=5, workers=1)
    assert again.requested == []


def test_extended_asks_for_date_of_already_detailed_movie():
    session = _session([_movie(1, 5.0, tmdb_id=1, details_fetched_at=datetime.now(UTC))])
    client = Client({1: date(2020, 1, 1)})
    enrich_movies(session, client, extended=True, public_limit=5, workers=1)
    assert client.requested == [1]
    assert session.scalar(select(Movie.release_date)) == date(2020, 1, 1)


def test_empty_date_does_not_erase_stored_one():
    session = _session(
        [_movie(1, 5.0, tmdb_id=1, tmdb_fetched_at=None, release_date=date(2020, 1, 1))]
    )
    enrich_movies(session, Client({1: None}), workers=1)
    assert session.scalar(select(Movie.release_date)) == date(2020, 1, 1)


def test_new_movie_gets_date():
    session = _session([])
    movie = movie_from_details(session, _details(7, date(2025, 4, 1)))
    assert movie.release_date == date(2025, 4, 1) and movie.release_date_checked_at is not None


def test_migration_keeps_year(tmp_path):
    from alembic import command

    engine = make_engine(f"sqlite:///{tmp_path / 'm.db'}")
    config = alembic_config(engine)
    command.upgrade(config, "0029")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO movies (title, genres, year) VALUES ('A', '[]', 1999)"))
    command.upgrade(config, "0030")
    with engine.connect() as conn:
        row = conn.execute(text("SELECT year, release_date FROM movies")).one()
        assert tuple(row) == (1999, None)
    command.downgrade(config, "0029")
