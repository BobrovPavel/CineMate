"""The snapshot-based catalogue gives exactly what the former per-request SQL gave (#408)."""

import itertools
import threading

import pytest
from sqlalchemy import String, and_, case, cast, func, select
from sqlalchemy.orm import Session

from cinemate.api.app import create_app
from cinemate.db.models import ExternalRating, Movie, MovieGenre, Rating, User
from cinemate.services.browse import (
    IMDB_MIN_VOTES,
    MAX_PAGE_SIZE,
    PAGE_SIZE,
    SORTS,
    CatalogCache,
    CatalogFilter,
    CatalogPage,
    CatalogRow,
    _public_ids,
    facets,
    query_catalog,
    valid_country,
    weighted_imdb,
    wilson_lower_bound,
)
from cinemate.services.public_movies import ORDER as POPULARITY_ORDER
from cinemate.services.public_movies import as_limit, public_limit
from cinemate.services.ratings import CINEMATE_MIN_RATINGS

# --- the former implementation, kept as the oracle ---------------------------------------------


def _conditions(flt: CatalogFilter, limit) -> list:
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


def reference_query(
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
    limit = public_limit() if limit is None else as_limit(limit)
    if not limit:
        return CatalogPage(0, [])
    conds = _conditions(flt, limit)
    total = session.scalar(select(func.count()).select_from(Movie).where(*conds)) or 0

    scope = select(Movie.id).where(*conds)
    agg = _likes(pool, CINEMATE_MIN_RATINGS, scope)
    if sort == "liked":
        has_likes = session.scalar(select(func.count()).select_from(agg)) or 0
        if not has_likes:
            sort = "popular"
    if sort == "new":
        order = [case((Movie.year.is_(None), 1), else_=0).asc(), Movie.year.desc()]
    else:
        order = []
    imdb = (
        select(
            ExternalRating.movie_id.label("movie_id"),
            ExternalRating.value.label("value"),
            ExternalRating.votes.label("votes"),
        )
        .where(ExternalRating.source == "imdb", ExternalRating.votes >= IMDB_MIN_VOTES)
        .subquery()
    )
    stmt = (
        select(Movie, agg.c.likes, agg.c.total, imdb.c.value, imdb.c.votes)
        .outerjoin(agg, agg.c.movie_id == Movie.id)
        .outerjoin(imdb, imdb.c.movie_id == Movie.id)
        .where(*conds)
        .order_by(*order, *POPULARITY_ORDER)
    )
    found = list(session.execute(stmt))  # liked / imdb orders are applied in Python below
    if sort == "liked":
        found.sort(key=lambda r: (1, 0.0) if r[2] is None else (0, -wilson_lower_bound(r[1], r[2])))
    elif sort == "imdb":
        rated = [r[3] for r in found if r[3] is not None]
        mean = sum(rated) / len(rated) if rated else 0.0
        found.sort(
            key=lambda r: (1, 0.0) if r[3] is None else (0, -weighted_imdb(r[3], r[4], mean))
        )
    start = (page - 1) * page_size
    rows = [
        CatalogRow(
            movie=movie,
            like_percent=round(100 * likes / count, 1) if count else None,
            ratings_count=int(count or 0),
        )
        for movie, likes, count, _, _ in found[start : start + page_size]
    ]
    return CatalogPage(total, rows)


def _seed(app):
    import random

    rnd = random.Random(7)
    countries = [["US"], ["FR"], ["KR", "US"], [], None]
    with app.state.session_factory() as s:
        for i in range(1, 90):
            s.add(
                Movie(
                    id=i,
                    tmdb_type="tv" if i % 7 == 0 else "movie",
                    tmdb_id=1000 + i,
                    title=f"M{i}",
                    poster_path=None if i % 11 == 0 else "/p.jpg",
                    overview="x",
                    tmdb_popularity=float(rnd.choice([1, 2, 3, 50, 90])),
                    popularity_score=float(rnd.choice([0, 1, 5])),
                    year=rnd.choice([None, 1994, 2005, 2015, 2019, 2020]),
                    countries=rnd.choice(countries),
                )
            )
        s.flush()
        for i in range(1, 90):
            for g in rnd.sample([18, 35, 28], rnd.randint(0, 3)):
                s.add(MovieGenre(movie_id=i, genre_id=g))
            if rnd.random() < 0.6:
                s.add(
                    ExternalRating(
                        movie_id=i,
                        source="imdb",
                        value=rnd.choice([5.5, 7.0, 7.0, 8.2]),
                        votes=rnd.choice([10, IMDB_MIN_VOTES, 5000]),
                    )
                )
        for pool in ("ru", "world"):
            users = [User(is_synthetic=True, pool=pool) for _ in range(16)]
            s.add_all(users)
            s.flush()
            for i in range(1, 90):
                n = rnd.choice([0, 3, CINEMATE_MIN_RATINGS, 13, 16])
                for u in users[:n]:
                    s.add(Rating(user_id=u.id, movie_id=i, value=rnd.choice([1, 1, -1])))
        s.commit()


@pytest.fixture
def app(monkeypatch):
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    _seed(app)
    return app


def _view(page):
    return page.total, [(r.movie.id, r.like_percent, r.ratings_count) for r in page.rows]


FILTERS = [
    CatalogFilter(),
    CatalogFilter(genre_id=35),
    CatalogFilter(genre_id=18, year=1994),
    CatalogFilter(decade=2010),
    CatalogFilter(decade=2000, genre_id=28),
    CatalogFilter(country="FR"),
    CatalogFilter(country="US", type="movie"),
    CatalogFilter(type="tv"),
    CatalogFilter(genre_id=35, country="KR", year=2020),
    CatalogFilter(genre_id=999),
]


@pytest.mark.parametrize("sort", SORTS)
def test_every_sort_and_filter_matches_the_sql_result(app, sort):
    cache = CatalogCache(app.state.session_factory)
    with app.state.session_factory() as s:
        for flt, pool, limit in itertools.product(FILTERS, ("ru", "world"), (50, 10000)):
            for page, size in ((1, PAGE_SIZE), (2, 10), (3, 7), (99, 5)):
                kw = {"pool": pool, "sort": sort, "page": page, "page_size": size, "limit": limit}
                want = _view(reference_query(s, flt, **kw))
                assert _view(query_catalog(s, flt, **kw)) == want
                assert _view(query_catalog(s, flt, cache=cache, **kw)) == want


def test_facets_match_between_cache_and_fresh_read(app):
    cache = CatalogCache(app.state.session_factory)
    with app.state.session_factory() as s:
        assert facets(s, 10000, cache=cache) == facets(s, 10000)
        assert facets(s, 30).genre_year == facets(s, 30, cache=cache).genre_year


def test_cache_does_not_read_ratings_again(app):
    cache = CatalogCache(app.state.session_factory)
    with app.state.session_factory() as s:
        before = _view(query_catalog(s, CatalogFilter(), pool="ru", cache=cache, limit=10000))
        s.add(
            Movie(
                id=500,
                tmdb_type="movie",
                tmdb_id=1,
                title="n",
                poster_path="/p",
                overview="x",
                tmdb_popularity=1e6,
                year=2020,
            )
        )
        s.commit()
        again = _view(query_catalog(s, CatalogFilter(), pool="ru", cache=cache, limit=10000))
        assert again == before  # served from the snapshot
        cache.invalidate()
        fresh = _view(query_catalog(s, CatalogFilter(), pool="ru", cache=cache, limit=10000))
        assert fresh[0] == before[0] + 1


def test_expired_snapshot_is_served_while_rebuilding(app):
    now = [0.0]
    cache = CatalogCache(app.state.session_factory, ttl=10, clock=lambda: now[0])
    first = cache.get(10000)
    now[0] = 11.0
    gate = threading.Event()
    real = cache._build

    def slow(limit):
        gate.wait(5)
        return real(limit)

    cache._build = slow
    assert cache.get(10000) is first  # does not wait for the rebuild
    assert cache.get(10000) is first  # and starts only one
    gate.set()
    cache.thread.join(5)
    assert cache.get(10000) is not first


def test_failed_rebuild_keeps_the_old_snapshot(app):
    now = [0.0]
    cache = CatalogCache(app.state.session_factory, ttl=10, clock=lambda: now[0])
    first = cache.get(10000)
    now[0] = 11.0

    def boom(limit):
        raise RuntimeError("db down")

    cache._build = boom
    assert cache.get(10000) is first
    cache.thread.join(5)
    assert cache.get(10000).entries == first.entries  # still served, backed off for a ttl


def test_api_catalog_uses_the_snapshot(app):
    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        body = client.get("/api/public/catalog?genre=35&sort=liked&lang=ru").json()
        with app.state.session_factory() as s:
            want = reference_query(s, CatalogFilter(genre_id=35), pool="ru", sort="liked")
        assert body["total"] == want.total
        assert [i["id"] for i in body["items"]] == [r.movie.id for r in want.rows]
        assert client.get("/api/public/catalog/facets").status_code == 200
        assert app.state.catalog_cache._snapshots
