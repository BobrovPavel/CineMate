"""In-memory cache of the ratings matrices (one per user pool) loaded from the database."""

import dataclasses
import logging
import threading
import time
from collections.abc import Callable, Iterable
from itertools import chain

import numpy as np
from scipy.sparse import csr_matrix
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import DEFAULT_POOL, Movie, MovieCompany, MovieGenre, Rating, User
from cinemate.recommender.matrix import RatingsMatrix
from cinemate.recommender.taste import MovieFeatures, build_taste_data

logger = logging.getLogger(__name__)

DEFAULT_REBUILD_SECONDS = 300.0
DEFAULT_MAX_AGE_SECONDS = 21_600.0  # 6 hours
_LOAD_CHUNK = 200_000


class MatrixStore:
    """Builds a ratings matrix per user pool from the ``ratings`` table and caches it.

    A pool's matrix holds only the ratings of that pool's users. :meth:`get` returns the last
    built matrix; it builds synchronously only on the first use of a pool. :meth:`invalidate`
    marks a pool stale without touching the database: the next :meth:`get` after
    ``rebuild_interval`` seconds since the previous build starts a rebuild in a background
    thread, serves the old matrix meanwhile and swaps in the new one atomically. Callers that
    need their own fresh ratings must read them from the database themselves.

    Independently of invalidations, a matrix older than ``max_age`` seconds (``0`` = never) is
    rebuilt the same way, so changes made outside the API (movie genres, collections from the
    background commands) reach the recommendations without a restart. ``clock`` is a monotonic
    clock in seconds; tests replace it.
    """

    def __init__(
        self,
        session_factory: Callable[[], Session],
        rebuild_interval: float = DEFAULT_REBUILD_SECONDS,
        max_age: float = DEFAULT_MAX_AGE_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if rebuild_interval < 0:
            raise ValueError("rebuild_interval must be >= 0")
        if max_age < 0:
            raise ValueError("max_age must be >= 0")
        self._session_factory = session_factory
        self._rebuild_interval = rebuild_interval
        self._max_age = max_age
        self._clock = clock
        self._lock = threading.Lock()  # guards the dicts below, never held while loading
        self._cached: dict[str, RatingsMatrix] = {}
        self._built_at: dict[str, float] = {}
        self._stale: set[str] = set()
        self._rebuilding: set[str] = set()
        self._loading: set[str] = set()  # pools inside _build, cached or not yet
        self._first_build_locks: dict[str, threading.Lock] = {}

    def get(self, pool: str = DEFAULT_POOL) -> RatingsMatrix:
        """Return the last built matrix of ``pool``; build it first if the pool is new."""
        with self._lock:
            cached = self._cached.get(pool)
            if cached is not None:
                self._maybe_start_rebuild(pool)
                return cached
            first_lock = self._first_build_locks.setdefault(pool, threading.Lock())
        with first_lock:
            with self._lock:
                cached = self._cached.get(pool)
            if cached is None:
                cached = self._build(pool)
        return cached

    def warm(self, pools: Iterable[str]) -> None:
        """Build the first matrix of each pool; a failure is logged and left to the next ``get``."""
        for pool in pools:
            try:
                self.get(pool)
            except Exception:
                logger.exception("warming the %r ratings matrix failed", pool)

    def invalidate(self, pool: str | None = None) -> None:
        """Mark ``pool`` (all cached pools if ``None``) stale; no database access happens here."""
        with self._lock:
            if pool is None:
                self._stale.update(self._cached, self._loading)
            elif pool in self._cached or pool in self._loading:
                self._stale.add(pool)

    def rebuild_now(self, pool: str | None = None) -> None:
        """Synchronously rebuild ``pool`` (every cached pool if ``None``); for tests and tools."""
        with self._lock:
            pools = list(self._cached) if pool is None else [pool]
        for name in pools:
            self._build(name)

    def _maybe_start_rebuild(self, pool: str) -> None:
        """Start a background rebuild if due. Call with ``self._lock`` held."""
        if pool in self._rebuilding:
            return
        age = self._clock() - self._built_at[pool]
        if pool in self._stale:
            if age < self._rebuild_interval:
                return
        elif not self._max_age or age < self._max_age:
            return
        self._rebuilding.add(pool)
        threading.Thread(target=self._background_build, args=(pool,), daemon=True).start()

    def _background_build(self, pool: str) -> None:
        try:
            self._build(pool)
        except Exception:
            logger.exception("background rebuild of the %r ratings matrix failed", pool)
            # keep serving the old matrix; the pool stays stale and is retried after the interval
            with self._lock:
                self._built_at[pool] = self._clock()
        finally:
            with self._lock:
                self._rebuilding.discard(pool)

    def _build(self, pool: str) -> RatingsMatrix:
        with self._lock:
            self._stale.discard(pool)  # invalidations that arrive during the load stay marked
            self._loading.add(pool)
        try:
            matrix = self._load(pool)
        except Exception:
            with self._lock:
                self._loading.discard(pool)
                if pool in self._cached:
                    self._stale.add(pool)
            raise
        with self._lock:
            self._loading.discard(pool)
            self._cached[pool] = matrix
            self._built_at[pool] = self._clock()
        return matrix

    def _load(self, pool: str) -> RatingsMatrix:
        users, movies, values = [], [], []
        with self._session_factory() as session:
            # the connection, not the ORM session, skips per-row ORM machinery
            result = session.connection().execute(
                select(Rating.user_id, Rating.movie_id, Rating.value)
                .join(User, User.id == Rating.user_id)
                .where(User.pool == pool)
                .execution_options(yield_per=_LOAD_CHUNK)
            )
            for part in result.partitions():
                flat = np.fromiter(chain.from_iterable(part), dtype=np.int64, count=3 * len(part))
                chunk = flat.reshape(-1, 3)
                users.append(chunk[:, 0])
                movies.append(chunk[:, 1])
                values.append(chunk[:, 2].astype(np.int8))
            matrix = matrix_from_arrays(users, movies, values)
            return _with_taste(session, pool, matrix)


def _with_taste(session: Session, pool: str, data: RatingsMatrix) -> RatingsMatrix:
    """``data`` with the content features of its columns and the pool's like shares.

    Features come from three queries restricted to the pool's rated movies, without ORM objects.
    """
    if not data.movie_ids:
        return data
    rated = select(Rating.movie_id).join(User, User.id == Rating.user_id).where(User.pool == pool)
    genres: dict[int, list[int]] = {}
    for movie_id, genre_id in session.connection().execute(
        select(MovieGenre.movie_id, MovieGenre.genre_id).where(MovieGenre.movie_id.in_(rated))
    ):
        genres.setdefault(movie_id, []).append(genre_id)
    companies: dict[int, list[int]] = {}
    for movie_id, company_id in session.connection().execute(
        select(MovieCompany.movie_id, MovieCompany.company_id).where(
            MovieCompany.movie_id.in_(rated)
        )
    ):
        companies.setdefault(movie_id, []).append(company_id)
    columns: dict[int, MovieFeatures] = {}
    for row in session.connection().execute(
        select(
            Movie.id, Movie.tmdb_type, Movie.original_language, Movie.year, Movie.collection_id
        ).where(Movie.id.in_(rated))
    ):
        columns[row.id] = MovieFeatures(
            genres=tuple(sorted(genres.get(row.id, ()))),
            kind=row.tmdb_type,
            language=row.original_language,
            year=row.year,
            collection_id=row.collection_id,
            companies=tuple(sorted(companies.get(row.id, ()))),
        )
    features = [columns.get(movie_id, MovieFeatures()) for movie_id in data.movie_ids]
    likes = np.asarray((data.matrix > 0).sum(axis=0)).ravel()
    return dataclasses.replace(data, taste=build_taste_data(features, likes))


def matrix_from_arrays(
    users: list[np.ndarray], movies: list[np.ndarray], values: list[np.ndarray]
) -> RatingsMatrix:
    """Build the matrix from chunks of ``(user, movie, +1/-1)`` columns with unique pairs.

    Ids are sorted ascending, as in :func:`cinemate.recommender.matrix.matrix_from_values`.
    """
    if not users:
        return RatingsMatrix(matrix=csr_matrix((0, 0), dtype=np.int8), user_ids=[], movie_ids=[])
    user_ids, rows = np.unique(np.concatenate(users), return_inverse=True)
    movie_ids, cols = np.unique(np.concatenate(movies), return_inverse=True)
    matrix = csr_matrix(
        (np.concatenate(values), (rows, cols)), shape=(len(user_ids), len(movie_ids))
    )
    return RatingsMatrix(matrix=matrix, user_ids=user_ids.tolist(), movie_ids=movie_ids.tolist())
