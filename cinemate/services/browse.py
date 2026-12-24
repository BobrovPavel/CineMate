"""The open catalogue: selections of the public set of movies by genre, year and country.

Only movies of the public set (``public_movies``) take part, so a selection never exposes a movie
whose own page is closed. Sorting by "liked by CineMate viewers" uses the ratings of one pool
(the language version) and needs ``CINEMATE_MIN_RATINGS`` ratings; movies without enough ratings
follow in popularity order.
"""

import logging
import re
import threading
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, replace
from functools import cached_property

from sqlalchemy import Select, case, func, select
from sqlalchemy.orm import Session, sessionmaker

from cinemate.db.models import ExternalRating, Genre, Movie, MovieGenre, Rating, User
from cinemate.services.public_movies import ORDER as POPULARITY_ORDER
from cinemate.services.public_movies import _eligible, public_limit
from cinemate.services.ratings import CINEMATE_MIN_RATINGS

log = logging.getLogger(__name__)

#: A slice (genre, year, country or a pair) is indexed only with at least this many movies.
MIN_INDEXABLE_MOVIES = 20
#: The snapshot of the public set is rebuilt in the background at most this often.
CATALOG_TTL_SECONDS = 3600
PAGE_SIZE = 24
MAX_PAGE_SIZE = 60
#: IMDb ratings with fewer votes do not rank a movie (a handful of fans would put it on top).
IMDB_MIN_VOTES = 1000
SORTS = ("liked", "popular", "new", "imdb")
TYPES = ("movie", "tv")
_COUNTRY = re.compile(r"^[A-Z]{2}$")


@dataclass(frozen=True)
class CatalogFilter:
    genre_id: int | None = None
    year: int | None = None
    decade: int | None = None  # first year of the decade: 2010 = 2010-2019
    country: str | None = None  # ISO 3166-1 alpha-2, upper case
    type: str | None = None  # "movie" or "tv"


@dataclass(frozen=True)
class CatalogRow:
    movie: Movie
    like_percent: float | None  # share of likes in the pool, ``None`` below the minimum
    ratings_count: int


@dataclass(frozen=True)
class CatalogPage:
    total: int
    rows: list[CatalogRow]


def valid_country(code: str) -> bool:
    return bool(_COUNTRY.fullmatch(code))


def _public_ids(limit: int) -> Select:
    return select(Movie.id).where(_eligible()).order_by(*POPULARITY_ORDER).limit(limit)


@dataclass(frozen=True)
class _Entry:
    """One movie of the public set with everything a selection filters and sorts by."""

    id: int
    year: int | None
    countries: frozenset[str]
    genres: frozenset[int]
    type: str | None
    imdb: float | None  # IMDb rating with at least ``IMDB_MIN_VOTES`` votes


@dataclass(frozen=True)
class CatalogSnapshot:
    """The public set in popularity order plus per-pool likes, computed once, not per request."""

    entries: tuple[_Entry, ...]  # position = popularity rank
    likes: dict[str, dict[int, tuple[int, int]]]  # pool -> movie id -> (likes, ratings)
    at: float = 0.0

    @cached_property
    def rank(self) -> dict[int, int]:
        """Movie id -> popularity rank, for membership tests without a query."""
        return {e.id: i for i, e in enumerate(self.entries)}


