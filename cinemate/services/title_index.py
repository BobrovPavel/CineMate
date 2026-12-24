"""Filtered search over the whole base (all movies and series with a TMDB pair), not only the
public set.

The catalogue snapshot (``browse``) keeps a Python object per movie and is sized for the public
set. This module keeps the same facts for every movie in compact ``numpy`` arrays (about 40 bytes
per movie, so 637 thousand movies take roughly 25 MB) in popularity order, and a request is a
few vectorised passes over them: no table scan, no Python loop per movie. The index is built once
and rebuilt in the background (:class:`TitleIndexCache`), as the catalogue snapshot is.

Without text a request lists the movies that have a poster and fit the filters, sorted like the
catalogue (``liked``, ``popular``, ``new``, ``imdb``; rules of ``browse``). With text the
candidates come from the title search (``search.local_match_ids``: exact title, title start, the
rest) and the filters narrow them; the order of the text search is kept.
"""

import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime

import numpy as np
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, sessionmaker

from cinemate.db.models import ExternalRating, Genre, Movie, MovieGenre, Rating, User
from cinemate.services.browse import (
    IMDB_MIN_VOTES,
    SORTS,
    CatalogFilter,
    valid_country,
    weighted_imdb,
    wilson_lower_bound,
)
from cinemate.services.ratings import CINEMATE_MIN_RATINGS
from cinemate.services.search import LOCAL_PAGE_SIZE, local_match_ids

log = logging.getLogger(__name__)

INDEX_TTL_SECONDS = 3600
#: Rows read from the database per round trip while building (bounds the build's memory).
BUILD_CHUNK = 50_000
#: Text matches taken from the title search before the filters narrow them.
TEXT_MATCH_CAP = 5000


def _empty(dtype) -> np.ndarray:
    return np.zeros(0, dtype=dtype)


@dataclass(frozen=True)
class TitleIndex:
    """Every movie with a TMDB pair, position = popularity rank (see ``public_movies.ORDER``)."""

    ids: np.ndarray  # int32 movie ids by position
    year: np.ndarray  # int16, 0 = unknown
    is_tv: np.ndarray  # bool
    has_poster: np.ndarray  # bool
    released: np.ndarray  # int32 ordinal of the release date, 0 = unknown
    released_year: np.ndarray  # int16 year of the release date, 0 = unknown
    imdb: np.ndarray  # float64, NaN = no rating with ``IMDB_MIN_VOTES`` votes
    imdb_votes: np.ndarray  # int32
    genres: dict[int, np.ndarray]  # genre id -> sorted positions
    countries: dict[str, np.ndarray]  # ISO code -> sorted positions
    wilson: dict[str, np.ndarray]  # pool -> float64 per position, NaN = too few ratings
    at: float = 0.0
    _facets: dict = field(default_factory=dict)  # type -> TitleFacets (counts, per index)
    _by_id: tuple[np.ndarray, np.ndarray] = field(
        default_factory=lambda: (_empty(np.int32), _empty(np.int32))
    )

    def __len__(self) -> int:
        return len(self.ids)

    def positions_of(self, movie_ids: list[int]) -> np.ndarray:
        """Positions of the given movie ids, in the order given; unknown ids are left out."""
        sorted_ids, order = self._by_id
        if not movie_ids or not len(sorted_ids):
            return _empty(np.int64)
        wanted = np.asarray(movie_ids, dtype=np.int64)
        at = np.minimum(np.searchsorted(sorted_ids, wanted), len(sorted_ids) - 1)
        return order[at[sorted_ids[at] == wanted]].astype(np.int64)

    def mask(self, flt: CatalogFilter, *, poster_only: bool = False) -> np.ndarray:
        """Boolean mask of the movies that fit ``flt`` (genre, year, decade, country, type)."""
        n = len(self)
        mask = np.ones(n, dtype=bool)
        if poster_only:
            mask &= self.has_poster
        if flt.genre_id is not None:
            mask &= _positions_mask(self.genres.get(flt.genre_id), n)
        if flt.country is not None:
            mask &= _positions_mask(self.countries.get(flt.country), n)
        if flt.year is not None:
            mask &= self.year == flt.year
        if flt.decade is not None:
            mask &= (self.year >= flt.decade) & (self.year <= flt.decade + 9) & (self.year > 0)
        if flt.type is not None:
            mask &= self.is_tv == (flt.type == "tv")
        return mask


def _positions_mask(positions: np.ndarray | None, n: int) -> np.ndarray:
    out = np.zeros(n, dtype=bool)
    if positions is not None:
        out[positions] = True
    return out


