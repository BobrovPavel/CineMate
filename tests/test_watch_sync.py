"""``sync_watch_providers``: storing, replacing, the 7-day rule, resuming, empty answers."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import Movie, MovieWatch, WatchProvider
from cinemate.db.session import create_all, make_engine
from cinemate.db.watch import apply_watch, count_due, sync_watch_providers
from cinemate.services.public_movies import PublicLimit
from cinemate.tmdb import TmdbClient, TmdbDetails, TmdbError, TmdbWatch, TmdbWatchProvider

PUBLIC = PublicLimit(100, 100)
NOW = datetime.now(UTC)


def _watch(**countries):
    ids = {i for kinds in countries.values() for ids in kinds.values() for i in ids}
    return TmdbWatch(
        countries=countries,
        providers=[TmdbWatchProvider(i, f"S{i}", f"/{i}.png", i) for i in sorted(ids)],
    )


class FakeClient(TmdbClient):
    def __init__(self, answers=None, fail_on=None):
        self.answers = answers or {}
        self.fail_on = fail_on
        self.requested = []

    def fetch_details(self, tmdb_type, tmdb_id, extended=False, watch=False, **kwargs):
        assert watch, "the where-to-watch job must ask for watch/providers"
        self.requested.append(tmdb_id)
        if tmdb_id == self.fail_on:
            raise TmdbError("boom")
        if self.answers.get(tmdb_id) == "404":
            return None
        return TmdbDetails(
            tmdb_type=tmdb_type,
            tmdb_id=tmdb_id,
            title=f"T{tmdb_id}",
            original_title=None,
            year=None,
            poster_path=None,
            runtime=None,
            watch=self.answers.get(tmdb_id, TmdbWatch()),
        )


def _session(count=3):
    engine = make_engine("sqlite:///:memory:")
    create_all(engine)
    session = Session(engine)
    session.add_all(
        Movie(
            id=i,
            tmdb_type="movie",
            tmdb_id=100 + i,
            title=f"M{i}",
            poster_path="/p.jpg",
            overview="text",
            tmdb_popularity=float(count - i),  # id 1 is the most popular
        )
        for i in range(1, count + 1)
    )
    session.commit()
    return session


def _row(session, movie_id):
    return session.get(MovieWatch, movie_id)


def test_stores_countries_and_directory():
    session = _session(2)
    client = FakeClient({101: _watch(US={"subscription": [8], "buy": [2, 3]})})
    stats = sync_watch_providers(session, client, PUBLIC)
    assert (stats.updated, stats.with_data, stats.not_found, stats.failed) == (2, 1, 0, 0)
    assert _row(session, 1).providers == {"US": {"subscription": [8], "buy": [2, 3]}}
    assert _row(session, 2).providers == {}
    assert {p.id for p in session.scalars(select(WatchProvider))} == {8, 2, 3}


def test_services_gone_from_tmdb_disappear():
    session = _session(1)
    sync_watch_providers(
        session, FakeClient({101: _watch(US={"subscription": [8, 9]}, DE={"rent": [2]})}), PUBLIC
    )
    _row(session, 1).checked_at = NOW - timedelta(days=8)
    session.commit()
    sync_watch_providers(session, FakeClient({101: _watch(US={"subscription": [9]})}), PUBLIC)
    assert _row(session, 1).providers == {"US": {"subscription": [9]}}
    # and when TMDB has nothing any more, the row says so instead of keeping the old data
    _row(session, 1).checked_at = NOW - timedelta(days=8)
    session.commit()
    sync_watch_providers(session, FakeClient({}), PUBLIC)
    assert _row(session, 1).providers == {}


def test_recently_checked_movies_are_not_requested():
    session = _session(3)
    session.add_all(
        [
            MovieWatch(movie_id=1, providers={}, checked_at=NOW - timedelta(days=6)),
            MovieWatch(movie_id=2, providers={}, checked_at=NOW - timedelta(days=8)),
        ]
    )
    session.commit()
    client = FakeClient()
    stats = sync_watch_providers(session, client, PUBLIC)
    assert sorted(client.requested) == [102, 103]
    assert stats.updated == 2
    again = FakeClient()
    sync_watch_providers(session, again, PUBLIC)
    assert again.requested == []


def test_run_resumes_where_it_stopped_most_popular_first():
    session = _session(4)
    client = FakeClient(fail_on=103)
    with pytest.raises(TmdbError):
        sync_watch_providers(session, client, PUBLIC, workers=1)
    # 101, 102 were written and committed before the error
    assert client.requested == [101, 102, 103]
    assert {r.movie_id for r in session.scalars(select(MovieWatch))} == {1, 2}
    resumed = FakeClient()
    sync_watch_providers(session, resumed, PUBLIC, workers=1)
    assert resumed.requested == [103, 104]


def test_limit_and_batches(monkeypatch):
    monkeypatch.setattr("cinemate.db.watch.BATCH_SIZE", 2)
    session = _session(5)
    client = FakeClient()
    stats = sync_watch_providers(session, client, PUBLIC, limit=3, workers=1)
    assert client.requested == [101, 102, 103]
    assert stats.updated == 3
    rest = FakeClient()
    sync_watch_providers(session, rest, PUBLIC, workers=1)
    assert rest.requested == [104, 105]


def test_movie_without_data_is_not_requested_again_tomorrow():
    session = _session(2)
    first = FakeClient({101: "404"})
    stats = sync_watch_providers(session, first, PUBLIC)
    assert stats.not_found == 1 and stats.with_data == 0
    assert _row(session, 1).providers == {}
    assert _row(session, 1).checked_at is not None
    for _ in range(2):  # the next nights
        again = FakeClient()
        sync_watch_providers(session, again, PUBLIC)
        assert again.requested == []
    assert count_due(session, PUBLIC, 7) == 0


def test_only_the_public_set_is_requested():
    session = _session(3)
    session.get(Movie, 2).poster_path = None  # not eligible for the public set
    client = FakeClient()
    sync_watch_providers(session, client, PUBLIC)
    assert sorted(client.requested) == [101, 103]
    assert sync_watch_providers(session, FakeClient(), PublicLimit(0, 0)).updated == 0


def test_apply_watch_updates_the_directory():
    session = _session(1)
    apply_watch(session, 1, _watch(US={"subscription": [8]}))
    renamed = TmdbWatch(
        {"US": {"subscription": [8]}}, [TmdbWatchProvider(8, "Netflix", "/n.png", 1)]
    )
    assert apply_watch(session, 1, renamed) is True
    provider = session.get(WatchProvider, 8)
    assert (provider.name, provider.logo_path, provider.display_priority) == (
        "Netflix",
        "/n.png",
        1,
    )
    assert apply_watch(session, 1, None) is False
    assert _row(session, 1).providers == {}


def test_bad_stale_days():
    with pytest.raises(ValueError):
        sync_watch_providers(_session(1), FakeClient(), PUBLIC, stale_days=0)


def test_cli_needs_api_key(monkeypatch, capsys):
    from cinemate.cli import main

    monkeypatch.delenv("TMDB_API_KEY", raising=False)
    assert main(["sync-watch-providers"]) == 2
    assert "TMDB_API_KEY" in capsys.readouterr().err
