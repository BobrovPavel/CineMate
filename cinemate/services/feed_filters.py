"""Filters of the recommendation feed ("what to watch today") and the options offered for them.

A filter narrows the *candidates* of the recommender (see ``allowed`` in
:func:`cinemate.recommender.scoring.recommend`), not the finished feed, so a rare genre still
gets a full list. No web framework is used here; the session is only read from.
"""

import threading
from collections import OrderedDict
from dataclasses import dataclass
from typing import Literal

import numpy as np
from sqlalchemy import Select, or_, select
from sqlalchemy.orm import Session

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Genre, Movie, MovieGenre, Rating, SeenMark, User
from cinemate.recommender.matrix import RatingsMatrix
from cinemate.recommender.taste import GENRE, TYPE

MovieType = Literal["movie", "tv"]

# A genre or a type is offered only if the user still has at least this many movies in it.
MIN_OPTION_MOVIES = 10
# Marks that remove a movie from the feed (equal to ``recommendations.EXCLUDING_MARKS``).
_EXCLUDING_MARKS = ("watched", "not_interested", "want")


@dataclass(frozen=True)
class FeedFilters:
    """Optional narrowing of the feed; ``None`` means "no limit".

    ``type`` is ``movie`` (anything that is not a series) or ``tv``; ``genre`` is a genre id;
    ``max_runtime`` is in minutes and ``year_from`` is the first release year. A movie whose
    runtime or year is unknown never passes the filter on that field.
    """

    type: MovieType | None = None
    genre: int | None = None
    max_runtime: int | None = None
    year_from: int | None = None

    @property
    def active(self) -> bool:
        return any(v is not None for v in (self.type, self.genre, self.max_runtime, self.year_from))

    def encode(self) -> str | None:
        """Stable text of the chosen filters for the event log (``None`` without any)."""
        parts = [
            f"{name}={value}"
            for name, value in (
                ("type", self.type),
                ("genre", self.genre),
                ("max_runtime", self.max_runtime),
                ("year_from", self.year_from),
            )
            if value is not None
        ]
        return ";".join(parts) or None


def _matching_ids(filters: FeedFilters) -> Select[tuple[int]]:
    stmt = select(Movie.id)
    if filters.type == "tv":
        stmt = stmt.where(Movie.tmdb_type == "tv")
    elif filters.type == "movie":
        stmt = stmt.where(or_(Movie.tmdb_type.is_(None), Movie.tmdb_type != "tv"))
    if filters.genre is not None:
        stmt = stmt.where(
            Movie.id.in_(select(MovieGenre.movie_id).where(MovieGenre.genre_id == filters.genre))
        )
    if filters.max_runtime is not None:
        stmt = stmt.where(Movie.runtime.is_not(None), Movie.runtime <= filters.max_runtime)
    if filters.year_from is not None:
        stmt = stmt.where(Movie.year.is_not(None), Movie.year >= filters.year_from)
    return stmt


def allowed_mask(session: Session, data: RatingsMatrix, filters: FeedFilters) -> np.ndarray:
    """Boolean mask over the matrix columns: ``True`` for the movies passing ``filters``."""
    mask = np.zeros(len(data.movie_ids), dtype=bool)
    if not data.movie_ids:
        return mask
    ids = np.asarray(data.movie_ids)
    found = np.fromiter(session.scalars(_matching_ids(filters)), dtype=ids.dtype)
    if found.size:
        pos = np.minimum(np.searchsorted(ids, found), ids.size - 1)
        mask[pos[ids[pos] == found]] = True
    return mask


@dataclass(frozen=True)
class GenreOption:
    id: int
    name: str
    name_ru: str


@dataclass(frozen=True)
class FeedOptions:
    """Filter values worth offering to one user: genres and types with enough movies left."""

    genres: list[GenreOption]
    types: list[MovieType]


_columns_cache: OrderedDict[int, tuple[RatingsMatrix, dict[object, np.ndarray]]] = OrderedDict()
_columns_lock = threading.Lock()
_CACHE_SIZE = 4


def _columns_by_option(data: RatingsMatrix) -> dict[object, np.ndarray]:
    """Columns of each genre id and type (``"movie"`` / ``"tv"``), cached per loaded matrix."""
    with _columns_lock:
        hit = _columns_cache.get(id(data))
        if hit is not None and hit[0] is data:
            return hit[1]
    taste = data.taste
    lists: dict[object, list[int]] = {"movie": [], "tv": []}
    if taste is not None:
        for j, groups in enumerate(taste.groups):
            is_tv = False
            for group in groups:
                for kind, ident in group:
                    if kind == GENRE:
                        lists.setdefault(ident, []).append(j)
                    elif kind == TYPE and ident == "tv":
                        is_tv = True
            lists["tv" if is_tv else "movie"].append(j)
    columns = {key: np.asarray(cols, dtype=np.int64) for key, cols in lists.items()}
    with _columns_lock:
        _columns_cache[id(data)] = (data, columns)
        while len(_columns_cache) > _CACHE_SIZE:
            _columns_cache.popitem(last=False)
    return columns


def feed_options(session: Session, store: MatrixStore, user: User) -> FeedOptions:
    """Genres and types in which the user has at least ``MIN_OPTION_MOVIES`` movies to see.

    Movies the user rated or marked ``watched`` / ``not_interested`` / ``want`` do not count, and
    only movies of the user's pool matrix do: where a pool has hardly any rated series (the
    English one), the ``tv`` type is not offered.
    """
    data = store.get(user.pool)
    columns = _columns_by_option(data)
    gone = set(session.scalars(select(Rating.movie_id).where(Rating.user_id == user.id)))
    gone.update(
        session.scalars(
            select(SeenMark.movie_id).where(
                SeenMark.user_id == user.id, SeenMark.type.in_(_EXCLUDING_MARKS)
            )
        )
    )
    ids = np.asarray(data.movie_ids)
    gone_cols = np.flatnonzero(np.isin(ids, list(gone))) if gone and ids.size else np.empty(0, int)

    def left(key: object) -> int:
        cols = columns.get(key)
        if cols is None:
            return 0
        return int(cols.size - np.isin(cols, gone_cols).sum()) if gone_cols.size else int(cols.size)

    types: list[MovieType] = [t for t in ("movie", "tv") if left(t) >= MIN_OPTION_MOVIES]
    genres = [
        GenreOption(id=g.id, name=g.name_en, name_ru=g.name_ru)
        for g in session.scalars(select(Genre).order_by(Genre.name_en))
        if left(g.id) >= MIN_OPTION_MOVIES
    ]
    return FeedOptions(genres=genres, types=types)