def build_snapshot(session: Session, limit: int, clock: float = 0.0) -> CatalogSnapshot:
    """Read the public set of size ``limit`` and the likes of its movies, per pool."""
    ids = _public_ids(limit).subquery()
    rows = session.execute(
        select(Movie.id, Movie.year, Movie.countries, Movie.tmdb_type)
        .where(Movie.id.in_(select(ids.c.id)))
        .order_by(*POPULARITY_ORDER)
    ).all()
    genres: dict[int, set[int]] = {}
    for movie_id, genre_id in session.execute(
        select(MovieGenre.movie_id, MovieGenre.genre_id).where(
            MovieGenre.movie_id.in_(select(ids.c.id))
        )
    ):
        genres.setdefault(movie_id, set()).add(genre_id)
    imdb = dict(
        session.execute(
            select(ExternalRating.movie_id, ExternalRating.value).where(
                ExternalRating.source == "imdb",
                ExternalRating.votes >= IMDB_MIN_VOTES,
                ExternalRating.movie_id.in_(select(ids.c.id)),
            )
        ).all()
    )
    likes: dict[str, dict[int, tuple[int, int]]] = {}
    for pool, movie_id, n_likes, total in session.execute(
        select(
            User.pool,
            Rating.movie_id,
            func.sum(case((Rating.value == 1, 1), else_=0)),
            func.count(),
        )
        .join(User, User.id == Rating.user_id)
        .where(Rating.movie_id.in_(select(ids.c.id)))
        .group_by(User.pool, Rating.movie_id)
        .having(func.count() >= CINEMATE_MIN_RATINGS)
    ):
        likes.setdefault(pool, {})[movie_id] = (int(n_likes), int(total))
    entries = tuple(
        _Entry(
            id=movie_id,
            year=year,
            countries=frozenset(countries or []),
            genres=frozenset(genres.get(movie_id, ())),
            type=tmdb_type,
            imdb=imdb.get(movie_id),
        )
        for movie_id, year, countries, tmdb_type in rows
    )
    return CatalogSnapshot(entries, likes, clock)


class CatalogCache:
    """Snapshots of the public set per ``limit``, refreshed at most once per ``ttl`` seconds.

    A request that finds an expired snapshot uses it and starts one background rebuild; only
    the very first request for a ``limit`` waits for the build.
    """

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        ttl: float = CATALOG_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._factory = session_factory
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._snapshots: dict[int, CatalogSnapshot] = {}
        self._refreshing: set[int] = set()
        self.thread: threading.Thread | None = None  # the last background rebuild

    def _build(self, limit: int) -> CatalogSnapshot:
        with self._factory() as session:
            return build_snapshot(session, limit, self._clock())

    def _refresh(self, limit: int) -> None:
        try:
            snap = self._build(limit)
            with self._lock:
                self._snapshots[limit] = snap
        except Exception:
            log.exception("catalogue snapshot rebuild failed; keeping the old one")
            with self._lock:  # back off for one ttl instead of retrying on every request
                old = self._snapshots.get(limit)
                if old is not None:
                    self._snapshots[limit] = replace(old, at=self._clock())
        finally:
            with self._lock:
                self._refreshing.discard(limit)

    def get(self, limit: int) -> CatalogSnapshot:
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

    def warm(self, limit: int | None = None) -> None:
        """Build the snapshot ahead of the first request (startup); errors are only logged."""
        try:
            self.get(public_limit() if limit is None else limit)
        except Exception:
            log.exception("catalogue snapshot warm-up failed")

    def invalidate(self) -> None:
        with self._lock:
            self._snapshots.clear()


def _matches(entry: _Entry, flt: CatalogFilter) -> bool:
    if flt.genre_id is not None and flt.genre_id not in entry.genres:
        return False
    if flt.year is not None and entry.year != flt.year:
        return False
    if flt.decade is not None and (
        entry.year is None or not flt.decade <= entry.year <= flt.decade + 9
    ):
        return False
    if flt.country is not None and flt.country not in entry.countries:
        return False
    return flt.type is None or entry.type == flt.type


