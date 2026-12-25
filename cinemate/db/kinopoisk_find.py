"""Add popular Kinopoisk movies the catalog lacks (``cinemate kinopoisk-review find-missing``).

The catalog was loaded with a TMDB popularity threshold, so many movies known in Russia and
Kazakhstan are not in it. The open ``unmatched`` cases of ``kinopoisk_review`` are searched in
TMDB, the most voted first: by the original title, then (when Kinopoisk has no original or writes
it in Latin) by the Russian one.

A match is reliable when exactly one search result has the same type, the same title (rules of
``kinopoisk_sync``: ``normalize_title``; the Russian step needs a non-Latin original on the TMDB
side if Kinopoisk gives a Latin one), a year ±1 and, if the length is known, at least 40 minutes.
Such a movie is added as ``sync-catalog`` adds it (or, if the catalog has it already, only linked),
gets the ``kinopoisk`` link and the rating, and the case leaves the list. Anything else stays in
the list; the TMDB variants are kept in ``tmdb_candidates`` for the export (column ``tmdb_urls``).
A case is searched at most once in ``RECHECK_DAYS`` days (``tmdb_checked_at``).
"""

import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from cinemate.db.catalog import CatalogConflict, find_movie, link, movie_from_details
from cinemate.db.external_ratings import upsert_external_ratings
from cinemate.db.kinopoisk_review import aware
from cinemate.db.kinopoisk_sync import MIN_YEAR_SHIFT_RUNTIME
from cinemate.db.match import is_latin, normalize_title
from cinemate.db.models import KinopoiskReview, MovieExternalId
from cinemate.tmdb import TmdbClient, TmdbSearchItem

DEFAULT_MIN_VOTES = 1000
RECHECK_DAYS = 30
MAX_CANDIDATES = 5  # variants kept per case for the export


@dataclass
class FindStats:
    checked: int = 0
    found: int = 0  # one reliable variant
    added: int = 0  # ... of them added to the catalog
    linked: int = 0  # ... of them already in the catalog, only linked
    several: int = 0  # more than one variant: left to a human
    refused: int = 0  # one reliable variant that was not taken (short film, id taken, ...)
    not_found: int = 0  # no reliable variant


def _names(*texts: str | None) -> set[str]:
    return {n for t in texts if t and (n := normalize_title(t))}


def _variants(
    item: KinopoiskReview, hits: list[TmdbSearchItem], *, russian: bool
) -> list[TmdbSearchItem]:
    """The results with the card's title; ``russian``: compared with the localised title."""
    if russian:
        wanted = _names(item.title)
        found = [h for h in hits if _names(h.title) & wanted]
        if item.original_title:  # same script originals that differ are different movies
            found = [h for h in found if h.original_title and not is_latin(h.original_title)]
        return found
    wanted = _names(item.original_title or item.title)
    return [h for h in hits if _names(h.title, h.original_title) & wanted]


def _unique(hits: list[TmdbSearchItem]) -> list[TmdbSearchItem]:
    seen: dict[tuple[str, int], TmdbSearchItem] = {}
    for hit in hits:
        seen.setdefault((hit.tmdb_type, hit.tmdb_id), hit)
    return list(seen.values())


def _reliable(item: KinopoiskReview, hit: TmdbSearchItem) -> bool:
    return (
        hit.tmdb_type == item.media_type
        and item.year is not None
        and hit.year is not None
        and abs(hit.year - item.year) <= 1
    )


def search_variants(
    item: KinopoiskReview, client: TmdbClient
) -> tuple[list[TmdbSearchItem], list[TmdbSearchItem]]:
    """``(variants, reliable)``: TMDB results with the card's title (any type and year, to show
    a human) and those of them that fit the card. The Russian title is tried only if the
    original title gave no reliable variant."""
    title = (item.original_title or item.title or "").strip()
    variants: list[TmdbSearchItem] = []
    if title:
        variants = _unique(_variants(item, client.search(title, "en-US"), russian=False))
    reliable = [h for h in variants if _reliable(item, h)]
    if not reliable and item.title and (not item.original_title or is_latin(item.original_title)):
        found = _variants(item, client.search(item.title, "ru-RU"), russian=True)
        variants = _unique(variants + found)
        reliable = [h for h in variants if _reliable(item, h)]
    return variants, reliable


