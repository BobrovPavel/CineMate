"""The public set of movies: open pages with server rendering, indexed and in the sitemap.

One rule for everything (sitemap, pages, API): a title is public when it has a TMDB pair, a
poster and an overview and is among the ``PUBLIC_MOVIES_LIMIT`` most popular such movies or the
``PUBLIC_SERIES_LIMIT`` most popular such series (TMDB popularity, then our like count; the two
kinds are ranked apart, so series with a higher TMDB popularity do not push films out). Other
titles still open for users, but with ``noindex``.
"""

import logging
import os
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from datetime import datetime
from typing import NamedTuple

from sqlalchemy import and_, false, func, or_, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.sql import ColumnElement

from cinemate.db.models import Movie

log = logging.getLogger(__name__)

LIMIT_ENV = "PUBLIC_MOVIES_LIMIT"
SERIES_LIMIT_ENV = "PUBLIC_SERIES_LIMIT"
DEFAULT_LIMIT = 40000
DEFAULT_SERIES_LIMIT = 20000

_tmdb_pop = func.coalesce(Movie.tmdb_popularity, 0.0)
_likes = func.coalesce(Movie.popularity_score, 0.0)

# Movie.id desc is the last tie-break, so the order is total and stable.
ORDER = (_tmdb_pop.desc(), _likes.desc(), Movie.id.asc())


class PublicLimit(NamedTuple):
    """Sizes of the public set: the most popular ``movies`` films plus ``series`` TV shows."""

    movies: int
    series: int

    def __bool__(self) -> bool:
        """False when both sections are closed."""
        return self.movies > 0 or self.series > 0

    @property
    def total(self) -> int:
        return max(self.movies, 0) + max(self.series, 0)

    def of(self, tmdb_type: str | None) -> int:
        """The size of the section a title of ``tmdb_type`` belongs to."""
        return self.series if tmdb_type == "tv" else self.movies

    def capped(self, cap: int) -> "PublicLimit":
        """Both sections at most ``cap`` (for sets that are a prefix of the public one)."""
        return PublicLimit(min(self.movies, cap), min(self.series, cap))


def as_limit(limit: "int | PublicLimit") -> PublicLimit:
    """A bare number applies to each section."""
    return limit if isinstance(limit, PublicLimit) else PublicLimit(limit, limit)


def _read_limit(environ: Mapping[str, str], name: str, default: int) -> int:
    raw = environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ValueError(f"{name} must be a non-negative integer") from None
    if value < 0:
        raise ValueError(f"{name} must be a non-negative integer")
    return value


def public_limit(environ: Mapping[str, str] | None = None) -> PublicLimit:
    """``PUBLIC_MOVIES_LIMIT`` (films, default 40000) and ``PUBLIC_SERIES_LIMIT`` (TV shows,
    default 20000); ``0`` closes a section. Raises ``ValueError`` naming the variable for
    anything that is not a non-negative integer."""
    env = environ if environ is not None else os.environ
    return PublicLimit(
        _read_limit(env, LIMIT_ENV, DEFAULT_LIMIT),
        _read_limit(env, SERIES_LIMIT_ENV, DEFAULT_SERIES_LIMIT),
    )


def _eligible():
    return and_(
        Movie.tmdb_id.is_not(None),
        Movie.tmdb_type.is_not(None),
        Movie.poster_path.is_not(None),
        Movie.poster_path != "",
        or_(
            func.length(func.trim(func.coalesce(Movie.overview, ""))) > 0,
            func.length(func.trim(func.coalesce(Movie.overview_ru, ""))) > 0,
        ),
    )


def _kind(series: bool) -> ColumnElement[bool]:
    return Movie.tmdb_type == "tv" if series else Movie.tmdb_type != "tv"


def sections(limit: "int | PublicLimit"):
    """``(is_series, size)`` of each open section."""
    lim = as_limit(limit)
    return [(series, n) for series, n in ((False, lim.movies), (True, lim.series)) if n > 0]


def public_ids(limit: "int | PublicLimit"):
    """Select of the ids of the public set (for ``Movie.id.in_(...)``): the top films and the
    top series, ranked apart."""
    parts = [
        select(Movie.id).where(_eligible(), _kind(series)).order_by(*ORDER).limit(n).subquery()
        for series, n in sections(limit)
    ]
    if not parts:
        return select(Movie.id).where(false())
    first = select(parts[0].c.id)
    for part in parts[1:]:
        first = first.union_all(select(part.c.id))
    return first


