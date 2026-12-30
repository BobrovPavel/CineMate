"""Landing pages «Movies like X»: which movies get one.

A movie gets a page when it is among the ``SIMILAR_PAGES_LIMIT`` most popular movies of the public
set (see :mod:`cinemate.services.public_movies`) and has at least ``SIMILAR_PAGE_MIN_ITEMS``
similar movies (with the support required by :class:`SimilarCache`) in *every* user pool, so both
language versions of the page exist. One rule for the page (404 otherwise) and the sitemap.
"""

import logging
import os
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from datetime import datetime
from typing import NamedTuple

from sqlalchemy.orm import Session, sessionmaker

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import POOLS, Movie
from cinemate.services.public_movies import PublicSetCache, is_public, public_limit, public_movies
from cinemate.services.similar import SimilarCache

log = logging.getLogger(__name__)

SITEMAP_SIMILAR_TTL_SECONDS = 3600

LIMIT_ENV = "SIMILAR_PAGES_LIMIT"
MIN_ITEMS_ENV = "SIMILAR_PAGE_MIN_ITEMS"
DEFAULT_LIMIT = 1000
DEFAULT_MIN_ITEMS = 10


def _read(name: str, default: int, environ: Mapping[str, str] | None, minimum: int) -> int:
    raw = (environ if environ is not None else os.environ).get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ValueError(f"{name} must be an integer >= {minimum}") from None
    if value < minimum:
        raise ValueError(f"{name} must be an integer >= {minimum}")
    return value


def similar_pages_limit(environ: Mapping[str, str] | None = None) -> int:
    """``SIMILAR_PAGES_LIMIT`` (default 1000): how many of the most popular public films, and
    separately how many of the most popular public series, may get a page; ``0`` closes the
    pages."""
    return _read(LIMIT_ENV, DEFAULT_LIMIT, environ, 0)


def similar_min_items(environ: Mapping[str, str] | None = None) -> int:
    """``SIMILAR_PAGE_MIN_ITEMS`` (default 10): similar movies needed for a page."""
    return _read(MIN_ITEMS_ENV, DEFAULT_MIN_ITEMS, environ, 1)


def _enough_data(store: MatrixStore, cache: SimilarCache, movie_id: int, min_items: int) -> bool:
    return all(len(cache.get(store, pool, movie_id).items) >= min_items for pool in POOLS)


def has_similar_page(
    session: Session,
    store: MatrixStore,
    cache: SimilarCache,
    movie: Movie,
    public_set: PublicSetCache | None = None,
) -> bool:
    """Whether ``movie`` has a «Movies like X» page."""
    limit = public_limit().capped(similar_pages_limit())
    return is_public(session, movie, limit, public_set) and _enough_data(
        store, cache, movie.id, similar_min_items()
    )


def similar_page_movies(session: Session, store: MatrixStore, cache: SimilarCache) -> list[Movie]:
    """Movies with a page, most popular first (the sitemap source)."""
    min_items = similar_min_items()
    limit = public_limit().capped(similar_pages_limit())
    return [m for m in public_movies(session, limit) if _enough_data(store, cache, m.id, min_items)]


class SimilarEntry(NamedTuple):
    """One sitemap line of the «Movies like X» pages."""

    id: int
    title: str
    original_title: str | None
    lastmod: datetime | None


@dataclass(frozen=True)
class _SimilarSnapshot:
    entries: tuple[SimilarEntry, ...]
    at: float


SimilarKey = tuple[object, int, int]


class SimilarSitemapCache:
    """The sitemap list of «Movies like X» pages, rebuilt in the background.

    Asking the similar-taste data for every candidate is slow, so a request never waits for it
    once a list exists: an expired list is served as it is and one background rebuild starts, at
    most once per ``ttl`` seconds (a failed rebuild keeps the old list and backs off for one
    ``ttl``). Only a request that finds no list at all waits. ``warm`` builds the first list at
    startup, before any request.
    """

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        store: MatrixStore,
        cache: SimilarCache,
        ttl: float = SITEMAP_SIMILAR_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._factory = session_factory
        self._store = store
        self._cache = cache
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._snapshots: dict[SimilarKey, _SimilarSnapshot] = {}
        self._refreshing: set[SimilarKey] = set()
        self.thread: threading.Thread | None = None  # the last background rebuild

    @staticmethod
    def _key() -> SimilarKey:
        return (public_limit(), similar_pages_limit(), similar_min_items())

    def _build(self) -> _SimilarSnapshot:
        with self._factory() as session:
            entries = tuple(
                SimilarEntry(
                    m.id, m.title, m.original_title, m.details_fetched_at or m.tmdb_fetched_at
                )
                for m in similar_page_movies(session, self._store, self._cache)
            )
        return _SimilarSnapshot(entries, self._clock())

    def _refresh(self, key: SimilarKey) -> None:
        try:
            snap = self._build()
            with self._lock:
                self._snapshots[key] = snap
        except Exception:
            log.exception("similar pages sitemap rebuild failed; keeping the old list")
            with self._lock:
                old = self._snapshots.get(key)
                if old is not None:
                    self._snapshots[key] = replace(old, at=self._clock())
        finally:
            with self._lock:
                self._refreshing.discard(key)

    def sitemap(self) -> list[SimilarEntry]:
        key = self._key()
        with self._lock:
            snap = self._snapshots.get(key)
            if snap is not None and self._clock() - snap.at < self._ttl:
                return list(snap.entries)
            if snap is not None:
                if key not in self._refreshing:
                    self._refreshing.add(key)
                    self.thread = threading.Thread(target=self._refresh, args=(key,), daemon=True)
                    self.thread.start()
                return list(snap.entries)
        fresh = self._build()
        with self._lock:
            self._snapshots[key] = fresh
        return list(fresh.entries)

    def warm(self) -> None:
        """Build the list ahead of the first request (startup); errors are only logged."""
        try:
            self.sitemap()
        except Exception:
            log.exception("similar pages sitemap warm-up failed")

    def invalidate(self) -> None:
        with self._lock:
            self._snapshots.clear()
