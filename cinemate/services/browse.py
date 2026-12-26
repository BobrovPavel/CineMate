"""The open catalogue: selections of the public set of movies by genre, year and country.

Only movies of the public set (``public_movies``) take part, so a selection never exposes a movie
whose own page is closed. Sorting by "liked by CineMate viewers" uses the ratings of one pool
(the language version) and needs ``CINEMATE_MIN_RATINGS`` ratings; movies without enough ratings
follow in popularity order.
"""

import logging
import math
import re
import threading
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime
from functools import cached_property

from sqlalchemy import Select, case, func, select
from sqlalchemy.orm import Session, sessionmaker

from cinemate.db.models import (
    ExternalRating,
    Genre,
    Keyword,
    Movie,
    MovieGenre,
    MovieKeyword,
    Rating,
    User,
)
from cinemate.services.public_movies import ORDER as POPULARITY_ORDER
from cinemate.services.public_movies import PublicLimit, as_limit, public_ids, public_limit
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
#: Weight of the set's mean rating in the weighted IMDb order: it counts as this many votes.
IMDB_PRIOR_VOTES = 25_000
#: z of the 95% Wilson interval for the share of likes.
WILSON_Z = 1.96
#: The bar of the random movie on the search page (``services.random_movie``).
RANDOM_MIN_IMDB = 7.0
RANDOM_MIN_VOTES = 5000
SORTS = ("liked", "popular", "new", "imdb")
TYPES = ("movie", "tv")
_COUNTRY = re.compile(r"^[A-Z]{2}$")
#: Most keywords linked from one movie page.
MAX_PAGE_KEYWORDS = 8
#: TMDB service keywords that tell a viewer nothing (lower case); they get no page and no link.
EXCLUDED_KEYWORDS = frozenset(
    {"aftercreditsstinger", "duringcreditsstinger", "midcreditsstinger", "post-credits scene"}
)


@dataclass(frozen=True)
class CatalogFilter:
    genre_id: int | None = None
    year: int | None = None
    decade: int | None = None  # first year of the decade: 2010 = 2010-2019
    country: str | None = None  # ISO 3166-1 alpha-2, upper case
    type: str | None = None  # "movie" or "tv"
    keyword_id: int | None = None  # TMDB keyword id


@dataclass(frozen=True)
class CatalogRow:
    movie: Movie
    like_percent: float | None  # share of likes in the pool, ``None`` below the minimum
    ratings_count: int


@dataclass(frozen=True)
class CatalogPage:
    total: int
    rows: list[CatalogRow]
    sort: str = "popular"  # the order applied (``liked`` falls back to ``popular``)
    sorts: tuple[str, ...] = ("popular", "new", "imdb")  # the orders worth offering here


def wilson_lower_bound(likes: int, total: int, z: float = WILSON_Z) -> float:
    """Lower bound of the Wilson interval for the share of likes: few ratings pull it down."""
    if total <= 0:
        return 0.0
    p = likes / total
    z2 = z * z
    centre = p + z2 / (2 * total)
    spread = z * math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)
    return (centre - spread) / (1 + z2 / total)


def weighted_imdb(rating: float, votes: int, mean: float, prior: int = IMDB_PRIOR_VOTES) -> float:
    """``(v*R + m*C) / (v + m)``: a rating with few votes stays close to the mean ``C``."""
    return (votes * rating + prior * mean) / (votes + prior)


def is_type(tmdb_type: str | None, wanted: str) -> bool:
    """Whether a movie of TMDB type ``tmdb_type`` belongs to the section ``wanted``: ``tv`` is a
    series, everything else (also an unknown type) is a film, as in the API output."""
    return (tmdb_type == "tv") == (wanted == "tv")


def valid_country(code: str) -> bool:
    return bool(_COUNTRY.fullmatch(code))


def _public_ids(limit: "int | PublicLimit") -> Select:
    """The ids of the public set: the top films and the top series, ranked apart."""
    return public_ids(limit)


