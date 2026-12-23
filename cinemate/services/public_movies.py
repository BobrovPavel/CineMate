"""The public set of movies: open pages with server rendering, indexed and in the sitemap.

One rule for everything (sitemap, pages, API): a movie is public when it has a TMDB pair, a
poster and an overview and is among the ``PUBLIC_MOVIES_LIMIT`` most popular such movies
(TMDB popularity, then our like count). Other movies still open for users, but with ``noindex``.
"""

import logging
import os
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from datetime import datetime

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, sessionmaker

from cinemate.db.models import Movie

log = logging.getLogger(__name__)

LIMIT_ENV = "PUBLIC_MOVIES_LIMIT"
DEFAULT_LIMIT = 60000

_tmdb_pop = func.coalesce(Movie.tmdb_popularity, 0.0)
_likes = func.coalesce(Movie.popularity_score, 0.0)

# Movie.id desc is the last tie-break, so the order is total and stable.
ORDER = (_tmdb_pop.desc(), _likes.desc(), Movie.id.asc())


def public_limit(environ: Mapping[str, str] | None = None) -> int:
    """``PUBLIC_MOVIES_LIMIT`` (default 60000); ``0`` closes the set. Raises ``ValueError``
    naming the variable for anything that is not a non-negative integer."""
    raw = (environ if environ is not None else os.environ).get(LIMIT_ENV, "").strip()
    if not raw:
        return DEFAULT_LIMIT
    try:
        value = int(raw)
    except ValueError:
        raise ValueError(f"{LIMIT_ENV} must be a non-negative integer") from None
    if value < 0:
        raise ValueError(f"{LIMIT_ENV} must be a non-negative integer")
    return value


def _eligible():
    return and_(
        Movie.tmdb_id.is_not(None),
        Movie.tmdb_type.is_not(None),
        Movie.poster_path.is_not(None),
        Movie.poster_path != "",
        Movie.overview.is_not(None),
        func.length(func.trim(Movie.overview)) > 0,
    )


def public_ids(limit: int):
    """Subquery of the ids of the public set of size ``limit`` (for ``Movie.id.in_(...)``)."""
    return (
        select(Movie.id).where(_eligible()).order_by(*ORDER).limit(max(limit, 0)).scalar_subquery()
    )


def _movie_eligible(movie: Movie) -> bool:
    return bool(
        movie.tmdb_id is not None
        and movie.tmdb_type
        and movie.poster_path
        and movie.overview
        and movie.overview.strip()
    )


def is_public(
    session: Session, movie: Movie, limit: int, cache: "PublicSetCache | None" = None
) -> bool:
    """Whether ``movie`` belongs to the public set of size ``limit``. With ``cache`` no query
    scans the table; without it the exact count query is used."""
    if cache is not None:
        return cache.is_public(movie, limit)
    if limit <= 0 or not _movie_eligible(movie):
        return False
    pop = movie.tmdb_popularity or 0.0
    likes = movie.popularity_score or 0.0
    ahead = session.scalar(
        select(func.count())
        .select_from(Movie)
        .where(
            _eligible(),
            or_(
                _tmdb_pop > pop,
                and_(_tmdb_pop == pop, _likes > likes),
                and_(_tmdb_pop == pop, _likes == likes, Movie.id < movie.id),
            ),
        )
    )
    return (ahead or 0) < limit


def public_movies(session: Session, limit: int) -> list[Movie]:
    """The public set, most popular first (the sitemap source)."""
    if limit <= 0:
        return []
    return list(session.scalars(select(Movie).where(_eligible()).order_by(*ORDER).limit(limit)))


PUBLIC_SET_TTL_SECONDS = 3600
SITEMAP_MAX = 50000  # the most entries one API response (and one sitemap file) carries


@dataclass(frozen=True)
class SitemapEntry:
    id: int
    title: str
    original_title: str | None
    lastmod: datetime | None


@dataclass(frozen=True)
class _Snapshot:
    # sort key (-popularity, -likes, id) of the last movie of the set; None: everything eligible
    threshold: tuple[float, float, int] | None
    sitemap: tuple[SitemapEntry, ...]
    at: float


def _key(pop: float | None, likes: float | None, movie_id: int) -> tuple[float, float, int]:
    return (-(pop or 0.0), -(likes or 0.0), movie_id)


class PublicSetCache:
    """The public set without a table scan per request.

    Per ``limit`` it keeps the sort key of the last public movie (the threshold) and the sitemap
    list, both rebuilt at most once per ``ttl`` seconds. A request that finds an expired snapshot
    uses it and starts one background rebuild; only the very first request waits.
    """

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        ttl: float = PUBLIC_SET_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._factory = session_factory
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._snapshots: dict[int, _Snapshot] = {}
        self._refreshing: set[int] = set()
        self.thread: threading.Thread | None = None  # the last background rebuild

    def _build(self, limit: int) -> _Snapshot:
        with self._factory() as session:
            last = session.execute(
                select(Movie.tmdb_popularity, Movie.popularity_score, Movie.id)
                .where(_eligible())
                .order_by(*ORDER)
                .offset(limit - 1)
                .limit(1)
            ).first()
            rows = session.execute(
                select(
                    Movie.id,
                    Movie.title,
                    Movie.original_title,
                    Movie.details_fetched_at,
                    Movie.tmdb_fetched_at,
                )
                .where(_eligible())
                .order_by(*ORDER)
                .limit(limit)
            ).all()
        return _Snapshot(
            threshold=_key(*last) if last else None,
            sitemap=tuple(SitemapEntry(i, t, o, d or f) for i, t, o, d, f in rows),
            at=self._clock(),
        )

    def _refresh(self, limit: int) -> None:
        try:
            snap = self._build(limit)
            with self._lock:
                self._snapshots[limit] = snap
        except Exception:
            log.exception("public set rebuild failed; keeping the old snapshot")
            with self._lock:  # back off for one ttl instead of retrying on every request
                old = self._snapshots.get(limit)
                if old is not None:
                    self._snapshots[limit] = replace(old, at=self._clock())
        finally:
            with self._lock:
                self._refreshing.discard(limit)

    def _snapshot(self, limit: int) -> _Snapshot:
        with self._lock:
            snap = self._snapshots.get(limit)
            if snap is not None and self._clock() - snap.at < self._ttl:
                return snap
            if snap is not None:
                if limit not in self._refreshing:
                    self._refreshing.add(limit)
                    self.thread = threading.Thread(target=self._refresh, args=(limit,), daemon=True)
                    self.thread.start()
                return snap
        fresh = self._build(limit)
        with self._lock:
            self._snapshots[limit] = fresh
        return fresh

    def invalidate(self) -> None:
        """Drop everything; the next request rebuilds (after a catalog sync in this process)."""
        with self._lock:
            self._snapshots.clear()

    def is_public(self, movie: Movie, limit: int) -> bool:
        if limit <= 0 or not _movie_eligible(movie):
            return False
        threshold = self._snapshot(limit).threshold
        if threshold is None:
            return True
        return _key(movie.tmdb_popularity, movie.popularity_score, movie.id) <= threshold

    def sitemap(self, limit: int, set_limit: int, offset: int = 0) -> list[SitemapEntry]:
        """``limit`` entries of the public set of size ``set_limit``, starting at ``offset``.
        Only the set size (from the environment) keys the cache, never the request's window."""
        if limit <= 0 or set_limit <= 0:
            return []
        return list(self._snapshot(set_limit).sitemap[offset : offset + limit])
