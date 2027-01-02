"""Open (no session) data for the server-rendered movie page and the sitemap."""

import math
import time
from collections import Counter
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.api.deps import (
    get_catalog_cache,
    get_db_session,
    get_matrix_store,
    get_people_cache,
    get_public_set,
    get_similar_cache,
    get_similar_sitemap,
    language_from_request,
)
from cinemate.api.routes import (
    NO_GENRES,
    _credits,
    _genre_names,
    _titles,
    franchise_out,
    random_card,
)
from cinemate.api.schemas import (
    CatalogFacetsOut,
    CatalogGenreOut,
    CatalogItemOut,
    CatalogKeywordOut,
    CatalogOverviewOut,
    CatalogPageOut,
    OverviewGenreOut,
    OverviewPosterOut,
    OverviewShelfOut,
    PublicCinemate,
    PublicKeyword,
    PublicKeywordSitemapItem,
    PublicMovieOut,
    PublicNamesOut,
    PublicPerson,
    PublicPersonMovie,
    PublicPersonOut,
    PublicPersonSitemapItem,
    PublicRandomOut,
    PublicSimilarItem,
    PublicSimilarPageOut,
    PublicSitemapItem,
    RandomPagesOut,
    RandomTopOut,
    RatingSourceOut,
    SimilarMovieOut,
    WatchOut,
    WatchServiceOut,
)
from cinemate.db.details import certification_for
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Genre, Movie, MovieExternalId, Person
from cinemate.services.browse import (
    MIN_INDEXABLE_MOVIES,
    PAGE_SIZE,
    CatalogCache,
    CatalogFilter,
    CatalogRow,
    facets,
    indexable_keywords,
    is_type,
    keyword_info,
    movie_keywords,
    query_catalog,
    valid_country,
)
from cinemate.services.catalog_overview import catalog_overview
from cinemate.services.franchise import franchise_of
from cinemate.services.localized import pick_text
from cinemate.services.people import PeopleCache, PersonMovie, filmography, is_indexable
from cinemate.services.public_movies import (
    SITEMAP_MAX,
    PublicSetCache,
    is_public,
    public_limit,
)
from cinemate.services.random_movie import (
    RANDOM_MIN_GENRE,
    RandomFilter,
    eligible,
    fits,
    pick_random,
)
from cinemate.services.ratings import card_ratings, cinemate_rating, movie_ratings
from cinemate.services.similar import SimilarCache
from cinemate.services.similar_pages import (
    SimilarSitemapCache,
    has_similar_page,
    similar_min_items,
)
from cinemate.services.users import pool_for_language
from cinemate.services.watch import SOURCE as WATCH_SOURCE
from cinemate.services.watch import normalize_country, watch_options

router = APIRouter(prefix="/api/public")

PUBLIC_CAST = 10


RANDOM_TOP = 12


@router.get("/random", response_model=PublicRandomOut)
def public_random(
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
    lang: Literal["en", "ru"] | None = None,
    type: Annotated[Literal["movie", "tv"] | None, Query()] = None,
    genre: Annotated[int | None, Query(ge=1)] = None,
) -> PublicRandomOut:
    """Data of the open ``/random`` page, the same for every visitor (no session is read).

    ``movie`` is one random good movie of the pool of "Not sure what to watch?" (the page
    caches it for an hour), ``total`` the size of the pool and ``top`` its ``RANDOM_TOP``
    best-known movies in popularity order. ``type`` and ``genre`` narrow the pool for the pages
    ``/random/series`` and ``/random/<genre>``; a genre with fewer than ``RANDOM_MIN_GENRE``
    films in the pool has no page and answers 404."""
    language = lang or language_from_request(request)
    limit = public_limit()
    if not limit:
        if genre is not None:
            raise HTTPException(status_code=404, detail="No random page for this genre")
        return PublicRandomOut(movie=None, total=0, top=[])
    snapshot = catalog.get(limit)
    flt = RandomFilter(type=type, genre=genre)
    pool = [e for e in eligible(snapshot, language) if fits(e, flt)]
    if genre is not None:
        # Whether the page exists does not depend on the language (as in ``/random/pages``).
        en_pool = pool if language == "en" else eligible(snapshot, "en")
        if sum(1 for e in en_pool if fits(e, flt)) < RANDOM_MIN_GENRE:
            raise HTTPException(status_code=404, detail="No random page for this genre")
    pick = pick_random(snapshot, language, flt)
    movie = session.get(Movie, pick.movie_id) if pick.movie_id else None
    card = (
        random_card(session, movie, language) if movie is not None and movie.poster_path else None
    )
    by_id = {
        m.id: m
        for m in session.scalars(
            select(Movie).where(Movie.id.in_([e.id for e in pool[:RANDOM_TOP]]))
        )
    }
    top = []
    for entry in pool[:RANDOM_TOP]:
        item = by_id.get(entry.id)
        if item is None:
            continue
        title, _ = _titles(item, language)
        top.append(
            RandomTopOut(
                id=item.id,
                type="tv" if item.tmdb_type == "tv" else "movie",
                title=title,
                title_en=item.title,
                original_title=item.original_title,
                year=item.year,
            )
        )
    return PublicRandomOut(movie=card, total=len(pool), top=top)


