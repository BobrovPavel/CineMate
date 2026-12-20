"""Open (no session) data for the server-rendered movie page and the sitemap."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.api.deps import (
    get_db_session,
    get_matrix_store,
    get_similar_cache,
    language_from_request,
)
from cinemate.api.routes import NO_GENRES, _credits, _genre_names, _titles
from cinemate.api.schemas import (
    PublicCinemate,
    PublicMovieOut,
    PublicNamesOut,
    PublicPerson,
    PublicSitemapItem,
    RatingSourceOut,
    SimilarMovieOut,
)
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Movie, MovieExternalId
from cinemate.services.public_movies import is_public, public_limit, public_movies
from cinemate.services.ratings import cinemate_rating, movie_ratings
from cinemate.services.similar import SimilarCache
from cinemate.services.users import pool_for_language

router = APIRouter(prefix="/api/public")

PUBLIC_CAST = 10
SITEMAP_MAX = 50000


@router.get("/movies/{movie_id}", response_model=PublicMovieOut)
def public_movie(
    request: Request,
    movie_id: int,
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
    cache: Annotated[SimilarCache, Depends(get_similar_cache)],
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
    credits = _credits(session, movie.id)
    ratings = [
        RatingSourceOut(**vars(r))
        for r in movie_ratings(session, movie, pool, language)
        if r.source != "kinopoisk" or language == "ru"
    ]
    own = cinemate_rating(session, movie.id, pool)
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
    return PublicMovieOut(
        id=movie.id,
        public=is_public(session, movie, public_limit()),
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
        cast=[PublicPerson(id=p.id, name=p.name) for p in credits["cast"][:PUBLIC_CAST]],
        poster_path=movie.poster_path,
        overview=movie.overview,
        tagline=movie.tagline or None,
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


@router.get("/movies/{movie_id}/names", response_model=PublicNamesOut)
def public_movie_names(
    movie_id: int, session: Annotated[Session, Depends(get_db_session)]
) -> PublicNamesOut:
    """The titles the address slug is built from and whether the page is public (cheap: used by
    the redirect to the right address and by the IndexNow ping). ``404`` for an unknown id."""
    movie = session.get(Movie, movie_id)
    if movie is None:
        raise HTTPException(status_code=404, detail="movie not found")
    return PublicNamesOut(
        id=movie.id,
        public=is_public(session, movie, public_limit()),
        title=movie.title,
        original_title=movie.original_title,
    )


@router.get("/sitemap/movies", response_model=list[PublicSitemapItem])
def sitemap_movies(
    session: Annotated[Session, Depends(get_db_session)],
    limit: Annotated[int, Query(ge=1, le=SITEMAP_MAX)] = SITEMAP_MAX,
) -> list[PublicSitemapItem]:
    """The public set (most popular first) for the sitemap: ids and titles to build addresses."""
    return [
        PublicSitemapItem(
            id=m.id,
            title=m.title,
            original_title=m.original_title,
            lastmod=m.details_fetched_at or m.tmdb_fetched_at,
        )
        for m in public_movies(session, min(public_limit(), limit))
    ]