@dataclass(frozen=True)
class _Entry:
    """One movie of the public set with everything a selection filters and sorts by."""

    id: int
    year: int | None
    countries: frozenset[str]
    genres: frozenset[int]
    type: str | None
    imdb: float | None  # IMDb rating with at least ``IMDB_MIN_VOTES`` votes
    imdb_votes: int = 0
    release_date: date | None = None
    keywords: frozenset[int] = frozenset()  # TMDB keyword ids without the excluded ones
    runtime: int | None = None  # minutes
    has_overview: frozenset[str] = frozenset()  # page languages the movie has a description in


@dataclass(frozen=True)
class CatalogSnapshot:
    """The public set in popularity order plus per-pool likes, computed once, not per request."""

    entries: tuple[_Entry, ...]  # position = popularity rank
    likes: dict[str, dict[int, tuple[int, int]]]  # pool -> movie id -> (likes, ratings)
    at: float = 0.0
    keyword_counts: dict[int, int] = field(default_factory=dict)  # keyword id -> public movies
    keyword_names: dict[int, str] = field(default_factory=dict)  # only the indexable keywords

    @cached_property
    def rank(self) -> dict[int, int]:
        """Movie id -> popularity rank, for membership tests without a query."""
        return {e.id: i for i, e in enumerate(self.entries)}

    @cached_property
    def random_pool(self) -> dict[str, tuple[_Entry, ...]]:
        """Page language -> the movies "Not sure what to watch?" may offer: IMDb 7+ from 5000
        votes and a description in that language (see ``random_movie``)."""
        good = [
            e
            for e in self.entries
            if e.imdb is not None and e.imdb >= RANDOM_MIN_IMDB and e.imdb_votes >= RANDOM_MIN_VOTES
        ]
        return {lang: tuple(e for e in good if lang in e.has_overview) for lang in ("en", "ru")}

    @cached_property
    def wilson(self) -> dict[str, dict[int, float]]:
        """Pool -> movie id -> Wilson lower bound of the like share, computed once per snapshot."""
        return {
            pool: {
                mid: wilson_lower_bound(n_likes, total) for mid, (n_likes, total) in rows.items()
            }
            for pool, rows in self.likes.items()
        }


def build_snapshot(
    session: Session, limit: int | PublicLimit, clock: float = 0.0
) -> CatalogSnapshot:
    """Read the public set of size ``limit`` and the likes of its movies, per pool."""
    ids = _public_ids(limit).subquery()
    rows = session.execute(
        select(
            Movie.id,
            Movie.year,
            Movie.countries,
            Movie.tmdb_type,
            Movie.release_date,
            Movie.runtime,
            func.length(func.trim(func.coalesce(Movie.overview, ""))) > 0,
            func.length(func.trim(func.coalesce(Movie.overview_ru, ""))) > 0,
        )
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
    excluded = set(
        session.scalars(select(Keyword.id).where(func.lower(Keyword.name).in_(EXCLUDED_KEYWORDS)))
    )
    keywords: dict[int, set[int]] = {}
    keyword_counts: Counter[int] = Counter()
    for movie_id, keyword_id in session.execute(
        select(MovieKeyword.movie_id, MovieKeyword.keyword_id).where(
            MovieKeyword.movie_id.in_(select(ids.c.id))
        )
    ):
        if keyword_id not in excluded:
            keywords.setdefault(movie_id, set()).add(keyword_id)
            keyword_counts[keyword_id] += 1
    indexable = [k for k, n in keyword_counts.items() if n >= MIN_INDEXABLE_MOVIES]
    keyword_names = (
        dict(
            session.execute(select(Keyword.id, Keyword.name).where(Keyword.id.in_(indexable))).all()
        )
        if indexable
        else {}
    )
    imdb = {
        movie_id: (value, int(votes or 0))
        for movie_id, value, votes in session.execute(
            select(ExternalRating.movie_id, ExternalRating.value, ExternalRating.votes).where(
                ExternalRating.source == "imdb",
                ExternalRating.votes >= IMDB_MIN_VOTES,
                ExternalRating.movie_id.in_(select(ids.c.id)),
            )
        ).all()
    }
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
            imdb=imdb[movie_id][0] if movie_id in imdb else None,
            imdb_votes=imdb[movie_id][1] if movie_id in imdb else 0,
            release_date=release_date,
            keywords=frozenset(keywords.get(movie_id, ())),
            runtime=runtime,
            has_overview=frozenset(lang for lang, ok in (("en", has_en), ("ru", has_ru)) if ok),
        )
        for movie_id, year, countries, tmdb_type, release_date, runtime, has_en, has_ru in rows
    )
    return CatalogSnapshot(
        entries,
        likes,
        clock,
        dict(keyword_counts),
        {k: name for k, name in keyword_names.items() if name},
    )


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

    def _build(self, limit: PublicLimit) -> CatalogSnapshot:
        with self._factory() as session:
            return build_snapshot(session, limit, self._clock())

    def _refresh(self, limit: PublicLimit) -> None:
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

    def get(self, limit: int | PublicLimit) -> CatalogSnapshot:
        limit = as_limit(limit)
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