@router.get("/random/pages", response_model=RandomPagesOut)
def public_random_pages(
    session: Annotated[Session, Depends(get_db_session)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
) -> RandomPagesOut:
    """The pages ``/random/series`` and ``/random/<genre>`` that exist: how many series the
    English pool holds and the film genres with at least ``RANDOM_MIN_GENRE`` films in it (the
    sitemap and the links between the pages read this)."""
    limit = public_limit()
    if not limit:
        return RandomPagesOut(series=0, genres=[])
    pool = eligible(catalog.get(limit), "en")
    counts: Counter[int] = Counter()
    series = 0
    for entry in pool:
        if is_type(entry.type, "tv"):
            series += 1
        else:
            counts.update(entry.genres)
    wanted = [g for g, n in counts.items() if n >= RANDOM_MIN_GENRE]
    names = {g.id: g for g in session.scalars(select(Genre).where(Genre.id.in_(wanted)))}
    genres = [
        CatalogGenreOut(id=g, name_en=names[g].name_en, name_ru=names[g].name_ru, count=counts[g])
        for g in sorted(wanted, key=lambda g: (-counts[g], g))
        if g in names
    ]
    return RandomPagesOut(series=series, genres=genres)


@router.get("/movies/{movie_id}", response_model=PublicMovieOut)
def public_movie(
    request: Request,
    movie_id: int,
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
    cache: Annotated[SimilarCache, Depends(get_similar_cache)],
    public_set: Annotated[PublicSetCache, Depends(get_public_set)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
    lang: Literal["en", "ru"] | None = None,
) -> PublicMovieOut:
    """Movie data for the open page, from the point of view of the language version ``lang``
    (default: the request language). ``public`` says whether the page belongs to the indexed set.
    The Kinopoisk rating is returned only for ``ru``. ``404`` for an unknown id."""
    movie = session.get(Movie, movie_id)
    if movie is None:
        raise HTTPException(status_code=404, detail="movie not found")
    language = lang or language_from_request(request)
    pool = pool_for_language(language)
    genres = _genre_names(session, [movie.id]).get(movie.id, NO_GENRES)
    primary, second = _titles(movie, language)
    overview, overview_lang = pick_text(movie.overview, movie.overview_ru, language)
    tagline, tagline_lang = pick_text(movie.tagline, movie.tagline_ru, language)
    credits = _credits(session, movie.id)
    own = cinemate_rating(session, movie.id, pool)
    ratings = [
        RatingSourceOut(**vars(r))
        for r in movie_ratings(session, movie, pool, language, own=own)
        if r.source != "kinopoisk" or language == "ru"
    ]
    similar = cache.get(store, pool, movie.id)
    by_id = {
        m.id: m
        for m in session.scalars(
            select(Movie).where(Movie.id.in_([i.movie_id for i in similar.items]))
        )
    }
    wikidata = session.scalar(
        select(MovieExternalId.external_id)
        .where(MovieExternalId.movie_id == movie.id, MovieExternalId.source == "wikidata")
        .order_by(MovieExternalId.external_id)
    )
    limit = public_limit()
    franchise = (
        franchise_of(session, catalog.get(limit), movie, language)
        if movie.collection_id is not None and bool(limit)
        else None
    )
    keywords = (
        movie_keywords(catalog.get(limit), movie.id) if language == "en" and bool(limit) else []
    )
    return PublicMovieOut(
        id=movie.id,
        public=is_public(session, movie, limit, public_set),
        lang=language,  # type: ignore[arg-type]
        type="tv" if movie.tmdb_type == "tv" else "movie",
        title=primary,
        second_title=second,
        title_en=movie.title,
        original_title=movie.original_title,
        year=movie.year,
        genres=genres[1] if language == "ru" and genres[1] else genres[0],
        runtime=movie.runtime,
        countries=list(movie.countries or []),
        directors=[PublicPerson(id=p.id, name=p.name) for p in credits["directors"]],
        cast=[
            PublicPerson(id=p.id, name=p.name, profile_path=p.profile_path or None)
            for p in credits["cast"][:PUBLIC_CAST]
        ],
        poster_path=movie.poster_path,
        overview=overview,
        overview_lang=overview_lang,
        tagline=tagline,
        tagline_lang=tagline_lang,
        ratings=ratings,
        cinemate=PublicCinemate(like_percent=own[0], ratings_count=own[1]) if own else None,
        imdb_id=movie.imdb_id,
        tmdb_url=(
            f"https://www.themoviedb.org/{movie.tmdb_type}/{movie.tmdb_id}"
            if movie.tmdb_id and movie.tmdb_type
            else None
        ),
        wikidata_id=wikidata,
        updated_at=movie.details_fetched_at or movie.tmdb_fetched_at,
        similar_page=has_similar_page(session, store, cache, movie, public_set),
        certification=certification_for(movie, language),
        franchise=franchise_out(franchise, movie.id, language),
        keywords=[PublicKeyword(id=k, name=name) for k, name in keywords],
        similar_liked_by=similar.liked_by,
        similar=[
            SimilarMovieOut(
                movie_id=i.movie_id,
                title=by_id[i.movie_id].title,
                title_ru=by_id[i.movie_id].title_ru,
                year=by_id[i.movie_id].year,
                poster_path=by_id[i.movie_id].poster_path,
                percent=round(i.share * 100),
                viewers=i.support,
            )
            for i in similar.items
            if i.movie_id in by_id
        ],
    )


@router.get("/movies/{movie_id}/similar-page", response_model=PublicSimilarPageOut)
def public_similar_page(
    request: Request,
    movie_id: int,
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
    cache: Annotated[SimilarCache, Depends(get_similar_cache)],
    public_set: Annotated[PublicSetCache, Depends(get_public_set)],
    lang: Literal["en", "ru"] | None = None,
) -> PublicSimilarPageOut:
    """Data of the «Movies like X» page: 10–20 movies liked by the viewers who liked X, with the
    share of them. ``404`` when the movie has no such page (unknown, outside the set of pages or
    with too little data). The Kinopoisk rating is returned only for ``ru``."""
    movie = session.get(Movie, movie_id)
    if movie is None or not has_similar_page(session, store, cache, movie, public_set):
        raise HTTPException(status_code=404, detail="page not found")
    language = lang or language_from_request(request)
    similar = cache.get(store, pool_for_language(language), movie.id)
    by_id = {
        m.id: m
        for m in session.scalars(
            select(Movie).where(Movie.id.in_([i.movie_id for i in similar.items]))
        )
    }
    found = [i for i in similar.items if i.movie_id in by_id]
    ratings = card_ratings(session, [by_id[i.movie_id] for i in found], language)
    items = []
    for i in found:
        other = by_id[i.movie_id]
        items.append(
            PublicSimilarItem(
                id=other.id,
                type="tv" if other.tmdb_type == "tv" else "movie",
                title=_titles(other, language)[0],
                title_en=other.title,
                original_title=other.original_title,
                year=other.year,
                poster_path=other.poster_path,
                percent=round(i.share * 100),
                viewers=i.support,
                ratings=[
                    RatingSourceOut(**vars(r))
                    for r in ratings.get(other.id, [])
                    if r.source != "kinopoisk" or language == "ru"
                ],
                similar_page=has_similar_page(session, store, cache, other, public_set),
            )
        )
    if len(items) < similar_min_items():
        raise HTTPException(status_code=404, detail="page not found")
    return PublicSimilarPageOut(
        id=movie.id,
        lang=language,  # type: ignore[arg-type]
        type="tv" if movie.tmdb_type == "tv" else "movie",
        title=_titles(movie, language)[0],
        title_en=movie.title,
        original_title=movie.original_title,
        year=movie.year,
        liked_by=similar.liked_by,
        items=items,
    )


@router.get("/movies/{movie_id}/names", response_model=PublicNamesOut)
def public_movie_names(
    movie_id: int,
    session: Annotated[Session, Depends(get_db_session)],
    public_set: Annotated[PublicSetCache, Depends(get_public_set)],
) -> PublicNamesOut:
    """The titles the address slug is built from and whether the page is public (cheap: used by
    the redirect to the right address and by the IndexNow ping). ``404`` for an unknown id."""
    movie = session.get(Movie, movie_id)
    if movie is None:
        raise HTTPException(status_code=404, detail="movie not found")
    return PublicNamesOut(
        id=movie.id,
        public=is_public(session, movie, public_limit(), public_set),
        title=movie.title,
        original_title=movie.original_title,
    )


@router.get("/movies/{movie_id}/watch", response_model=WatchOut)
def public_movie_watch(
    movie_id: int,
    session: Annotated[Session, Depends(get_db_session)],
    country: Annotated[str, Query(description="ISO 3166-1 alpha-2, e.g. US")] = "US",
) -> WatchOut:
    """Where to watch the movie in ``country``: services by kind of access (subscription, free,
    with ads, rent, buy), the movie's page on TMDB and when the data was checked; ``source`` is
    JustWatch (TMDB's condition: name it next to the data). No data gives empty lists.
    ``422`` for an unknown country, ``404`` for an unknown movie."""
    code = normalize_country(country)
    if code is None:
        raise HTTPException(status_code=422, detail="unknown country")
    movie = session.get(Movie, movie_id)
    if movie is None:
        raise HTTPException(status_code=404, detail="movie not found")
    options = watch_options(session, movie, code)
    out = {
        kind: [WatchServiceOut(id=s.id, name=s.name, logo_path=s.logo_path) for s in services]
        for kind, services in options.kinds.items()
    }
    return WatchOut(
        country=options.country,
        source=WATCH_SOURCE,
        link=options.link,
        checked_at=options.checked_at,
        **out,
    )


@router.get("/sitemap/movies", response_model=list[PublicSitemapItem])
def sitemap_movies(
    public_set: Annotated[PublicSetCache, Depends(get_public_set)],
    limit: Annotated[int, Query(ge=1, le=SITEMAP_MAX)] = SITEMAP_MAX,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[PublicSitemapItem]:
    """The public set (most popular first) for the sitemap: ids and titles to build addresses.
    At most ``SITEMAP_MAX`` per call; page with ``offset`` until a short page. Served from the
    public-set cache (refreshed hourly)."""
    return [
        PublicSitemapItem(
            id=m.id, title=m.title, original_title=m.original_title, lastmod=m.lastmod
        )
        for m in public_set.sitemap(limit, public_limit(), offset)
    ]


@router.get("/sitemap/similar", response_model=list[PublicSitemapItem])
def sitemap_similar(
    similar: Annotated[SimilarSitemapCache, Depends(get_similar_sitemap)],
) -> list[PublicSitemapItem]:
    """Movies that have a «Movies like X» page (most popular first), for the sitemap. Served from
    a list built at startup and rebuilt in the background at most hourly: it asks the
    similar-taste data for every candidate."""
    return [
        PublicSitemapItem(
            id=e.id, title=e.title, original_title=e.original_title, lastmod=e.lastmod
        )
        for e in similar.sitemap()
    ]


FACETS_TTL_SECONDS = 600
OVERVIEW_TTL_SECONDS = 600
HIGHLIGHTS = 3


def _catalog_items(session: Session, rows: list[CatalogRow], language: str) -> list[CatalogItemOut]:
    ratings = card_ratings(session, [r.movie for r in rows], language)
    items = []
    for row in rows:
        movie = row.movie
        title, _ = _titles(movie, language)
        items.append(
            CatalogItemOut(
                id=movie.id,
                type="tv" if movie.tmdb_type == "tv" else "movie",
                title=title,
                title_en=movie.title,
                original_title=movie.original_title,
                year=movie.year,
                poster_path=movie.poster_path,
                ratings=[
                    RatingSourceOut(**vars(r))
                    for r in ratings.get(movie.id, [])
                    if r.source != "kinopoisk" or language == "ru"
                ],
                cinemate=(
                    PublicCinemate(like_percent=row.like_percent, ratings_count=row.ratings_count)
                    if row.like_percent is not None
                    else None
                ),
            )
        )
    return items


@router.get("/catalog", response_model=CatalogPageOut)
def public_catalog(
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
    lang: Literal["en", "ru"] | None = None,
    genre: Annotated[int | None, Query(ge=1)] = None,
    year: Annotated[int | None, Query(ge=1850, le=2200)] = None,
    decade: Annotated[int | None, Query(ge=1850, le=2200)] = None,
    country: Annotated[str | None, Query(max_length=2)] = None,
    type: Annotated[Literal["movie", "tv"] | None, Query()] = None,
    keyword: Annotated[int | None, Query(ge=1)] = None,
    sort: Literal["liked", "popular", "new", "imdb"] = "liked",
    page: Annotated[int, Query(ge=1, le=10000)] = 1,
) -> CatalogPageOut:
    """A page of a selection of the public set, sorted for the language version ``lang``.
    ``404`` for a page past the end (page 1 of an empty selection is returned) and for a
    ``keyword`` that is unknown, excluded, without public movies or asked for in ``ru``
    (keywords exist in English only)."""
    if country is not None:
        country = country.upper()
        if not valid_country(country):
            raise HTTPException(status_code=422, detail="country must be an ISO 3166-1 code")
    language = lang or language_from_request(request)
    pool = pool_for_language(language)
    keyword_out = None
    if keyword is not None:
        limit = public_limit()
        info = (
            keyword_info(session, catalog.get(limit), keyword)
            if language == "en" and bool(limit)
            else None
        )
        if info is None:
            raise HTTPException(status_code=404, detail="keyword not found")
        keyword_out = CatalogKeywordOut(
            id=info.id, name=info.name, count=info.count, indexable=info.indexable
        )
    flt = CatalogFilter(
        genre_id=genre, year=year, decade=decade, country=country, type=type, keyword_id=keyword
    )
    result = query_catalog(session, flt, pool=pool, sort=sort, page=page, cache=catalog)
    pages = max(math.ceil(result.total / PAGE_SIZE), 1)
    if page > pages:
        raise HTTPException(status_code=404, detail="page not found")
    top = query_catalog(
        session, flt, pool=pool, sort="liked", page=1, page_size=HIGHLIGHTS, cache=catalog
    )
    liked = [r for r in top.rows if r.like_percent is not None]
    by = "cinemate" if liked else "popularity"
    if not liked:
        top = query_catalog(
            session, flt, pool=pool, sort="popular", page=1, page_size=HIGHLIGHTS, cache=catalog
        )
    return CatalogPageOut(
        lang=language,  # type: ignore[arg-type]
        total=result.total,
        page=page,
        pages=pages,
        page_size=PAGE_SIZE,
        sort=result.sort,
        sorts=list(result.sorts),
        items=_catalog_items(session, result.rows, language),
        highlights=_catalog_items(session, liked or top.rows, language),
        highlights_by=by,  # type: ignore[arg-type]
        keyword=keyword_out,
    )


@router.get("/catalog/facets", response_model=CatalogFacetsOut)
def public_catalog_facets(
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
    type: Annotated[Literal["movie", "tv"] | None, Query()] = None,
) -> CatalogFacetsOut:
    """Counts of the public set by genre, year and country, and the pairs with enough movies for
    a page of their own (the filters, the address resolution and the sitemap). With ``type`` only
    films (``movie``) or only series (``tv``) are counted: the two sections are counted apart.
    Cached briefly."""
    limit = public_limit()
    cache = getattr(request.app.state, "catalog_facets", None)
    if not isinstance(cache, dict):
        cache = request.app.state.catalog_facets = {}
    now = time.monotonic()
    cached = cache.get(type)
    if cached and cached[0] == limit and now - cached[1] < FACETS_TTL_SECONDS:
        return cached[2]
    data = facets(session, limit, cache=catalog, type=type)
    out = CatalogFacetsOut(
        min_indexable=MIN_INDEXABLE_MOVIES,
        type=type,
        genres=[
            CatalogGenreOut(id=g.id, name_en=g.name_en, name_ru=g.name_ru, count=n)
            for g, n in data.genres
        ],
        years=data.years,
        countries=data.countries,
        genre_year=data.genre_year,
        genre_country=data.genre_country,
    )
    cache[type] = (limit, now, out)
    return out


@router.get("/catalog/overview", response_model=CatalogOverviewOut)
def public_catalog_overview(
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
    lang: Literal["en", "ru"] | None = None,
    type: Annotated[Literal["movie", "tv"], Query()] = "movie",
) -> CatalogOverviewOut:
    """Everything the collections page of a section needs in one answer: up to four shelves of
    twelve released movies (``new``, ``liked``, ``imdb``, ``popular``; a shelf without data is
    left out) and a tile per genre with two well-known movies. Picked from the catalogue
    snapshot in memory; the answer is cached briefly per language and section."""
    language = lang or language_from_request(request)
    limit = public_limit()
    cache = getattr(request.app.state, "catalog_overview", None)
    if not isinstance(cache, dict):
        cache = request.app.state.catalog_overview = {}
    now = time.monotonic()
    cached = cache.get((type, language))
    if cached and cached[0] == limit and now - cached[1] < OVERVIEW_TTL_SECONDS:
        return cached[2]
    data = catalog_overview(
        session, pool=pool_for_language(language), type=type, limit=limit, cache=catalog
    )
    out = CatalogOverviewOut(
        lang=language,  # type: ignore[arg-type]
        type=type,
        shelves=[
            OverviewShelfOut(
                key=shelf.key,  # type: ignore[arg-type]
                items=_catalog_items(session, shelf.rows, language),
            )
            for shelf in data.shelves
        ],
        genres=[
            OverviewGenreOut(
                id=g.genre.id,
                name_en=g.genre.name_en,
                name_ru=g.genre.name_ru,
                count=g.count,
                posters=[OverviewPosterOut(id=i, poster_path=p) for i, p in g.posters],
            )
            for g in data.genres
        ],
    )
    cache[(type, language)] = (limit, now, out)
    return out


@router.get("/sitemap/keywords", response_model=list[PublicKeywordSitemapItem])
def sitemap_keywords(
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
) -> list[PublicKeywordSitemapItem]:
    """Keywords with an open page (at least ``MIN_INDEXABLE_MOVIES`` public movies, most movies
    first) for the sitemap of the English version, from the catalogue snapshot."""
    limit = public_limit()
    if not limit:
        return []
    return [
        PublicKeywordSitemapItem(id=k, name=name)
        for k, name, _ in indexable_keywords(catalog.get(limit))
    ]


def _person_movie(item: PersonMovie, language: str) -> PublicPersonMovie:
    movie = item.movie
    return PublicPersonMovie(
        id=movie.id,
        type="tv" if movie.tmdb_type == "tv" else "movie",
        title=_titles(movie, language)[0],
        title_en=movie.title,
        original_title=movie.original_title,
        year=movie.year,
        poster_path=movie.poster_path,
        role=item.role,
        cinemate=(
            PublicCinemate(like_percent=item.like_percent, ratings_count=item.ratings_count)
            if item.like_percent is not None
            else None
        ),
    )


@router.get("/people/{person_id}", response_model=PublicPersonOut)
def public_person(
    request: Request,
    person_id: int,
    session: Annotated[Session, Depends(get_db_session)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
    lang: Literal["en", "ru"] | None = None,
) -> PublicPersonOut:
    """A person with the films of the public set as actor and as director (creator for series),
    liked-by-our-viewers first, then by popularity. ``public`` says whether the page is open for
    search engines. ``404`` for an unknown id."""
    person = session.get(Person, person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")
    language = lang or language_from_request(request)
    limit = public_limit()
    films = (
        filmography(session, catalog.get(limit), person.id, pool_for_language(language))
        if bool(limit)
        else None
    )
    if films is None:
        actor, director, public = [], [], False
    else:
        actor, director = films.actor, films.director
        public = is_indexable(person, films)
    name = person.name_ru if language == "ru" and person.name_ru else person.name
    return PublicPersonOut(
        id=person.id,
        public=public,
        lang=language,  # type: ignore[arg-type]
        name=name,
        second_name=person.name if name != person.name else None,
        profile_path=person.profile_path or None,
        actor=[_person_movie(i, language) for i in actor],
        director=[_person_movie(i, language) for i in director],
    )


@router.get("/sitemap/people", response_model=list[PublicPersonSitemapItem])
def sitemap_people(
    people: Annotated[PeopleCache, Depends(get_people_cache)],
) -> list[PublicPersonSitemapItem]:
    """People with an open page (most public films first) for the sitemap, from a list counted
    in the background and refreshed hourly."""
    return [PublicPersonSitemapItem(id=p.id, name=p.name) for p in people.sitemap()]
