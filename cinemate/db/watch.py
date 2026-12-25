"""Where to watch: streaming services per movie and country from TMDB (the data is JustWatch's).

TMDB gives it with the other details (``append_to_response=watch/providers``), so one request per
movie. The data ages fast, so the nightly ``sync-watch-providers`` refreshes the public set: a
movie checked less than ``DEFAULT_STALE_DAYS`` ago is left alone, the most popular go first, and a
run that stopped goes on with the rest the next time. TMDB's terms: the source (JustWatch) is
shown next to the data, and nothing is kept longer than 6 months (it is renewed weekly).
"""

import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from cinemate.db.enrich import SAVEPOINT_ERRORS, FailureReporter
from cinemate.db.models import Movie, MovieWatch, WatchProvider
from cinemate.db.text import fit
from cinemate.services.public_movies import PublicLimit, as_limit, public_ids
from cinemate.tmdb import DEFAULT_WORKERS, TmdbClient, TmdbWatch, fetch_many

DEFAULT_STALE_DAYS = 7
BATCH_SIZE = 1000
PROGRESS_EVERY = 1000


@dataclass(frozen=True)
class WatchStats:
    updated: int  # movies whose answer was stored (an empty one included)
    with_data: int  # of them, with at least one service
    not_found: int  # TMDB does not know the movie: stored as "nothing", asked again in a week
    failed: int = 0


def apply_watch(session: Session, movie_id: int, watch: TmdbWatch | None) -> bool:
    """Replace the movie's data with ``watch`` (``None`` or empty = "checked, nothing found").

    The whole JSON is replaced, so a service TMDB dropped disappears here too; the directory of
    services is updated from the answer. Returns whether there is any service. The caller commits.
    """
    countries = watch.countries if watch is not None else {}
    for provider in watch.providers if watch is not None else ():
        row = session.get(WatchProvider, provider.id)
        if row is None:
            session.add(
                WatchProvider(
                    id=provider.id,
                    name=fit(WatchProvider.name, provider.name),
                    logo_path=fit(WatchProvider.logo_path, provider.logo_path),
                    display_priority=provider.display_priority,
                )
            )
        else:
            row.name = fit(WatchProvider.name, provider.name)
            row.logo_path = fit(WatchProvider.logo_path, provider.logo_path) or row.logo_path
            row.display_priority = provider.display_priority
    session.flush()
    row = session.get(MovieWatch, movie_id)
    now = datetime.now(UTC)
    if row is None:
        session.add(MovieWatch(movie_id=movie_id, providers=countries, checked_at=now))
    else:
        row.providers = countries
        row.checked_at = now
    session.flush()
    return bool(countries)


def _due(public: "int | PublicLimit", cutoff: datetime):
    """Movies of the public set never checked or checked before ``cutoff``, as a select of
    ``(id, tmdb_type, tmdb_id, sort key)``; the most popular first (the key, then ``id``)."""
    key = -func.coalesce(Movie.tmdb_popularity, 0.0)
    query = (
        select(Movie.id, Movie.tmdb_type, Movie.tmdb_id, key.label("k"))
        .outerjoin(MovieWatch, MovieWatch.movie_id == Movie.id)
        .where(
            Movie.id.in_(public_ids(public)),
            Movie.tmdb_id.is_not(None),
            Movie.tmdb_type.is_not(None),
            or_(MovieWatch.movie_id.is_(None), MovieWatch.checked_at < cutoff),
        )
    )
    return query, key


def count_due(session: Session, public: "int | PublicLimit", stale_days: int) -> int:
    """How many movies of the public set a run would request now."""
    if not as_limit(public):
        return 0
    cutoff = datetime.now(UTC) - timedelta(days=stale_days)
    query, _ = _due(public, cutoff)
    return session.scalar(select(func.count()).select_from(query.subquery())) or 0


def sync_watch_providers(
    session: Session,
    client: TmdbClient,
    public: "int | PublicLimit",
    limit: int | None = None,
    stale_days: int = DEFAULT_STALE_DAYS,
    workers: int = DEFAULT_WORKERS,
    report: Callable[[str], None] | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> WatchStats:
    """Refresh where-to-watch data of the public set (``public`` is its size, see
    ``cinemate.services.public_movies``).

    A movie is requested when it has no data or the data is older than ``stale_days``; the most
    popular first. Every answer is stored with the date, an empty one and a 404 too, so a movie
    TMDB has nothing for is asked again only after ``stale_days``, not every night. Work goes in
    batches of ``BATCH_SIZE``, each committed: a ``TmdbError`` (or Ctrl+C) stops the run, what is
    written stays, and the next run goes on with the movies not yet checked. A database error on
    one movie rolls back its savepoint and counts as ``failed``. ``limit`` caps the requests.
    """
    if stale_days < 1:
        raise ValueError("stale_days must be at least 1")
    if not as_limit(public):
        return WatchStats(0, 0, 0)
    cutoff = datetime.now(UTC) - timedelta(days=stale_days)
    query, key = _due(public, cutoff)
    total = count_due(session, public, stale_days)
    if limit is not None:
        total = min(total, limit)
    if report is not None:
        report(f"movies to check: {total}")
    updated = with_data = not_found = 0
    failures = FailureReporter(report)
    started = clock()
    last: tuple | None = None
    done = 0
    next_report = PROGRESS_EVERY
    while done < total:
        page = query
        if last is not None:
            page = page.where(or_(key > last[0], and_(key == last[0], Movie.id > last[1])))
        size = min(BATCH_SIZE, total - done)
        rows = [tuple(r) for r in session.execute(page.order_by(key, Movie.id).limit(size))]
        if not rows:
            break
        last = (rows[-1][3], rows[-1][0])
        ids = {(row[1], row[2]): row[0] for row in rows}
        try:
            for pair, details in fetch_many(client, list(ids), workers=workers, watch=True):
                movie_id = ids[pair]
                try:
                    with session.begin_nested():
                        has = apply_watch(
                            session, movie_id, details.watch if details is not None else None
                        )
                except SAVEPOINT_ERRORS as exc:
                    failures(movie_id, pair, exc)
                    continue
                updated += 1
                with_data += has
                not_found += details is None
        finally:
            session.commit()
        done += len(rows)
        if report is not None and done >= next_report:
            next_report = done - done % PROGRESS_EVERY + PROGRESS_EVERY
            elapsed = max(clock() - started, 1e-9)
            report(f"checked {done}/{total}, {done / elapsed:.1f}/s")
    return WatchStats(updated, with_data, not_found, failures.count)