def query_catalog(
    session: Session,
    flt: CatalogFilter,
    *,
    pool: str,
    sort: str = "liked",
    page: int = 1,
    page_size: int = PAGE_SIZE,
    limit: int | None = None,
    cache: CatalogCache | None = None,
) -> CatalogPage:
    """One page of the selection. ``sort``: ``liked`` (default), ``popular``, ``new``, ``imdb``.

    With ``cache`` the public set and likes come from its snapshot (no table scan); without it
    a fresh snapshot is read from ``session``.
    """
    if sort not in SORTS:
        raise ValueError(f"sort must be one of {', '.join(SORTS)}")
    if flt.country is not None and not valid_country(flt.country):
        raise ValueError("country must be an ISO 3166-1 alpha-2 code")
    page = max(page, 1)
    page_size = min(max(page_size, 1), MAX_PAGE_SIZE)
    limit = public_limit() if limit is None else limit
    if limit <= 0:
        return CatalogPage(0, [])
    snap = cache.get(limit) if cache is not None else build_snapshot(session, limit)
    selected = [e for e in snap.entries if _matches(e, flt)]  # popularity order = rank
    likes = snap.likes.get(pool, {})
    if sort == "liked":

        def key(e: _Entry):
            got = likes.get(e.id)
            return (1, 0.0, 0) if got is None else (0, -(got[0] * 1.0 / got[1]), -got[1])

        selected.sort(key=key)  # stable: ties keep the popularity order
    elif sort == "new":
        selected.sort(key=lambda e: (e.year is None, -(e.year or 0)))
    elif sort == "imdb":
        selected.sort(key=lambda e: (e.imdb is None, -(e.imdb or 0.0)))
    start = (page - 1) * page_size
    chosen = selected[start : start + page_size]
    movies = {
        m.id: m for m in session.scalars(select(Movie).where(Movie.id.in_([e.id for e in chosen])))
    }
    rows = []
    for e in chosen:
        if e.id not in movies:  # deleted since the snapshot was taken
            continue
        got = likes.get(e.id)
        rows.append(
            CatalogRow(
                movie=movies[e.id],
                like_percent=round(100 * got[0] / got[1], 1) if got else None,
                ratings_count=got[1] if got else 0,
            )
        )
    return CatalogPage(len(selected), rows)


@dataclass(frozen=True)
class Facets:
    """Counts of the public set by genre, year and country, and the pairs worth a page."""

    genres: list[tuple[Genre, int]]
    years: list[tuple[int, int]]
    countries: list[tuple[str, int]]
    genre_year: list[tuple[int, int, int]]  # (genre id, year, count) with count >= minimum
    genre_country: list[tuple[int, str, int]]


def facets(session: Session, limit: int | None = None, cache: CatalogCache | None = None) -> Facets:
    """Counts over the public set; pairs are kept only from ``MIN_INDEXABLE_MOVIES`` movies."""
    limit = public_limit() if limit is None else limit
    if limit <= 0:
        return Facets([], [], [], [], [])
    snap = cache.get(limit) if cache is not None else build_snapshot(session, limit)
    year_count = Counter(e.year for e in snap.entries if e.year)
    country_count = Counter(c for e in snap.entries for c in e.countries if valid_country(c))
    genre_count: Counter[int] = Counter()
    genre_year: Counter[tuple[int, int]] = Counter()
    genre_country: Counter[tuple[int, str]] = Counter()
    for e in snap.entries:
        for genre_id in e.genres:
            genre_count[genre_id] += 1
            if e.year:
                genre_year[(genre_id, e.year)] += 1
            for code in e.countries:
                if valid_country(code):
                    genre_country[(genre_id, code)] += 1
    names = {g.id: g for g in session.scalars(select(Genre).where(Genre.id.in_(genre_count)))}
    return Facets(
        genres=sorted(
            ((names[g], n) for g, n in genre_count.items() if g in names),
            key=lambda item: item[0].name_en,
        ),
        years=sorted(year_count.items(), reverse=True),
        countries=sorted(country_count.items(), key=lambda item: (-item[1], item[0])),
        genre_year=sorted(
            (g, y, n) for (g, y), n in genre_year.items() if n >= MIN_INDEXABLE_MOVIES
        ),
        genre_country=sorted(
            (g, c, n) for (g, c), n in genre_country.items() if n >= MIN_INDEXABLE_MOVIES
        ),
    )


__all__ = [
    "CATALOG_TTL_SECONDS",
    "CatalogCache",
    "CatalogSnapshot",
    "build_snapshot",
    "MIN_INDEXABLE_MOVIES",
    "PAGE_SIZE",
    "CatalogFilter",
    "CatalogPage",
    "CatalogRow",
    "Facets",
    "facets",
    "query_catalog",
    "valid_country",
]