def new_key(entry: _Entry, today: date) -> tuple:
    """Sort key of the ``new`` order: released newest first, no year, then not yet released."""
    when = entry.release_date
    year = when.year if when is not None else entry.year
    if year is None:
        return (1,)
    if (when is not None and when > today) or (when is None and year > today.year):
        return (2, year, when.toordinal() if when is not None else 0)  # soonest first
    # a year-only movie follows the dated movies of its year
    return (0, -year, when is None, -(when.toordinal() if when is not None else 0))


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
    if flt.keyword_id is not None and flt.keyword_id not in entry.keywords:
        return False
    return flt.type is None or is_type(entry.type, flt.type)


def query_catalog(
    session: Session,
    flt: CatalogFilter,
    *,
    pool: str,
    sort: str = "liked",
    page: int = 1,
    page_size: int = PAGE_SIZE,
    limit: int | PublicLimit | None = None,
    cache: CatalogCache | None = None,
    today: date | None = None,
) -> CatalogPage:
    """One page of the selection. ``sort``: ``liked`` (default), ``popular``, ``new``, ``imdb``.

    ``liked`` ranks by the lower Wilson bound of the share of likes; ``imdb`` by the weighted
    rating. When no movie of the selection has enough ratings in the pool, ``liked`` is not
    offered and is applied as ``popular`` (``CatalogPage.sort`` / ``sorts`` say what happened).
    ``new`` puts released movies first, newest date first (those with only a year follow the dated
    ones of that year), then movies with no year at all, and last those not released yet (date or
    year after ``today``, default the current UTC date).

    With ``cache`` the public set and likes come from its snapshot (no table scan); without it
    a fresh snapshot is read from ``session``.
    """
    if sort not in SORTS:
        raise ValueError(f"sort must be one of {', '.join(SORTS)}")
    if flt.country is not None and not valid_country(flt.country):
        raise ValueError("country must be an ISO 3166-1 alpha-2 code")
    page = max(page, 1)
    page_size = min(max(page_size, 1), MAX_PAGE_SIZE)
    limit = public_limit() if limit is None else as_limit(limit)
    if not limit:
        return CatalogPage(0, [])
    snap = cache.get(limit) if cache is not None else build_snapshot(session, limit)
    selected = [e for e in snap.entries if _matches(e, flt)]  # popularity order = rank
    likes = snap.likes.get(pool, {})
    scores = snap.wilson.get(pool, {})
    has_likes = any(e.id in likes for e in selected)
    sorts = ("liked", "popular", "new", "imdb") if has_likes else ("popular", "new", "imdb")
    if sort not in sorts:  # nothing to rank by: the order would just repeat "popular"
        sort = "popular"
    if sort == "liked":

        def key(e: _Entry):
            got = scores.get(e.id)
            return (1, 0.0) if got is None else (0, -got)

        selected.sort(key=key)  # stable: ties keep the popularity order
    elif sort == "new":
        now = today or datetime.now(UTC).date()
        selected.sort(key=lambda e: new_key(e, now))  # stable: ties keep the popularity order
    elif sort == "imdb":
        rated = [e.imdb for e in selected if e.imdb is not None]
        mean = sum(rated) / len(rated) if rated else 0.0

        def imdb_key(e: _Entry):
            if e.imdb is None:
                return (1, 0.0)
            return (0, -weighted_imdb(e.imdb, e.imdb_votes, mean))

        selected.sort(key=imdb_key)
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
    return CatalogPage(len(selected), rows, sort, sorts)