def _dump(variants: list[TmdbSearchItem]) -> str | None:
    rows = [[h.tmdb_type, h.tmdb_id, h.title, h.year] for h in variants[:MAX_CANDIDATES]]
    return json.dumps(rows, ensure_ascii=False) if rows else None


def _place(
    session: Session,
    client: TmdbClient,
    item: KinopoiskReview,
    hit: TmdbSearchItem,
    now: datetime,
) -> str:
    """Add or link the movie of ``hit`` to ``item``: ``added`` / ``linked`` / ``refused``."""
    kp = str(item.kp_id)
    if session.get(MovieExternalId, ("kinopoisk", kp)) is not None:
        return "refused"
    movie = find_movie(session, tmdb=(hit.tmdb_type, hit.tmdb_id))
    outcome = "linked"
    if movie is None:
        details = client.fetch_details(hit.tmdb_type, hit.tmdb_id)
        if details is None or (
            details.runtime is not None and details.runtime < MIN_YEAR_SHIFT_RUNTIME
        ):
            return "refused"
        movie = movie_from_details(session, details)
        outcome = "added"
    elif movie.runtime is not None and movie.runtime < MIN_YEAR_SHIFT_RUNTIME:
        return "refused"
    has_other = session.scalar(
        select(MovieExternalId.external_id).where(
            MovieExternalId.source == "kinopoisk", MovieExternalId.movie_id == movie.id
        )
    )
    if has_other is not None:
        return "refused"  # another kp_id owns it: a duplicate, for a human
    try:
        with session.begin_nested():
            link(session, movie, "kinopoisk", item.kp_id)
    except CatalogConflict:
        return "refused"
    if item.rating is not None:
        upsert_external_ratings(session, "kinopoisk", {movie.id: (item.rating, item.votes)}, now)
    return outcome


def due_cases(
    session: Session, min_votes: int, limit: int | None, now: datetime
) -> list[KinopoiskReview]:
    """Open ``unmatched`` cases with enough votes, not searched in the last ``RECHECK_DAYS``."""
    fresh = now - timedelta(days=RECHECK_DAYS)
    query = (
        select(KinopoiskReview)
        .where(
            KinopoiskReview.kind == "unmatched",
            KinopoiskReview.decision.is_(None),
            KinopoiskReview.votes >= min_votes,
            or_(KinopoiskReview.tmdb_checked_at.is_(None), KinopoiskReview.tmdb_checked_at < fresh),
        )
        .order_by(KinopoiskReview.votes.desc(), KinopoiskReview.kp_id)
    )
    cases = list(session.scalars(query))
    # SQLite hands back naive datetimes; compare them as UTC
    cases = [c for c in cases if c.tmdb_checked_at is None or aware(c.tmdb_checked_at) < fresh]
    return cases if limit is None else cases[:limit]


def find_missing(
    session: Session,
    client: TmdbClient,
    *,
    min_votes: int = DEFAULT_MIN_VOTES,
    limit: int | None = None,
    dry_run: bool = False,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
    report: Callable[[str], None] | None = None,
) -> FindStats:
    """Search TMDB for the due cases, most voted first; every case is committed on its own.

    With ``dry_run`` TMDB is asked but nothing is written (the check date included). A
    ``TmdbError`` ends the run; what was done before it stays.
    """
    stats = FindStats()
    moment = now()
    for item in due_cases(session, min_votes, limit, moment):
        try:
            with session.begin_nested() as savepoint:
                variants, reliable = search_variants(item, client)
                stats.checked += 1
                outcome = None
                if len(reliable) == 1:
                    stats.found += 1
                    outcome = _place(session, client, item, reliable[0], moment)
                if outcome in ("added", "linked"):
                    setattr(stats, outcome, getattr(stats, outcome) + 1)
                    session.delete(item)
                else:
                    if outcome == "refused":
                        stats.refused += 1
                    elif len(reliable) > 1:
                        stats.several += 1
                    else:
                        stats.not_found += 1
                    item.tmdb_checked_at, item.tmdb_candidates = moment, _dump(variants)
                if dry_run:
                    savepoint.rollback()
        finally:
            if not dry_run:
                session.commit()
        if report is not None and stats.checked % 50 == 0:
            report(f"checked {stats.checked}: added {stats.added}, linked {stats.linked}")
    return stats
