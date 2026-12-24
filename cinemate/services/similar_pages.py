"""Landing pages «Movies like X»: which movies get one.

A movie gets a page when it is among the ``SIMILAR_PAGES_LIMIT`` most popular movies of the public
set (see :mod:`cinemate.services.public_movies`) and has at least ``SIMILAR_PAGE_MIN_ITEMS``
similar movies (with the support required by :class:`SimilarCache`) in *every* user pool, so both
language versions of the page exist. One rule for the page (404 otherwise) and the sitemap.
"""

import os
from collections.abc import Mapping

from sqlalchemy.orm import Session

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import POOLS, Movie
from cinemate.services.public_movies import PublicSetCache, is_public, public_limit, public_movies
from cinemate.services.similar import SimilarCache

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
