"""The open catalogue: selections of the public set of movies by genre, year and country.

Only movies of the public set (``public_movies``) take part, so a selection never exposes a movie
whose own page is closed. Sorting by "liked by CineMate viewers" uses the ratings of one pool
(the language version) and needs ``CINEMATE_MIN_RATINGS`` ratings; movies without enough ratings
follow in popularity order.
"""

import re
from collections import Counter
from dataclasses import dataclass

from sqlalchemy import Select, String, and_, case, cast, func, select
from sqlalchemy.orm import Session

from cinemate.db.models import ExternalRating, Genre, Movie, MovieGenre, Rating, User
from cinemate.services.public_movies import ORDER as POPULARITY_ORDER
from cinemate.services.public_movies import _eligible, public_limit
from cinemate.services.ratings import CINEMATE_MIN_RATINGS

#: A slice (genre, year, country or a pair) is indexed only with at least this many movies.
MIN_INDEXABLE_MOVIES = 20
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


def _conditions(flt: CatalogFilter, limit: int) -> list:
    conds = [Movie.id.in_(_public_ids(limit))]
    if flt.genre_id is not None:
        conds.append(
            Movie.id.in_(select(MovieGenre.movie_id).where(MovieGenre.genre_id == flt.genre_id))
        )
    if flt.year is not None:
        conds.append(Movie.year == flt.year)
    if flt.decade is not None:
        conds.append(and_(Movie.year >= flt.decade, Movie.year <= flt.decade + 9))
    if flt.country is not None:
        if not valid_country(flt.country):
            raise ValueError("country must be an ISO 3166-1 alpha-2 code")
        conds.append(cast(Movie.countries, String).like(f'%"{flt.country}"%'))
    if flt.type is not None:
        conds.append(Movie.tmdb_type == flt.type)
    return conds


def _likes(pool: str, minimum: int, scope):
    """Per movie of ``scope``: likes and number of ratings in the pool (at least ``minimum``)."""
    return (
        select(
            Rating.movie_id.label("movie_id"),
            func.sum(case((Rating.value == 1, 1), else_=0)).label("likes"),
            func.count().label("total"),
        )
        .join(User, User.id == Rating.user_id)
        .where(User.pool == pool, Rating.movie_id.in_(scope))
        .group_by(Rating.movie_id)
        .having(func.count() >= minimum)
        .subquery()
    )


def query_catalog(
    session: Session,
    flt: CatalogFilter,
    *,
    pool: str,
    sort: str = "liked",
    page: int = 1,
    page_size: int = PAGE_SIZE,
    limit: int | None = None,
) -> CatalogPage:
    """One page of the selection. ``sort``: ``liked`` (default), ``popular``, ``new``, ``imdb``."""
    if sort not in SORTS:
        raise ValueError(f"sort must be one of {', '.join(SORTS)}")
    page = max(page, 1)
    page_size = min(max(page_size, 1), MAX_PAGE_SIZE)
    limit = public_limit() if limit is None else limit
    if limit <= 0:
        return CatalogPage(0, [])
    conds = _conditions(flt, limit)
    total = session.scalar(select(func.count()).select_from(Movie).where(*conds)) or 0

    scope = select(Movie.id).where(*conds)
    agg = _likes(pool, CINEMATE_MIN_RATINGS, scope)
    stmt = (
        select(Movie, agg.c.likes, agg.c.total)
        .outerjoin(agg, agg.c.movie_id == Movie.id)
        .where(*conds)
    )
    if sort == "liked":
        order = [
            case((agg.c.total.is_(None), 1), else_=0).asc(),
            (agg.c.likes * 1.0 / agg.c.total).desc(),
            agg.c.total.desc(),
        ]
    elif sort == "new":
        order = [case((Movie.year.is_(None), 1), else_=0).asc(), Movie.year.desc()]
    elif sort == "imdb":
        imdb = (
            select(ExternalRating.movie_id.label("movie_id"), ExternalRating.value.label("value"))
            .where(ExternalRating.source == "imdb", ExternalRating.votes >= IMDB_MIN_VOTES)
            .subquery()
        )
        stmt = stmt.outerjoin(imdb, imdb.c.movie_id == Movie.id)
        order = [case((imdb.c.value.is_(None), 1), else_=0).asc(), imdb.c.value.desc()]
    else:
        order = []
    stmt = stmt.order_by(*order, *POPULARITY_ORDER).limit(page_size).offset((page - 1) * page_size)
    rows = [
        CatalogRow(
            movie=movie,
            like_percent=round(100 * likes / count, 1) if count else None,
            ratings_count=int(count or 0),
        )
        for movie, likes, count in session.execute(stmt)
    ]
    return CatalogPage(total, rows)


@dataclass(frozen=True)
class Facets:
    """Counts of the public set by genre, year and country, and the pairs worth a page."""

    genres: list[tuple[Genre, int]]
    years: list[tuple[int, int]]
    countries: list[tuple[str, int]]
    genre_year: list[tuple[int, int, int]]  # (genre id, year, count) with count >= minimum
    genre_country: list[tuple[int, str, int]]


def facets(session: Session, limit: int | None = None) -> Facets:
    """Counts over the public set; pairs are kept only from ``MIN_INDEXABLE_MOVIES`` movies."""
    limit = public_limit() if limit is None else limit
    if limit <= 0:
        return Facets([], [], [], [], [])
    ids = _public_ids(limit)
    movies = session.execute(select(Movie.id, Movie.year, Movie.countries).where(Movie.id.in_(ids)))
    info = {i: (year, list(countries or [])) for i, year, countries in movies}
    year_count = Counter(y for y, _ in info.values() if y)
    country_count = Counter(c for _, cs in info.values() for c in set(cs) if valid_country(c))
    genre_count: Counter[int] = Counter()
    genre_year: Counter[tuple[int, int]] = Counter()
    genre_country: Counter[tuple[int, str]] = Counter()
    for movie_id, genre_id in session.execute(
        select(MovieGenre.movie_id, MovieGenre.genre_id).where(MovieGenre.movie_id.in_(ids))
    ):
        year, countries = info[movie_id]
        genre_count[genre_id] += 1
        if year:
            genre_year[(genre_id, year)] += 1
        for code in set(countries):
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