def build_index(session: Session, clock: float = 0.0) -> TitleIndex:
    """Read every movie with a TMDB pair, streaming in chunks so Python objects never pile up."""
    cols: dict[str, list[np.ndarray]] = {
        k: [] for k in ("id", "pop", "likes", "year", "tv", "poster", "released", "released_year")
    }
    code_rows: list[np.ndarray] = []  # read-order row of each (row, country) pair
    code_ids: list[np.ndarray] = []  # index into ``code_names``
    code_names: dict[str, int] = {}
    seen = 0
    stmt = (
        select(
            Movie.id,
            func.coalesce(Movie.tmdb_popularity, 0.0),
            func.coalesce(Movie.popularity_score, 0.0),
            Movie.year,
            Movie.tmdb_type,
            Movie.poster_path,
            Movie.release_date,
            Movie.countries,
        )
        .where(Movie.tmdb_id.is_not(None), Movie.tmdb_type.is_not(None))
        .execution_options(yield_per=BUILD_CHUNK)
    )
    for chunk in session.execute(stmt).partitions():
        cols["id"].append(np.fromiter((r[0] for r in chunk), np.int32, len(chunk)))
        cols["pop"].append(np.fromiter((r[1] for r in chunk), np.float64, len(chunk)))
        cols["likes"].append(np.fromiter((r[2] for r in chunk), np.float64, len(chunk)))
        cols["year"].append(np.fromiter((r[3] or 0 for r in chunk), np.int16, len(chunk)))
        cols["tv"].append(np.fromiter((r[4] == "tv" for r in chunk), np.bool_, len(chunk)))
        cols["poster"].append(np.fromiter((bool(r[5]) for r in chunk), np.bool_, len(chunk)))
        cols["released"].append(
            np.fromiter((r[6].toordinal() if r[6] else 0 for r in chunk), np.int32, len(chunk))
        )
        cols["released_year"].append(
            np.fromiter((r[6].year if r[6] else 0 for r in chunk), np.int16, len(chunk))
        )
        pairs = [
            (seen + i, code_names.setdefault(c, len(code_names)))
            for i, r in enumerate(chunk)
            for c in {c for c in (r[7] or []) if isinstance(c, str) and valid_country(c)}
        ]
        seen += len(chunk)
        code_rows.append(np.fromiter((p[0] for p in pairs), np.int32, len(pairs)))
        code_ids.append(np.fromiter((p[1] for p in pairs), np.int32, len(pairs)))
    if not cols["id"]:
        return TitleIndex(
            ids=_empty(np.int32),
            year=_empty(np.int16),
            is_tv=_empty(np.bool_),
            has_poster=_empty(np.bool_),
            released=_empty(np.int32),
            released_year=_empty(np.int16),
            imdb=_empty(np.float64),
            imdb_votes=_empty(np.int32),
            genres={},
            countries={},
            wilson={},
            at=clock,
        )
    ids = np.concatenate(cols["id"])
    # the popularity order of the public set: TMDB popularity, likes, then the id
    order = np.lexsort((ids, -np.concatenate(cols["likes"]), -np.concatenate(cols["pop"])))
    ids = ids[order]
    year = np.concatenate(cols["year"])[order]
    is_tv = np.concatenate(cols["tv"])[order]
    has_poster = np.concatenate(cols["poster"])[order]
    released = np.concatenate(cols["released"])[order]
    released_year = np.concatenate(cols["released_year"])[order]
    rank = np.empty(len(order), dtype=np.int32)  # row of the read order -> position
    rank[order] = np.arange(len(order), dtype=np.int32)
    by_id_order = np.argsort(ids, kind="stable").astype(np.int32)
    by_id = (ids[by_id_order], by_id_order)

    countries: dict[str, np.ndarray] = {}
    if code_rows:
        cpos = rank[np.concatenate(code_rows)]
        cid = np.concatenate(code_ids)
        for code, i in code_names.items():
            countries[code] = np.sort(cpos[cid == i]).astype(np.int32)
    del code_rows, code_ids

    def to_positions(movie_ids: np.ndarray) -> np.ndarray:
        sorted_ids, pos = by_id
        at = np.minimum(np.searchsorted(sorted_ids, movie_ids), len(sorted_ids) - 1)
        return np.where(sorted_ids[at] == movie_ids, pos[at], -1)

    genre_movies: list[np.ndarray] = []
    genre_ids: list[np.ndarray] = []
    for chunk in session.execute(
        select(MovieGenre.movie_id, MovieGenre.genre_id).execution_options(yield_per=BUILD_CHUNK)
    ).partitions():
        genre_movies.append(np.fromiter((r[0] for r in chunk), np.int32, len(chunk)))
        genre_ids.append(np.fromiter((r[1] for r in chunk), np.int32, len(chunk)))
    genres: dict[int, np.ndarray] = {}
    if genre_movies:
        gpos = to_positions(np.concatenate(genre_movies))
        gid = np.concatenate(genre_ids)
        known = gpos >= 0
        gpos, gid = gpos[known], gid[known]
        for g in np.unique(gid):
            genres[int(g)] = np.sort(gpos[gid == g]).astype(np.int32)

    imdb = np.full(len(ids), np.nan, dtype=np.float64)
    imdb_votes = np.zeros(len(ids), dtype=np.int32)
    for chunk in session.execute(
        select(ExternalRating.movie_id, ExternalRating.value, ExternalRating.votes)
        .where(ExternalRating.source == "imdb", ExternalRating.votes >= IMDB_MIN_VOTES)
        .execution_options(yield_per=BUILD_CHUNK)
    ).partitions():
        pos = to_positions(np.fromiter((r[0] for r in chunk), np.int32, len(chunk)))
        known = pos >= 0
        imdb[pos[known]] = np.fromiter((r[1] for r in chunk), np.float64, len(chunk))[known]
        imdb_votes[pos[known]] = np.fromiter((r[2] or 0 for r in chunk), np.int32, len(chunk))[
            known
        ]

    wilson: dict[str, np.ndarray] = {}
    for chunk in session.execute(
        select(
            User.pool,
            Rating.movie_id,
            func.sum(case((Rating.value == 1, 1), else_=0)),
            func.count(),
        )
        .join(User, User.id == Rating.user_id)
        .group_by(User.pool, Rating.movie_id)
        .having(func.count() >= CINEMATE_MIN_RATINGS)
        .execution_options(yield_per=BUILD_CHUNK)
    ).partitions():
        pos = to_positions(np.fromiter((r[1] for r in chunk), np.int32, len(chunk)))
        for row, p in zip(chunk, pos, strict=True):
            if p >= 0:
                scores = wilson.setdefault(row[0], np.full(len(ids), np.nan, dtype=np.float64))
                scores[p] = wilson_lower_bound(int(row[2]), int(row[3]))
    return TitleIndex(
        ids=ids,
        year=year,
        is_tv=is_tv,
        has_poster=has_poster,
        released=released,
        released_year=released_year,
        imdb=imdb,
        imdb_votes=imdb_votes,
        genres=genres,
        countries=countries,
        wilson=wilson,
        at=clock,
        _by_id=by_id,
    )


