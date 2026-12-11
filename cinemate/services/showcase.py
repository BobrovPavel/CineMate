"""Public data for the home page: a wall of popular posters and the trust numbers."""

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from cinemate.db.models import Movie, Rating, User

WALL_SIZE = 18
CANDIDATES = 120  # headroom: popular movies without a poster are skipped
SHOWCASE_TTL_SECONDS = 600.0


@dataclass(frozen=True)
class ShowcasePoster:
    movie_id: int
    poster_path: str


@dataclass(frozen=True)
class Showcase:
    posters: list[ShowcasePoster]
    ratings_count: int
    movies_count: int


def build_showcase(session: Session, pool: str, size: int = WALL_SIZE) -> Showcase:
    """The ``size`` most liked movies with a poster among the users of ``pool``, plus totals."""
    likes = func.count(Rating.id)
    liked = session.execute(
        select(Rating.movie_id)
        .join(User, User.id == Rating.user_id)
        .where(User.pool == pool, Rating.value == 1)
        .group_by(Rating.movie_id)
        .order_by(likes.desc(), Rating.movie_id)
        .limit(CANDIDATES)
    ).scalars()
    order = list(liked)
    posters: list[ShowcasePoster] = []
    if order:
        paths = dict(
            session.execute(
                select(Movie.id, Movie.poster_path).where(
                    Movie.id.in_(order), Movie.poster_path.is_not(None), Movie.poster_path != ""
                )
            ).all()
        )
        posters = [ShowcasePoster(i, paths[i]) for i in order if i in paths][:size]
    ratings_count = session.scalar(select(func.count(Rating.id))) or 0
    movies_count = session.scalar(select(func.count(Movie.id))) or 0
    return Showcase(posters=posters, ratings_count=ratings_count, movies_count=movies_count)


class ShowcaseCache:
    """Thread-safe in-memory cache of :class:`Showcase` per pool with a TTL."""

    def __init__(
        self,
        ttl: float = SHOWCASE_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._items: dict[str, tuple[float, Showcase]] = {}

    def get(self, session: Session, pool: str) -> Showcase:
        now = self._clock()
        with self._lock:
            hit = self._items.get(pool)
            if hit is not None and hit[0] > now:
                return hit[1]
        value = build_showcase(session, pool)
        with self._lock:
            self._items[pool] = (now + self._ttl, value)
        return value
