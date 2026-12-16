"""The "Буду смотреть" list (watchlist): movies the user wants to watch but has not seen.

Stored as ``seen_marks`` of type ``want`` (one mark per movie, so the exclusion from the feed
already works) with the date it was added. It is not a rating and is never used for similarity.
Rating a movie removes it from the list (see ``cinemate.services.users.set_rating``). All
functions only ``flush``; the caller commits.
"""

from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from cinemate.db.models import Movie, Rating, SeenMark, User

WANT = "want"


class AlreadyRated(Exception):  # noqa: N818 - a domain condition, not an error class name
    """The movie is already rated: it was watched, so it does not go to the watchlist."""


def add_to_watchlist(session: Session, user: User, movie_id: int) -> SeenMark:
    """Put the movie on the list (idempotent: the date of an existing entry is kept).

    A ``watched`` / ``not_interested`` / ``not_seen`` mark of the movie is replaced.
    Raises ``LookupError`` for an unknown movie and :class:`AlreadyRated` for a rated one.
    """
    if session.get(Movie, movie_id) is None:
        raise LookupError(f"movie {movie_id} not found")
    if session.scalar(
        select(Rating.id).where(Rating.user_id == user.id, Rating.movie_id == movie_id)
    ):
        raise AlreadyRated(movie_id)
    mark = session.scalar(
        select(SeenMark).where(SeenMark.user_id == user.id, SeenMark.movie_id == movie_id)
    )
    if mark is None:
        mark = SeenMark(user_id=user.id, movie_id=movie_id, type=WANT)
        session.add(mark)
    if mark.type != WANT or mark.created_at is None:
        mark.type = WANT
        mark.created_at = datetime.now(UTC)
    session.flush()
    return mark


def remove_from_watchlist(session: Session, user: User, movie_id: int) -> bool:
    """Take the movie off the list; ``False`` if it was not there. Other marks stay."""
    result = session.execute(
        delete(SeenMark).where(
            SeenMark.user_id == user.id, SeenMark.movie_id == movie_id, SeenMark.type == WANT
        )
    )
    session.flush()
    return bool(result.rowcount)


@dataclass(frozen=True)
class WatchlistEntry:
    movie: Movie
    added_at: datetime | None


def get_watchlist(session: Session, user: User) -> list[WatchlistEntry]:
    """The user's list, most recently added first."""
    rows = session.execute(
        select(Movie, SeenMark.created_at)
        .join(SeenMark, SeenMark.movie_id == Movie.id)
        .where(SeenMark.user_id == user.id, SeenMark.type == WANT)
        .order_by(SeenMark.created_at.desc(), SeenMark.id.desc())
    ).all()
    return [WatchlistEntry(movie=movie, added_at=added) for movie, added in rows]


MARK_TYPES = ("watched", "not_interested")


def remove_seen_mark(session: Session, user: User, movie_id: int) -> bool:
    """Drop a ``watched`` / ``not_interested`` mark so the movie can return to the feed.

    A ``want`` mark is left alone (see :func:`remove_from_watchlist`); ``False`` if there was
    nothing to remove.
    """
    result = session.execute(
        delete(SeenMark).where(
            SeenMark.user_id == user.id,
            SeenMark.movie_id == movie_id,
            SeenMark.type.in_(MARK_TYPES),
        )
    )
    session.flush()
    return bool(result.rowcount)


def get_marks(session: Session, user: User, type: str) -> list[WatchlistEntry]:
    """Movies with a ``watched`` / ``not_interested`` mark, most recently marked first.

    ``watched`` lists only movies the user has not rated ("Смотрел без оценки")."""
    if type not in MARK_TYPES:
        raise ValueError(f"mark type must be one of {MARK_TYPES}, got {type!r}")
    query = (
        select(Movie, SeenMark.created_at)
        .join(SeenMark, SeenMark.movie_id == Movie.id)
        .where(SeenMark.user_id == user.id, SeenMark.type == type)
        .order_by(SeenMark.created_at.desc(), SeenMark.id.desc())
    )
    if type == "watched":
        query = query.where(
            ~select(Rating.id)
            .where(Rating.user_id == user.id, Rating.movie_id == Movie.id)
            .exists()
        )
    rows = session.execute(query).all()
    return [WatchlistEntry(movie=movie, added_at=added) for movie, added in rows]