@dataclass(frozen=True)
class KeywordInfo:
    id: int
    name: str
    count: int  # public movies with the keyword
    indexable: bool


def keyword_info(session: Session, snap: CatalogSnapshot, keyword_id: int) -> KeywordInfo | None:
    """The keyword with its number of public movies; ``None`` when it is unknown, excluded or
    has no public movie (no page for it)."""
    count = snap.keyword_counts.get(keyword_id, 0)
    if count == 0:
        return None
    name = snap.keyword_names.get(keyword_id)
    if name is None:
        name = session.scalar(select(Keyword.name).where(Keyword.id == keyword_id))
    if not name:
        return None
    return KeywordInfo(keyword_id, name, count, count >= MIN_INDEXABLE_MOVIES)


def indexable_keywords(snap: CatalogSnapshot) -> list[tuple[int, str, int]]:
    """``(id, name, count)`` of the keywords with a page worth indexing, most movies first."""
    return sorted(
        (
            (k, name, snap.keyword_counts[k])
            for k, name in snap.keyword_names.items()
            if snap.keyword_counts.get(k, 0) >= MIN_INDEXABLE_MOVIES
        ),
        key=lambda item: (-item[2], item[1], item[0]),
    )


def movie_keywords(
    snap: CatalogSnapshot, movie_id: int, limit: int = MAX_PAGE_KEYWORDS
) -> list[tuple[int, str]]:
    """Up to ``limit`` indexable keywords of a public movie (the most common first)."""
    at = snap.rank.get(movie_id)
    if at is None:
        return []
    found = [
        (k, snap.keyword_names[k], snap.keyword_counts[k])
        for k in snap.entries[at].keywords
        if k in snap.keyword_names and snap.keyword_counts.get(k, 0) >= MIN_INDEXABLE_MOVIES
    ]
    found.sort(key=lambda item: (-item[2], item[1], item[0]))
    return [(k, name) for k, name, _ in found[:limit]]


@dataclass(frozen=True)
class Facets:
    """Counts of the public set by genre, year and country, and the pairs worth a page."""

    genres: list[tuple[Genre, int]]
    years: list[tuple[int, int]]
    countries: list[tuple[str, int]]
    genre_year: list[tuple[int, int, int]]  # (genre id, year, count) with count >= minimum
    genre_country: list[tuple[int, str, int]]


def facets(
    session: Session,
    limit: int | PublicLimit | None = None,
    cache: CatalogCache | None = None,
    type: str | None = None,
) -> Facets:
    """Counts over the public set; pairs are kept only from ``MIN_INDEXABLE_MOVIES`` movies.

    ``type`` (``movie`` or ``tv``) counts films and series apart: each section has its own genres,
    years and countries and its own threshold of indexing."""
    limit = public_limit() if limit is None else as_limit(limit)
    if not limit:
        return Facets([], [], [], [], [])
    snap = cache.get(limit) if cache is not None else build_snapshot(session, limit)
    entries = [e for e in snap.entries if type is None or is_type(e.type, type)]
    year_count = Counter(e.year for e in entries if e.year)
    country_count = Counter(c for e in entries for c in e.countries if valid_country(c))
    genre_count: Counter[int] = Counter()
    genre_year: Counter[tuple[int, int]] = Counter()
    genre_country: Counter[tuple[int, str]] = Counter()
    for e in entries:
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
    "EXCLUDED_KEYWORDS",
    "Facets",
    "KeywordInfo",
    "MAX_PAGE_KEYWORDS",
    "facets",
    "indexable_keywords",
    "keyword_info",
    "movie_keywords",
    "query_catalog",
    "valid_country",
]
