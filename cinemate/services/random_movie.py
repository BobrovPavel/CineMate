"""A random good movie for the search page ("Not sure what to watch?").

The pick is made in memory from the catalogue snapshot (``browse.CatalogSnapshot``): open
films and series with an IMDb rating of at least 7 from at least 5000 votes
(``browse.RANDOM_MIN_*``), with a poster (every movie of the public set has one) and a
description in the page language. No query scans ``movies``: only the chosen movie is read
from the database afterwards.
"""

import random
from collections.abc import Collection
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import Rating, SeenMark, User
from cinemate.services.browse import CatalogSnapshot, _Entry, is_type

#: How many of the shown movies the browser passes back so that they do not repeat.
MAX_SHOWN = 50
#: A genre has its own page ``/random/<genre>`` with at least this many films in the pool.
RANDOM_MIN_GENRE = 200
#: Marks that take a movie away from a visitor with a profile (as in the feed).
EXCLUDING_MARKS = ("watched", "not_interested", "want")


@dataclass(frozen=True)
class RandomFilter:
    """The chips of the block; ``None`` means "no limit". A movie whose runtime or year is
    unknown never passes the filter on that field (as in the feed)."""

    type: str | None = None  # "movie" or "tv"
    genre: int | None = None
    max_runtime: int | None = None
    year_from: int | None = None


@dataclass(frozen=True)
class RandomPick:
    movie_id: int | None
    total: int  # how many movies fit the filters (after the visitor's own exclusions)


def eligible(snapshot: CatalogSnapshot, language: str) -> tuple[_Entry, ...]:
    """The good movies with a description in ``language``; computed once per snapshot."""
    return snapshot.random_pool.get(language, ())


def fits(entry: _Entry, flt: RandomFilter) -> bool:
    """Whether a movie of the pool passes the chips."""
    if flt.type is not None and not is_type(entry.type, flt.type):
        return False
    if flt.genre is not None and flt.genre not in entry.genres:
        return False
    if flt.max_runtime is not None and (entry.runtime is None or entry.runtime > flt.max_runtime):
        return False
    return not (flt.year_from is not None and (entry.year is None or entry.year < flt.year_from))


def user_excluded(session: Session, user: User | None) -> set[int]:
    """Movies a visitor with a profile has rated, watched, hidden or saved."""
    if user is None:
        return set()
    done = set(session.scalars(select(Rating.movie_id).where(Rating.user_id == user.id)))
    done.update(
        session.scalars(
            select(SeenMark.movie_id).where(
                SeenMark.user_id == user.id, SeenMark.type.in_(EXCLUDING_MARKS)
            )
        )
    )
    return done


def pick_random(
    snapshot: CatalogSnapshot,
    language: str,
    flt: RandomFilter,
    *,
    excluded: Collection[int] = (),
    shown: Collection[int] = (),
    rng: random.Random | None = None,
) -> RandomPick:
    """One movie at random from those fitting ``flt`` and not in ``excluded``.

    ``shown`` (the last ``MAX_SHOWN`` movies) is skipped too; when nothing else fits, they may
    come again, so a narrow set of chips never ends in an empty answer while it has movies.
    """
    fitting = [e.id for e in eligible(snapshot, language) if fits(e, flt) and e.id not in excluded]
    if not fitting:
        return RandomPick(None, 0)
    recent = set(shown)
    fresh = [i for i in fitting if i not in recent]
    return RandomPick((rng or random).choice(fresh or fitting), len(fitting))