class TitleIndexCache:
    """The index, rebuilt in the background at most once per ``ttl`` seconds.

    A request that finds an expired index uses it and starts one rebuild; only the very first
    request waits for the build.
    """

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        ttl: float = INDEX_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._factory = session_factory
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._build_lock = threading.Lock()
        self._index: TitleIndex | None = None
        self._refreshing = False
        self.thread: threading.Thread | None = None

    def _build(self) -> TitleIndex:
        with self._factory() as session:
            return build_index(session, self._clock())

    def _refresh(self) -> None:
        try:
            fresh = self._build()
            with self._lock:
                self._index = fresh
        except Exception:
            log.exception("title index rebuild failed; keeping the old one")
            with self._lock:  # back off for one ttl
                if self._index is not None:
                    self._index = replace(self._index, at=self._clock())
        finally:
            with self._lock:
                self._refreshing = False

    def get(self) -> TitleIndex:
        with self._lock:
            index = self._index
            if index is not None and self._clock() - index.at < self._ttl:
                return index
            if index is not None:
                if not self._refreshing:
                    self._refreshing = True
                    self.thread = threading.Thread(target=self._refresh, daemon=True)
                    self.thread.start()
                return index
        with self._build_lock:  # concurrent first requests build once
            with self._lock:
                if self._index is not None:
                    return self._index
            fresh = self._build()
            with self._lock:
                self._index = fresh
            return fresh

    def warm(self) -> None:
        try:
            self.get()
        except Exception:
            log.exception("title index warm-up failed")

    def invalidate(self) -> None:
        with self._lock:
            self._index = None


@dataclass(frozen=True)
class TitlesPage:
    total: int
    movie_ids: list[int]  # the requested page, in display order
    sort: str  # the order applied: one of ``SORTS`` or ``relevance`` (text search)
    sorts: tuple[str, ...]


