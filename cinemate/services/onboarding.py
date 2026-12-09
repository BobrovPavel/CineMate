"""Choosing well-known, controversial movies to show a new user during onboarding."""

import threading
import weakref
from collections import Counter
from collections.abc import Collection, Hashable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np
from scipy.sparse import csr_matrix
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.features import genre_ids_by_movie
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Movie, Rating, SeenMark, User
from cinemate.recommender.matrix import RatingsMatrix

MAX_PER_GENRE = 3
POOL = 300
CANDIDATE_LIMIT = 5_000  # headroom so POOL candidates remain after dropping a user's own ratings


def pick_onboarding_movies(
    matrix: csr_matrix,
    genres: Sequence[Sequence[Hashable]],
    n: int = 20,
    pool: int = POOL,
    exclude: Collection[int] = (),
) -> list[int]:
    """Return up to ``n`` movie (column) indices to show for taste discovery.

    Columns in ``exclude`` are dropped first (so the pool is filled from the rest). Of the
    rest, the ``pool`` movies with the most ratings are kept (ties: lower index first).
    The pool is ordered by rating variance, most controversial first (ties: lower index
    first); for +1/-1 ratings the variance is ``1 - mean**2``.

    Genre diversity: at most ``MAX_PER_GENRE`` movies sharing the same first genre are
    taken while other candidates remain; if fewer than ``n`` movies are found that way,
    the skipped ones fill the rest in the same order. Movies without genres are not
    limited. ``genres[i]`` lists the genre ids of column ``i``.
    """
    if n <= 0 or matrix.shape[1] == 0:
        return []
    col = matrix.tocsc()
    counts = np.diff(col.indptr)
    sums = np.asarray(col.sum(axis=0)).ravel().astype(float)
    excluded = set(exclude)
    candidates = [i for i in range(col.shape[1]) if counts[i] > 0 and i not in excluded]

    candidates.sort(key=lambda i: (-counts[i], i))
    candidates = candidates[: max(pool, 0)]
    variance = {i: 1.0 - (sums[i] / counts[i]) ** 2 for i in candidates}
    first_genre = {i: (genres[i][0] if genres[i] else None) for i in candidates}
    return _arrange(candidates, variance, first_genre, n)


def _arrange(
    candidates: list[int],
    variance: Mapping[int, float],
    first_genre: Mapping[int, Hashable | None],
    n: int,
) -> list[int]:
    """Order the pool by variance (ties: lower index) and apply the per-genre limit."""
    candidates = sorted(candidates, key=lambda i: (-variance[i], i))
    picked: list[int] = []
    skipped: list[int] = []
    per_genre: Counter[Hashable] = Counter()
    for i in candidates:
        if len(picked) >= n:
            break
        first = first_genre[i]
        if first is not None and per_genre[first] >= MAX_PER_GENRE:
            skipped.append(i)
            continue
        if first is not None:
            per_genre[first] += 1
        picked.append(i)
    for i in skipped:
        if len(picked) >= n:
            break
        picked.append(i)
    return picked


@dataclass(frozen=True)
class OnboardingCandidates:
    """User-independent onboarding data of one ratings matrix.

    ``indices`` are the columns with ratings, most rated first (ties: lower index), cut to the
    first ``CANDIDATE_LIMIT``; ``variance`` and ``first_genre`` are keyed by column.
    """

    indices: list[int]
    variance: dict[int, float]
    first_genre: dict[int, int | None]


def build_candidates(
    session: Session, ratings: RatingsMatrix, limit: int = CANDIDATE_LIMIT
) -> OnboardingCandidates:
    """Compute the candidates of ``ratings``; genres are queried only for the kept columns."""
    col = ratings.matrix.tocsc()
    counts = np.diff(col.indptr)
    sums = np.asarray(col.sum(axis=0)).ravel().astype(float)
    order = sorted((int(i) for i in np.flatnonzero(counts > 0)), key=lambda i: (-counts[i], i))
    indices = order[: max(limit, 0)]
    variance = {i: 1.0 - (sums[i] / counts[i]) ** 2 for i in indices}
    genre_of = genre_ids_by_movie(session, [ratings.movie_ids[i] for i in indices])
    first_genre = {i: next(iter(genre_of.get(ratings.movie_ids[i], [])), None) for i in indices}
    return OnboardingCandidates(indices, variance, first_genre)


_cache_lock = threading.Lock()
_Entry = tuple[RatingsMatrix, OnboardingCandidates]
_caches: weakref.WeakKeyDictionary[MatrixStore, dict[str, _Entry]] = weakref.WeakKeyDictionary()
_build_locks: weakref.WeakKeyDictionary[MatrixStore, threading.Lock] = weakref.WeakKeyDictionary()


def _candidates_for(session: Session, store: MatrixStore, pool: str) -> _Entry:
    """Candidates of the store's current matrix of ``pool``; recomputed when it was rebuilt."""
    ratings = store.get(pool)
    with _cache_lock:
        entry = _caches.get(store, {}).get(pool)
        if entry is not None and entry[0] is ratings:
            return entry
        build_lock = _build_locks.setdefault(store, threading.Lock())
    with build_lock:
        with _cache_lock:
            entry = _caches.get(store, {}).get(pool)
        if entry is None or entry[0] is not ratings:
            entry = (ratings, build_candidates(session, ratings))
            with _cache_lock:
                _caches.setdefault(store, {})[pool] = entry
    return entry


def onboarding_for_user(
    session: Session, store: MatrixStore, user: User, n: int = 20
) -> list[Movie]:
    """Pick onboarding movies for ``user``, skipping movies they already rated or marked."""
    ratings, cands = _candidates_for(session, store, user.pool)
    done = set(session.scalars(select(Rating.movie_id).where(Rating.user_id == user.id)))
    done |= set(session.scalars(select(SeenMark.movie_id).where(SeenMark.user_id == user.id)))

    if n <= 0:
        return []
    movie_ids = ratings.movie_ids
    pool_indices = [i for i in cands.indices if movie_ids[i] not in done][:POOL]
    indices = _arrange(pool_indices, cands.variance, cands.first_genre, n)
    picked = [movie_ids[i] for i in indices]
    by_id = {m.id: m for m in session.scalars(select(Movie).where(Movie.id.in_(picked)))}
    return [by_id[mid] for mid in picked if mid in by_id]