def _movie_eligible(movie: Movie) -> bool:
    return bool(
        movie.tmdb_id is not None
        and movie.tmdb_type
        and movie.poster_path
        and ((movie.overview or "").strip() or (movie.overview_ru or "").strip())
    )


def is_public(
    session: Session,
    movie: Movie,
    limit: "int | PublicLimit",
    cache: "PublicSetCache | None" = None,
) -> bool:
    """Whether ``movie`` belongs to the public set of size ``limit``. With ``cache`` no query
    scans the table; without it the exact count query is used."""
    if cache is not None:
        return cache.is_public(movie, limit)
    size = as_limit(limit).of(movie.tmdb_type)
    if size <= 0 or not _movie_eligible(movie):
        return False
    pop = movie.tmdb_popularity or 0.0
    likes = movie.popularity_score or 0.0
    ahead = session.scalar(
        select(func.count())
        .select_from(Movie)
        .where(
            _eligible(),
            _kind(movie.tmdb_type == "tv"),
            or_(
                _tmdb_pop > pop,
                and_(_tmdb_pop == pop, _likes > likes),
                and_(_tmdb_pop == pop, _likes == likes, Movie.id < movie.id),
            ),
        )
    )
    return (ahead or 0) < size


def public_movies(session: Session, limit: "int | PublicLimit") -> list[Movie]:
    """The public set, most popular first (the sitemap source)."""
    if not as_limit(limit):
        return []
    return list(
        session.scalars(select(Movie).where(Movie.id.in_(public_ids(limit))).order_by(*ORDER))
    )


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
    # per section (False: films, True: series) the sort key (-popularity, -likes, id) of its last
    # movie; a missing section is closed, None: everything eligible of it
    thresholds: dict[bool, tuple[float, float, int] | None]
    sitemap: tuple[SitemapEntry, ...]
    at: float


def _key(pop: float | None, likes: float | None, movie_id: int) -> tuple[float, float, int]:
    return (-(pop or 0.0), -(likes or 0.0), movie_id)


class PublicSetCache:
    """The public set without a table scan per request.

    Per ``limit`` it keeps the sort key of the last public film and of the last public series (the
    thresholds) and the sitemap list, both rebuilt at most once per ``ttl`` seconds. A request
    that finds an expired snapshot uses it and starts one background rebuild; only the very first
    request waits.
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
        self._snapshots: dict[PublicLimit, _Snapshot] = {}
        self._refreshing: set[PublicLimit] = set()
        self.thread: threading.Thread | None = None  # the last background rebuild

    def _build(self, limit: PublicLimit) -> _Snapshot:
        thresholds: dict[bool, tuple[float, float, int] | None] = {}
        entries: list[tuple[tuple[float, float, int], SitemapEntry]] = []
        with self._factory() as session:
            for series, n in sections(limit):
                rows = session.execute(
                    select(
                        Movie.id,
                        Movie.title,
                        Movie.original_title,
                        Movie.details_fetched_at,
                        Movie.tmdb_fetched_at,
                        Movie.tmdb_popularity,
                        Movie.popularity_score,
                    )
                    .where(_eligible(), _kind(series))
                    .order_by(*ORDER)
                    .limit(n)
                ).all()
                thresholds[series] = _key(*rows[-1][5:], rows[-1][0]) if len(rows) == n else None
                entries += [
                    (_key(pop, likes, i), SitemapEntry(i, t, o, d or f))
                    for i, t, o, d, f, pop, likes in rows
                ]
        entries.sort(key=lambda e: e[0])
        return _Snapshot(
            thresholds=thresholds,
            sitemap=tuple(e for _, e in entries),
            at=self._clock(),
        )

    def _refresh(self, limit: PublicLimit) -> None:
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

    def _snapshot(self, limit: PublicLimit) -> _Snapshot:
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

    def is_public(self, movie: Movie, limit: "int | PublicLimit") -> bool:
        lim = as_limit(limit)
        if lim.of(movie.tmdb_type) <= 0 or not _movie_eligible(movie):
            return False
        threshold = self._snapshot(lim).thresholds.get(movie.tmdb_type == "tv")
        if threshold is None:
            return True
        return _key(movie.tmdb_popularity, movie.popularity_score, movie.id) <= threshold

    def sitemap(
        self, limit: int, set_limit: "int | PublicLimit", offset: int = 0
    ) -> list[SitemapEntry]:
        """``limit`` entries of the public set of size ``set_limit``, starting at ``offset``.
        Only the set size (from the environment) keys the cache, never the request's window."""
        lim = as_limit(set_limit)
        if limit <= 0 or not lim:
            return []
        return list(self._snapshot(lim).sitemap[offset : offset + limit])