def _new_order(index: TitleIndex, pos: np.ndarray, today: date) -> np.ndarray:
    """Positions ``pos`` (popularity order) in the ``new`` order of ``browse.new_key``."""
    ordinal = index.released[pos].astype(np.int64)
    year = index.year[pos].astype(np.int64)
    dated = ordinal > 0
    eff_year = np.where(dated, index.released_year[pos].astype(np.int64), year)
    none = eff_year == 0
    future = ~none & np.where(dated, ordinal > today.toordinal(), eff_year > today.year)
    cat = np.where(none, 1, np.where(future, 2, 0))
    k1 = np.where(cat == 0, -eff_year, np.where(cat == 2, eff_year, 0))
    k2 = np.where(cat == 0, ~dated, np.where(cat == 2, ordinal, 0)).astype(np.int64)
    k3 = np.where(cat == 0, -ordinal, 0)
    return pos[np.lexsort((k3, k2, k1, cat))]  # lexsort is stable: ties keep popularity order


def search_titles(
    session: Session,
    index: TitleIndex,
    flt: CatalogFilter,
    *,
    text: str = "",
    pool: str,
    sort: str = "popular",
    page: int = 1,
    page_size: int = LOCAL_PAGE_SIZE,
    today: date | None = None,
) -> TitlesPage:
    """One page of the movies that fit ``flt`` (and ``text``, when given).

    ``ValueError`` for an unknown sort or a malformed country. ``liked`` falls back to
    ``popular`` when nothing selected has enough ratings in ``pool`` (``sorts`` lists the orders
    worth offering), as in the catalogue.
    """
    if sort not in SORTS:
        raise ValueError(f"sort must be one of {', '.join(SORTS)}")
    if flt.country is not None and not valid_country(flt.country):
        raise ValueError("country must be an ISO 3166-1 alpha-2 code")
    page = max(page, 1)
    start = (page - 1) * page_size
    if text.strip():
        found = index.positions_of(local_match_ids(session, text, TEXT_MATCH_CAP))
        keep = index.mask(flt)[found]
        chosen = found[keep]  # the order of the title search
        applied, sorts = "relevance", ()
    else:
        pos = np.flatnonzero(index.mask(flt, poster_only=True))  # popularity order
        scores = index.wilson.get(pool)
        has_likes = scores is not None and bool(len(pos)) and not np.isnan(scores[pos]).all()
        sorts = ("liked", "popular", "new", "imdb") if has_likes else ("popular", "new", "imdb")
        applied = sort if sort in sorts else "popular"
        if applied == "liked" and scores is not None:
            s = scores[pos]
            chosen = pos[np.lexsort((np.where(np.isnan(s), 0.0, -s), np.isnan(s)))]
        elif applied == "new":
            chosen = _new_order(index, pos, today or datetime.now(UTC).date())
        elif applied == "imdb":
            chosen = _imdb_order(index, pos)
        else:
            chosen = pos
    ids = [int(i) for i in index.ids[chosen[start : start + page_size]]]
    return TitlesPage(len(chosen), ids, applied, sorts)


def _imdb_order(index: TitleIndex, pos: np.ndarray) -> np.ndarray:
    rating = index.imdb[pos].astype(np.float64)
    rated = ~np.isnan(rating)
    mean = float(rating[rated].mean()) if rated.any() else 0.0
    votes = index.imdb_votes[pos].astype(np.float64)
    score = np.where(rated, weighted_imdb(np.where(rated, rating, 0.0), votes, mean), 0.0)
    return pos[np.lexsort((-score, ~rated))]


@dataclass(frozen=True)
class TitleFacets:
    genres: list[tuple[Genre, int]]
    years: list[tuple[int, int]]
    countries: list[tuple[str, int]]


def title_facets(session: Session, index: TitleIndex, type: str | None = None) -> TitleFacets:
    """Counts by genre, year and country over the whole base (the movies with a poster, which the
    searches without text list); ``type`` counts films or series apart."""
    cached = index._facets.get(type)
    if cached is not None:
        return TitleFacets(_named(session, cached[0]), cached[1], cached[2])
    mask = index.mask(CatalogFilter(type=type), poster_only=True)
    values, counts = np.unique(index.year[mask & (index.year > 0)], return_counts=True)
    years = sorted(zip(values.tolist(), counts.tolist(), strict=True), reverse=True)
    genre_count = {g: int(mask[p].sum()) for g, p in index.genres.items()}
    country_count = {c: int(mask[p].sum()) for c, p in index.countries.items()}
    countries = sorted(
        ((c, n) for c, n in country_count.items() if n), key=lambda item: (-item[1], item[0])
    )
    genre_count = {g: n for g, n in genre_count.items() if n}
    index._facets[type] = (genre_count, years, countries)
    return TitleFacets(_named(session, genre_count), years, countries)


def _named(session: Session, genre_count: dict[int, int]) -> list[tuple[Genre, int]]:
    names = {g.id: g for g in session.scalars(select(Genre).where(Genre.id.in_(list(genre_count))))}
    return sorted(
        ((names[g], n) for g, n in genre_count.items() if g in names),
        key=lambda item: item[0].name_en,
    )
