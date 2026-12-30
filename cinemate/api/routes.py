"""Session and profile endpoints."""

import math
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.api.deps import (
    SESSION_COOKIE,
    get_catalog_cache,
    get_current_user,
    get_db_session,
    get_feed_cache,
    get_matrix_store,
    get_optional_user,
    get_showcase_cache,
    get_similar_cache,
    get_title_index,
    get_tmdb_client,
    language_from_request,
    session_token,
)
from cinemate.api.schemas import (
    BecauseOf,
    BecauseTaste,
    CastOut,
    CatalogFacetsOut,
    CatalogGenreOut,
    CategoryMovieOut,
    CategoryPrefIn,
    CategoryPrefOut,
    ClearRatingIn,
    CollectionOut,
    FeedOptionsOut,
    FranchiseMovieOut,
    FranchiseOut,
    GenreOptionOut,
    ImportJobOut,
    LanguageIn,
    LinkOut,
    LoginIn,
    MeOut,
    MovieCard,
    MovieDetail,
    OkOut,
    OnboardingCard,
    PersonOut,
    PoolIn,
    ProfileItem,
    ProfileOut,
    RandomMovieOut,
    RandomOut,
    RatingIn,
    RatingSourceOut,
    ReactionOut,
    RecommendationItem,
    RecommendationsOut,
    ResolveIn,
    SavePromptIn,
    SearchResultOut,
    SeenIn,
    SessionOut,
    ShowcaseOut,
    ShowcasePosterOut,
    SimilarMovieOut,
    SimilarOut,
    TitlesPageOut,
    Twin,
    WatchlistIn,
    WatchlistItem,
    WriteOut,
)
from cinemate.db.catalog import import_from_tmdb
from cinemate.db.details import certification_for, ensure_extended
from cinemate.db.features import genre_names_by_movie
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import (
    Collection,
    Company,
    Event,
    ImportJob,
    Keyword,
    Movie,
    MovieCompany,
    MovieCredit,
    MovieKeyword,
    Person,
    Rating,
    SeenMark,
    User,
)
from cinemate.services.ab import assign_variant, settings_for_variant
from cinemate.services.accounts import (
    create_secret_link,
    is_saved,
    providers,
    sign_in_with_link,
    sign_out,
)
from cinemate.services.browse import CatalogCache, CatalogFilter, valid_country
from cinemate.services.categories import (
    get_category_movies,
    get_category_prefs,
    set_category_mode,
)
from cinemate.services.email_login import POOL as EMAIL_POOL
from cinemate.services.events import log_impressions, log_reaction
from cinemate.services.feed_cache import MAX_FEED, FeedCache, FeedSnapshot, take_page
from cinemate.services.feed_filters import FeedFilters, feed_options
from cinemate.services.franchise import Franchise, franchise_of
from cinemate.services.history_import import (
    MAX_BYTES,
    MAX_PER_DAY,
    SOURCES,
    UploadTooLarge,
    create_job,
    parse_upload,
    recent_jobs,
    run_import,
)
from cinemate.services.localized import pick_text
from cinemate.services.onboarding import onboarding_for_user
from cinemate.services.public_movies import public_limit
from cinemate.services.random_movie import (
    MAX_SHOWN,
    RandomFilter,
    pick_random,
    user_excluded,
)
from cinemate.services.ratings import card_ratings, movie_ratings
from cinemate.services.recommendations import (
    EXCLUDING_MARKS,
    RecommendationsResult,
    get_recommendations,
)
from cinemate.services.save_prompts import log_save_prompt
from cinemate.services.search import (
    LOCAL_PAGE_SIZE,
    SearchResult,
    local_results,
    normalize_query,
    search_local,
    search_movies,
)
from cinemate.services.showcase import ShowcaseCache
from cinemate.services.similar import SimilarCache
from cinemate.services.title_index import TitleIndexCache, search_titles, title_facets
from cinemate.services.users import (
    clear_rating_with_mark,
    create_device_session,
    create_session_user,
    follow_language,
    get_device_session,
    get_ratings,
    get_user_by_token,
    pool_for_language,
    set_pool,
    set_rating,
    set_seen_mark,
    tmdb_language_for,
)
from cinemate.services.watchlist import (
    AlreadyRated,
    WatchlistEntry,
    add_to_watchlist,
    get_marks,
    get_watchlist,
    remove_from_watchlist,
    remove_seen_mark,
)
from cinemate.tmdb import TmdbClient, TmdbError, certification_country_for

COOKIE_MAX_AGE = 365 * 24 * 3600

router = APIRouter(prefix="/api")


@router.post("/session", response_model=SessionOut)
def open_session(
    request: Request,
    response: Response,
    session: Annotated[Session, Depends(get_db_session)],
) -> SessionOut:
    """Create an anonymous user and set the session cookie, or reuse the one in the cookie."""
    token = session_token(request)
    user = get_user_by_token(session, token) if token else None
    if user is None:
        user = _new_session_user(request, response, session)
    return SessionOut(user_id=user.id, pool=user.pool)


def _set_session_cookie(request: Request, response: Response, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=COOKIE_MAX_AGE,
        httponly=True,
        samesite="lax",
        secure=request.app.state.cookie_secure,
    )


def _new_session_user(request: Request, response: Response, session: Session) -> User:
    """Create an anonymous user in the pool of the request language and set its cookie."""
    user = create_session_user(session, pool_for_language(language_from_request(request)))
    _set_session_cookie(request, response, create_device_session(session, user))
    return user


@router.post("/login", response_model=SessionOut)
def login(
    body: LoginIn,
    request: Request,
    response: Response,
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> SessionOut:
    """Sign in with a secret link token: this device now uses the saved profile.

    The anonymous profile of the device, if any, is merged into the saved one.
    ``404`` for an unknown or replaced link.
    """
    token = session_token(request)
    device = get_device_session(session, token) if token else None
    user = sign_in_with_link(session, device, body.token, store)
    if user is None:
        raise HTTPException(status_code=404, detail="unknown link")
    if device is None:
        _set_session_cookie(request, response, create_device_session(session, user))
    return SessionOut(user_id=user.id, pool=user.pool)


@router.post("/session/logout", response_model=SessionOut)
def logout(
    request: Request,
    response: Response,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> SessionOut:
    """Sign out of a saved profile: this device gets a new anonymous session.

    ``409`` if the profile has no sign-in method (it could not be opened again).
    """
    if not is_saved(session, user):
        raise HTTPException(status_code=409, detail="profile is not saved")
    token = session_token(request)
    device = get_device_session(session, token) if token else None
    if device is not None:
        sign_out(session, device)
    fresh = _new_session_user(request, response, session)
    return SessionOut(user_id=fresh.id, pool=fresh.pool)


@router.post("/profile/link", response_model=LinkOut)
def create_link(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> LinkOut:
    """A new secret sign-in link token; the previous link stops working.

    The token is shown once: only its hash is stored.
    """
    return LinkOut(token=create_secret_link(session, user))


@router.post("/session/reset", response_model=SessionOut)
def reset_session(
    request: Request,
    response: Response,
    session: Annotated[Session, Depends(get_db_session)],
) -> SessionOut:
    """Start over: a new anonymous user (pool by language); the old user stays in the DB."""
    user = _new_session_user(request, response, session)
    return SessionOut(user_id=user.id, pool=user.pool)


@router.get("/showcase", response_model=ShowcaseOut)
def showcase(
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
    cache: Annotated[ShowcaseCache, Depends(get_showcase_cache)],
) -> ShowcaseOut:
    """Public (no session): popular posters of the request language's pool and the totals."""
    data = cache.get(session, pool_for_language(language_from_request(request)))
    return ShowcaseOut(
        posters=[
            ShowcasePosterOut(movie_id=p.movie_id, poster_path=p.poster_path) for p in data.posters
        ],
        ratings_count=data.ratings_count,
        movies_count=data.movies_count,
    )


@router.get("/public/movies/{movie_id}/similar", response_model=SimilarOut)
def similar_movies(
    request: Request,
    movie_id: int,
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
    cache: Annotated[SimilarCache, Depends(get_similar_cache)],
    lang: Literal["en", "ru"] | None = None,
) -> SimilarOut:
    """Public (no session): movies liked by those who liked this one, from the ratings of the
    pool of ``lang`` (default: the request language). Too few common likes give an empty list;
    ``404`` for an unknown movie id. No personal data is returned."""
    if session.get(Movie, movie_id) is None:
        raise HTTPException(status_code=404, detail="movie not found")
    pool = pool_for_language(lang or language_from_request(request))
    result = cache.get(store, pool, movie_id)
    movies = {
        m.id: m
        for m in session.scalars(
            select(Movie).where(Movie.id.in_([i.movie_id for i in result.items]))
        )
    }
    items = [
        SimilarMovieOut(
            movie_id=i.movie_id,
            title=movies[i.movie_id].title,
            title_ru=movies[i.movie_id].title_ru,
            year=movies[i.movie_id].year,
            poster_path=movies[i.movie_id].poster_path,
            percent=round(i.share * 100),
            viewers=i.support,
        )
        for i in result.items
        if i.movie_id in movies
    ]
    return SimilarOut(movie_id=movie_id, liked_by=result.liked_by, items=items)


@router.get("/me", response_model=MeOut)
def me(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> MeOut:
    """The current user's id, pool and number of ratings."""
    return MeOut(
        user_id=user.id,
        pool=user.pool,
        rated_count=len(get_ratings(session, user)),
        saved=is_saved(session, user),
    )


@router.post("/pool", response_model=SessionOut)
def choose_pool(
    body: PoolIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> SessionOut:
    """The explicit choice of the recommendation base (profile settings), at any time."""
    set_pool(session, user, body.pool, store)
    return SessionOut(user_id=user.id, pool=user.pool)


@router.post("/session/language", response_model=SessionOut)
def switch_language(
    body: LanguageIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> SessionOut:
    """The interface language was switched: until the onboarding is done (fewer than
    ``POOL_FOLLOWS_LANGUAGE_BELOW`` ratings) the pool follows it, later it stays."""
    try:
        follow_language(session, user, body.lang, store)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return SessionOut(user_id=user.id, pool=user.pool)


@router.post("/save-prompt", response_model=OkOut)
def save_prompt_event(
    body: SavePromptIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> OkOut:
    """Log that a "save your profile" prompt was shown or clicked (with its reason)."""
    try:
        log_save_prompt(session, user, body.action, body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return OkOut(ok=True)


@router.get("/profile", response_model=ProfileOut)
def profile(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> ProfileOut:
    """Ratings of the current user, newest first (genres in both languages), whether the
    profile is saved and which sign-in methods are connected."""
    items = []
    ratings = list(reversed(get_ratings(session, user)))
    genres = _genre_names(session, [r.movie_id for r in ratings])
    for rating in ratings:
        movie = session.get(Movie, rating.movie_id)
        if movie is None:
            continue
        items.append(
            ProfileItem(
                movie_id=movie.id,
                title=movie.title,
                title_ru=movie.title_ru,
                year=movie.year,
                poster_path=movie.poster_path,
                value=rating.value,
                genres=genres.get(movie.id, NO_GENRES)[0],
                genres_ru=genres.get(movie.id, NO_GENRES)[1],
            )
        )
    connected = providers(session, user)
    oauth = request.app.state.oauth_settings.enabled(user.pool)
    if request.app.state.email_settings is not None and user.pool == EMAIL_POOL:
        oauth.append("email")
    if request.app.state.passkey_settings is not None:
        oauth.append("passkey")
    return ProfileOut(
        items=items, saved=bool(connected), providers=connected, oauth_providers=oauth
    )


@router.get("/onboarding", response_model=list[OnboardingCard])
def onboarding(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> list[OnboardingCard]:
    """Cards to rate during onboarding; already rated or marked movies are excluded."""
    movies = onboarding_for_user(session, store, user, n=limit)
    genres = _genre_names(session, [m.id for m in movies])
    return [
        OnboardingCard(
            movie_id=movie.id,
            title=movie.title,
            title_ru=movie.title_ru,
            year=movie.year,
            poster_path=movie.poster_path,
            genres=genres.get(movie.id, NO_GENRES)[0],
            genres_ru=genres.get(movie.id, NO_GENRES)[1],
        )
        for movie in movies
    ]


@router.post("/ratings", response_model=WriteOut)
def rate(
    body: RatingIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> WriteOut:
    """Set the user's rating; log a reaction event when ``session_id`` is given."""
    try:
        set_rating(session, user, body.movie_id, body.value, store)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="movie not found") from exc
    if body.session_id:
        log_reaction(
            session, user, body.session_id, body.movie_id, "like" if body.value == 1 else "dislike"
        )
    return WriteOut(ok=True, rated_count=len(get_ratings(session, user)))


@router.post("/seen", response_model=WriteOut)
def seen(
    body: SeenIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> WriteOut:
    """Set a seen mark; ``watched``/``not_interested`` are logged when ``session_id`` is given."""
    try:
        set_seen_mark(session, user, body.movie_id, body.type)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="movie not found") from exc
    if body.session_id and body.type != "not_seen":
        log_reaction(session, user, body.session_id, body.movie_id, body.type)
    return WriteOut(ok=True, rated_count=len(get_ratings(session, user)))


@router.post("/ratings/{movie_id}/clear", response_model=WriteOut)
def clear_rating(
    movie_id: int,
    body: ClearRatingIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> WriteOut:
    """Drop the user's rating and set a ``watched``/``not_interested`` mark in one transaction.

    For the profile: no reaction event is logged. Safe to repeat."""
    try:
        clear_rating_with_mark(session, user, movie_id, body.mark, store)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="movie not found") from exc
    return WriteOut(ok=True, rated_count=len(get_ratings(session, user)))


MAX_REACTION_IDS = 60


@router.get("/reactions", response_model=list[ReactionOut])
def reactions(
    ids: Annotated[str, Query(description="Movie ids, comma-separated, at most 60")],
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> list[ReactionOut]:
    """The user's own rating and mark for the given movies (a page of a selection).

    The selection pages are shared and cached, so what the visitor did is asked separately, one
    request per batch of cards. Movies without a reaction (or unknown ones) are left out; ``422``
    for more than 60 ids or a value that is not an id. Never returns another user's data."""
    try:
        movie_ids = list(dict.fromkeys(int(part) for part in ids.split(",") if part.strip()))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="ids must be integers") from exc
    if len(movie_ids) > MAX_REACTION_IDS:
        raise HTTPException(status_code=422, detail=f"at most {MAX_REACTION_IDS} ids")
    if not movie_ids:
        return []
    values = dict(
        session.execute(
            select(Rating.movie_id, Rating.value).where(
                Rating.user_id == user.id, Rating.movie_id.in_(movie_ids)
            )
        ).all()
    )
    marks = dict(
        session.execute(
            select(SeenMark.movie_id, SeenMark.type).where(
                SeenMark.user_id == user.id, SeenMark.movie_id.in_(movie_ids)
            )
        ).all()
    )
    return [
        ReactionOut(
            movie_id=movie_id,
            user_value=values.get(movie_id) if values.get(movie_id) in (1, -1) else None,
            user_mark=marks.get(movie_id),
        )
        for movie_id in movie_ids
        if movie_id in values or movie_id in marks
    ]


@router.get("/marks", response_model=list[WatchlistItem])
def marks(
    type: Annotated[Literal["watched", "not_interested"], Query()],
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> list[WatchlistItem]:
    """Movies with a ``watched`` or ``not_interested`` mark, newest first (as the watchlist)."""
    return _watchlist_items(session, get_marks(session, user, type))


@router.delete("/seen/{movie_id}", response_model=WriteOut)
def remove_seen(
    movie_id: int,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> WriteOut:
    """Drop a ``watched``/``not_interested`` mark; ``want`` is untouched.

    ``404`` when the user has no such mark (absent, someone else's, or already removed: a repeat
    changes nothing). The movie may return to the feed: pages are filtered by the current marks
    and a fresh feed session is ranked from the database, so no snapshot has to be flushed."""
    if not remove_seen_mark(session, user, movie_id):
        raise HTTPException(status_code=404, detail="mark not found")
    return WriteOut(ok=True, rated_count=len(get_ratings(session, user)))


@router.get("/watchlist", response_model=list[WatchlistItem])
def watchlist(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> list[WatchlistItem]:
    """The "Буду смотреть" list, most recently added first (genres in both languages)."""
    return _watchlist_items(session, get_watchlist(session, user))


def _watchlist_items(session: Session, entries: list[WatchlistEntry]) -> list[WatchlistItem]:
    genres = _genre_names(session, [e.movie.id for e in entries])
    return [
        WatchlistItem(
            movie_id=e.movie.id,
            title=e.movie.title,
            title_ru=e.movie.title_ru,
            year=e.movie.year,
            poster_path=e.movie.poster_path,
            genres=genres.get(e.movie.id, NO_GENRES)[0],
            genres_ru=genres.get(e.movie.id, NO_GENRES)[1],
            added_at=e.added_at,
        )
        for e in entries
    ]


@router.post("/watchlist", response_model=WriteOut)
def add_watchlist(
    body: WatchlistIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> WriteOut:
    """Put a movie on the list; a ``want`` reaction is logged when ``session_id`` is given.

    ``404`` for an unknown movie, ``409`` for a movie the user already rated.
    """
    try:
        add_to_watchlist(session, user, body.movie_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="movie not found") from exc
    except AlreadyRated as exc:
        raise HTTPException(status_code=409, detail="movie already rated") from exc
    if body.session_id:
        log_reaction(session, user, body.session_id, body.movie_id, "want")
    return WriteOut(ok=True, rated_count=len(get_ratings(session, user)))


@router.delete("/watchlist/{movie_id}", response_model=WriteOut)
def remove_watchlist(
    movie_id: int,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> WriteOut:
    """Take a movie off the list (also when it is not there)."""
    remove_from_watchlist(session, user, movie_id)
    return WriteOut(ok=True, rated_count=len(get_ratings(session, user)))


Genres = tuple[list[str], list[str]]
NO_GENRES: Genres = ([], [])


def _genre_names(session: Session, movie_ids: list[int]) -> dict[int, Genres]:
    """Genre names of the movies in both languages ``(en, ru)``, same order; the client picks
    the language, so a cached answer still switches with the interface."""
    en = genre_names_by_movie(session, movie_ids, "en")
    ru = genre_names_by_movie(session, movie_ids, "ru")
    return {movie_id: (names, ru[movie_id]) for movie_id, names in en.items()}


def _card(movie: Movie, genres: Genres, language: str) -> MovieCard:
    overview, overview_lang = pick_text(movie.overview, movie.overview_ru, language)
    return MovieCard(
        id=movie.id,
        title=movie.title,
        title_ru=movie.title_ru,
        original_title=movie.original_title,
        year=movie.year,
        overview=overview,
        overview_lang=overview_lang,
        poster_path=movie.poster_path,
        genres=genres[0],
        genres_ru=genres[1],
        runtime=movie.runtime,
    )


def _recommendation_items(
    session: Session, request: Request, result: RecommendationsResult
) -> list[tuple[int, RecommendationItem]]:
    genres = _genre_names(session, [i.movie.id for i in result.items])
    ratings = card_ratings(session, [i.movie for i in result.items], language_from_request(request))
    return [
        (
            item.movie.id,
            RecommendationItem(
                movie=_card(
                    item.movie, genres.get(item.movie.id, NO_GENRES), language_from_request(request)
                ),
                score=item.score,
                liked_by=item.liked_by,
                because_of=[
                    BecauseOf(movie_id=m.id, title=m.title, title_ru=m.title_ru)
                    for m in item.because_of
                ],
                because_taste=(
                    BecauseTaste(
                        kind=item.because_taste.kind,
                        id=item.because_taste.id,
                        name=item.because_taste.name,
                        name_ru=item.because_taste.name_ru,
                    )
                    if item.because_taste
                    else None
                ),
                twin=Twin(common=item.twin.common, of=item.twin.of) if item.twin else None,
                collection=(
                    CollectionOut(
                        id=item.collection.id,
                        name=item.collection.name,
                        parts=item.collection.parts,
                        unseen=item.collection.unseen,
                        mode=item.collection.mode,  # type: ignore[arg-type]
                        rated_parts=list(item.collection.rated_parts),
                    )
                    if item.collection
                    else None
                ),
                ratings=[RatingSourceOut(**vars(r)) for r in ratings.get(item.movie.id, [])],
                type="tv" if item.movie.tmdb_type == "tv" else "movie",
            ),
        )
        for item in result.items
    ]


@router.get("/recommendations", response_model=RecommendationsOut)
def recommendations(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
    cache: Annotated[FeedCache, Depends(get_feed_cache)],
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    session_id: Annotated[str | None, Query(min_length=1, max_length=128)] = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    type: Annotated[Literal["movie", "tv"] | None, Query()] = None,
    genre: Annotated[int | None, Query(ge=1)] = None,
    max_runtime: Annotated[int | None, Query(ge=1, le=1000)] = None,
    year_from: Annotated[int | None, Query(ge=1850, le=2100)] = None,
) -> RecommendationsOut:
    """A page of the feed. Without ``session_id`` a new feed session starts: up to ``MAX_FEED``
    movies are ranked once and kept as a snapshot. With ``session_id`` the next page is taken
    from the snapshot at ``offset``, skipping movies rated or marked since. If the snapshot is
    gone the feed is recomputed without the movies already shown in that session (their
    ``impression`` events); a ``session_id`` of another user is ``404``. Every page logs
    impressions under the same ``session_id``.

    The optional ``type`` (``movie`` / ``tv``), ``genre`` (id), ``max_runtime`` (minutes) and
    ``year_from`` narrow the candidates before the list is cut; a new set of filters is a new feed
    session, so later pages must repeat the filters of the first one (otherwise ``409``). The
    answer carries ``options``: the genres and types with at least 10 movies left for the user.
    The filters are written to the ``impression`` events."""
    filters = FeedFilters(type=type, genre=genre, max_runtime=max_runtime, year_from=year_from)
    encoded = filters.encode()
    settings = request.app.state.recommender_settings
    variant = assign_variant(settings, user.id)
    snapshot = None
    shown: set[int] = set()
    if session_id is None:
        session_id = uuid.uuid4().hex
    else:
        snapshot = cache.get(user.id, session_id)
        if snapshot is not None and snapshot.filters != encoded:
            raise HTTPException(status_code=409, detail="filters changed: start a new feed session")
        if snapshot is None:
            owners = set(
                session.scalars(select(Event.user_id).where(Event.session_id == session_id))
            )
            if owners - {user.id}:
                raise HTTPException(status_code=404, detail="unknown feed session")
            shown = set(
                session.scalars(
                    select(Event.movie_id).where(
                        Event.session_id == session_id,
                        Event.user_id == user.id,
                        Event.type == "impression",
                    )
                )
            )
            offset = 0
    if snapshot is None:
        result = get_recommendations(
            session,
            store,
            user,
            limit=MAX_FEED,
            settings=settings_for_variant(settings, variant),
            filters=filters,
        )
        entries = [
            entry
            for entry in _recommendation_items(session, request, result)
            if entry[0] not in shown
        ]
        found = feed_options(session, store, user)
        options = FeedOptionsOut(
            genres=[GenreOptionOut(id=g.id, name=g.name, name_ru=g.name_ru) for g in found.genres],
            types=found.types,
        )
        snapshot = FeedSnapshot(
            strategy=result.strategy,
            variant=variant,
            entries=entries,
            filters=encoded,
            options=options,
        )
        cache.put(user.id, session_id, snapshot)

    # Rated or marked after the snapshot was taken (or, for the first page, nothing).
    done = set(session.scalars(select(Rating.movie_id).where(Rating.user_id == user.id)))
    done.update(
        session.scalars(
            select(SeenMark.movie_id).where(
                SeenMark.user_id == user.id, SeenMark.type.in_(EXCLUDING_MARKS)
            )
        )
    )
    items, next_offset, has_more = take_page(snapshot.entries, offset, limit, done)
    log_impressions(
        session,
        user,
        session_id,
        [i.movie.id for i in items],
        snapshot.strategy,
        snapshot.variant,
        snapshot.filters,
    )
    return RecommendationsOut(
        strategy=snapshot.strategy,  # type: ignore[arg-type]
        session_id=session_id,
        items=items,
        next_offset=next_offset,
        has_more=has_more,
        options=snapshot.options,
    )


@router.get("/category-prefs", response_model=list[CategoryPrefOut])
def category_prefs(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> list[CategoryPrefOut]:
    """Categories lowered in the feed right now: by the rule (``hidden``) or by hand
    (``hidden_manual``). A returned or not lowered category is not listed.

    Settings are those of the user's A/B variant, as in ``GET /api/recommendations``."""
    settings = request.app.state.recommender_settings
    views = get_category_prefs(
        session,
        store,
        user,
        settings=settings_for_variant(settings, assign_variant(settings, user.id)),
    )
    return [CategoryPrefOut(**vars(view)) for view in views]


@router.get("/category-prefs/{kind}/{key}/movies", response_model=list[CategoryMovieOut])
def category_movies(
    kind: str,
    key: str,
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> list[CategoryMovieOut]:
    """Up to 50 movies of the category the user rated: dislikes first, then likes, newest first.

    Titles come in both languages; the client picks by language like in ``GET /api/profile``."""
    settings = request.app.state.recommender_settings
    items = get_category_movies(
        session,
        store,
        user,
        kind,
        key,
        settings=settings_for_variant(settings, assign_variant(settings, user.id)),
    )
    if items is None:
        raise HTTPException(status_code=404, detail="Unknown category")
    return [
        CategoryMovieOut(
            movie_id=i.movie.id,
            title=i.movie.title,
            title_ru=i.movie.title_ru,
            year=i.movie.year,
            poster_path=i.movie.poster_path,
            value=i.value,
        )
        for i in items
    ]


@router.post("/category-prefs", response_model=WriteOut)
def set_category_pref_route(
    body: CategoryPrefIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> WriteOut:
    """``show: true`` keeps the category in the feed, ``false`` restores the automatic rule;
    ``mode`` is ``show``, ``hide`` (move down whatever the share) or ``auto`` (the rule)."""
    set_category_mode(session, user, body.kind, body.key, body.effective_mode)
    return WriteOut(ok=True, rated_count=len(get_ratings(session, user)))


def _search_out(
    session: Session, user: User, results: list[SearchResult], language_code: str
) -> list[SearchResultOut]:
    """Results with the card ratings and the user's "want to watch" marks."""
    ids = [r.movie_id for r in results if r.movie_id is not None]
    movies = (
        {m.id: m for m in session.scalars(select(Movie).where(Movie.id.in_(ids)))} if ids else {}
    )
    ratings = card_ratings(session, list(movies.values()), language_code)
    wanted = (
        set(
            session.scalars(
                select(SeenMark.movie_id).where(
                    SeenMark.user_id == user.id,
                    SeenMark.type == "want",
                    SeenMark.movie_id.in_(ids),
                )
            )
        )
        if ids
        else set()
    )
    return [
        SearchResultOut(
            tmdb_type=r.item.tmdb_type,
            tmdb_id=r.item.tmdb_id,
            title=r.item.title,
            original_title=r.item.original_title,
            year=r.item.year,
            poster_path=r.item.poster_path,
            movie_id=r.movie_id,
            user_value=r.user_value,
            wanted=r.movie_id in wanted,
            ratings=[RatingSourceOut(**vars(x)) for x in ratings.get(r.movie_id, [])],
        )
        for r in results
    ]


@router.get("/random", response_model=RandomOut)
def random_movie_route(
    request: Request,
    user: Annotated[User | None, Depends(get_optional_user)],
    session: Annotated[Session, Depends(get_db_session)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
    type: Annotated[Literal["movie", "tv"] | None, Query()] = None,
    genre: Annotated[int | None, Query(ge=1)] = None,
    max_runtime: Annotated[int | None, Query(ge=1, le=1000)] = None,
    year_from: Annotated[int | None, Query(ge=1850, le=2100)] = None,
    shown: Annotated[list[int] | None, Query(max_length=MAX_SHOWN)] = None,
) -> RandomOut:
    """A random good movie for "Not sure what to watch?" on the search page (no session needed).

    It is taken from the catalogue snapshot: open films and series with IMDb 7+ from 5000
    votes, a poster and a description in the page language. The optional ``type``, ``genre``,
    ``max_runtime`` and ``year_from`` are those of the feed. A visitor with a profile never gets
    what they rated, watched, hid or saved; ``shown`` (the last 50 ids, repeat the parameter)
    are not repeated while anything else fits. Nothing fits: ``movie`` is ``null``."""
    language = language_from_request(request)
    limit = public_limit()
    flt = RandomFilter(type=type, genre=genre, max_runtime=max_runtime, year_from=year_from)
    pick = (
        pick_random(
            catalog.get(limit),
            language,
            flt,
            excluded=user_excluded(session, user),
            shown=shown or (),
        )
        if limit
        else None
    )
    movie = session.get(Movie, pick.movie_id) if pick is not None and pick.movie_id else None
    if pick is None or movie is None or not movie.poster_path:  # deleted since the snapshot
        return RandomOut(movie=None, total=0)
    return RandomOut(movie=random_card(session, movie, language), total=pick.total)


def random_card(session: Session, movie: Movie, language: str) -> RandomMovieOut:
    """What the card of "Not sure what to watch?" shows for ``movie`` (it must have a poster)."""
    overview, _ = pick_text(movie.overview, movie.overview_ru, language)
    title, second = _titles(movie, language)
    ratings = card_ratings(session, [movie], language).get(movie.id, [])
    return RandomMovieOut(
        id=movie.id,
        type="tv" if movie.tmdb_type == "tv" else "movie",
        title=title,
        original_title=second,
        year=movie.year,
        runtime=movie.runtime,
        genres=genre_names_by_movie(session, [movie.id], language).get(movie.id, []),
        overview=overview or "",
        poster_path=movie.poster_path,
        ratings=[RatingSourceOut(**vars(r)) for r in ratings],
    )


@router.get("/search/titles", response_model=TitlesPageOut)
def search_titles_route(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    index_cache: Annotated[TitleIndexCache, Depends(get_title_index)],
    q: Annotated[str | None, Query(max_length=100)] = None,
    genre: Annotated[int | None, Query(ge=1)] = None,
    year: Annotated[int | None, Query(ge=1850, le=2200)] = None,
    decade: Annotated[int | None, Query(ge=1850, le=2200)] = None,
    country: Annotated[str | None, Query(max_length=2)] = None,
    type: Annotated[Literal["movie", "tv"] | None, Query()] = None,
    sort: Literal["liked", "popular", "new", "imdb"] = "popular",
    page: Annotated[int, Query(ge=1, le=10000)] = 1,
) -> TitlesPageOut:
    """Search the whole base by text and/or filters (genre, year, decade, country, type).

    Text or at least one filter is required (``422``). Without text: the movies with a poster
    that fit the filters, in the catalogue ``sort`` orders. With text: the title search, in its
    order (``sort`` is ignored), narrowed by the filters; at most the first 5000 title matches
    are considered. ``404`` for a page past the end (page 1 of an empty result is returned).
    """
    text = (q or "").strip()
    if text and not normalize_query(text):
        text = ""  # only punctuation: no text to search for
    if country is not None:
        country = country.upper()
        if not valid_country(country):
            raise HTTPException(status_code=422, detail="country must be an ISO 3166-1 code")
    flt = CatalogFilter(genre_id=genre, year=year, decade=decade, country=country, type=type)
    if not text and flt == CatalogFilter():
        raise HTTPException(status_code=422, detail="give a text or at least one filter")
    language_code = language_from_request(request)
    result = search_titles(
        session,
        index_cache.get(),
        flt,
        text=text,
        pool=pool_for_language(language_code),
        sort=sort,
        page=page,
    )
    pages = max(math.ceil(result.total / LOCAL_PAGE_SIZE), 1)
    if page > pages:
        raise HTTPException(status_code=404, detail="page not found")
    by_id = {m.id: m for m in session.scalars(select(Movie).where(Movie.id.in_(result.movie_ids)))}
    movies = [by_id[i] for i in result.movie_ids if i in by_id]  # a movie deleted since the build
    items = _search_out(
        session,
        user,
        local_results(session, movies, tmdb_language_for(language_code), user),
        language_code,
    )
    return TitlesPageOut(
        total=result.total,
        page=page,
        pages=pages,
        page_size=LOCAL_PAGE_SIZE,
        sort=result.sort,
        sorts=list(result.sorts),
        items=items,
    )


@router.get("/search/facets", response_model=CatalogFacetsOut)
def search_facets_route(
    session: Annotated[Session, Depends(get_db_session)],
    index_cache: Annotated[TitleIndexCache, Depends(get_title_index)],
    user: Annotated[User, Depends(get_current_user)],
    type: Annotated[Literal["movie", "tv"] | None, Query()] = None,
) -> CatalogFacetsOut:
    """Genres, years and countries of the whole base (not the public set) with the number of
    movies that have a poster: the options of the search filters. ``genre_year`` and
    ``genre_country`` are empty."""
    data = title_facets(session, index_cache.get(), type)
    return CatalogFacetsOut(
        min_indexable=0,
        type=type,
        genres=[
            CatalogGenreOut(id=g.id, name_en=g.name_en, name_ru=g.name_ru, count=n)
            for g, n in data.genres
        ],
        years=data.years,
        countries=data.countries,
        genre_year=[],
        genre_country=[],
    )


@router.get("/search", response_model=list[SearchResultOut])
def search(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    q: Annotated[str, Query(min_length=1, max_length=100)],
    page: Annotated[int, Query(ge=1, le=100)] = 1,
) -> list[SearchResultOut]:
    """Search movies and TV shows in our catalog or TMDB (``SEARCH_SOURCE``).

    The language follows the ``cinemate_lang`` cookie, then ``Accept-Language``.
    """
    if not q.strip():
        raise HTTPException(status_code=422, detail="q must not be blank")
    language = tmdb_language_for(language_from_request(request))
    selector = request.app.state.search_selector
    client: TmdbClient | None = request.app.state.tmdb_client
    use_local = selector.mode == "local" or (selector.mode == "auto" and selector.catalog_ready())
    if selector.mode == "auto" and client is None:
        use_local = True  # no key: our own catalog is the only source
    try:
        if use_local:
            results = search_local(session, q, page, language=language, user=user)
            if not results and page == 1 and selector.mode == "auto" and client is not None:
                try:
                    results = search_movies(
                        session, client, request.app.state.search_cache, user, q, language, page
                    )
                except TmdbError:
                    results = []  # the fallback is best effort
        else:
            if client is None:
                raise HTTPException(
                    status_code=503, detail="поиск недоступен: не задан TMDB_API_KEY"
                )
            results = search_movies(
                session, client, request.app.state.search_cache, user, q, language, page
            )
    except TmdbError as exc:
        raise HTTPException(status_code=502, detail="ошибка TMDB") from exc
    return _search_out(session, user, results, language_from_request(request))


@router.post("/movies/resolve", response_model=MovieCard)
def resolve_movie(
    request: Request,
    body: ResolveIn,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    client: Annotated[TmdbClient, Depends(get_tmdb_client)],
) -> MovieCard:
    """Our card for a TMDB movie or show, creating it in the catalog on first use."""
    try:
        movie = import_from_tmdb(session, client, body.tmdb_type, body.tmdb_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="movie not found") from exc
    except TmdbError as exc:
        raise HTTPException(status_code=502, detail="ошибка TMDB") from exc
    return _card(
        movie,
        _genre_names(session, [movie.id]).get(movie.id, NO_GENRES),
        language_from_request(request),
    )


MAX_KEYWORDS = 30
MAX_CAST = 15
CREDIT_FIELDS = {
    "director": "directors",
    "writer": "writers",
    "producer": "producers",
    "composer": "composers",
    "creator": "creators",
}


def _titles(movie: Movie, language: str) -> tuple[str, str | None]:
    """Main and second title: the Russian title first for ``ru``, the original below it."""
    if language == "ru" and movie.title_ru:
        primary = movie.title_ru
        second = movie.original_title or movie.title
    else:
        primary = movie.title
        second = movie.original_title
    return primary, (second if second and second != primary else None)


def _credits(session: Session, movie_id: int) -> dict:
    rows = session.execute(
        select(MovieCredit, Person)
        .join(Person, Person.id == MovieCredit.person_id)
        .where(MovieCredit.movie_id == movie_id)
        .order_by(MovieCredit.ord, MovieCredit.person_id)
    ).all()
    result: dict = {field: [] for field in CREDIT_FIELDS.values()}
    result["cast"] = []
    for credit, person in rows:
        if credit.role == "cast":
            if len(result["cast"]) < MAX_CAST:
                result["cast"].append(
                    CastOut(
                        id=person.id,
                        name=person.name,
                        character=credit.character,
                        profile_path=person.profile_path,
                    )
                )
        elif credit.role in CREDIT_FIELDS:
            result[CREDIT_FIELDS[credit.role]].append(PersonOut(id=person.id, name=person.name))
    return result


def franchise_out(
    franchise: Franchise | None, current_id: int, language: str | None
) -> FranchiseOut | None:
    """The franchise block of a movie page (``None`` without a franchise)."""
    if franchise is None:
        return None
    return FranchiseOut(
        id=franchise.id,
        name=franchise.name,
        movies=[
            FranchiseMovieOut(
                id=m.id,
                type="tv" if m.tmdb_type == "tv" else "movie",
                title=_titles(m, language)[0],
                title_en=m.title,
                original_title=m.original_title,
                year=m.year,
                poster_path=m.poster_path,
                current=m.id == current_id,
            )
            for m in franchise.movies
        ],
    )


@router.get("/movies/{movie_id}", response_model=MovieDetail)
def movie_detail(
    request: Request,
    movie_id: int,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
    catalog: Annotated[CatalogCache, Depends(get_catalog_cache)],
) -> MovieDetail:
    """Full movie page data; ``404`` for an unknown id."""
    movie = session.get(Movie, movie_id)
    if movie is None:
        raise HTTPException(status_code=404, detail="movie not found")
    language = language_from_request(request)
    ensure_extended(
        session,
        request.app.state.tmdb_client,
        movie,
        certification_country_for(language),
    )
    card = _card(movie, _genre_names(session, [movie.id]).get(movie.id, NO_GENRES), language)
    tagline, tagline_lang = pick_text(movie.tagline, movie.tagline_ru, language)
    primary, second = _titles(movie, language)
    is_tv = movie.tmdb_type == "tv"
    keywords = session.scalars(
        select(Keyword.name)
        .join(MovieKeyword, MovieKeyword.keyword_id == Keyword.id)
        .where(MovieKeyword.movie_id == movie.id)
        .order_by(Keyword.name)
        .limit(MAX_KEYWORDS)
    ).all()
    studios = session.scalars(
        select(Company.name)
        .join(MovieCompany, MovieCompany.company_id == Company.id)
        .where(MovieCompany.movie_id == movie.id)
        .order_by(Company.name)
    ).all()
    collection = session.get(Collection, movie.collection_id) if movie.collection_id else None
    limit = public_limit()
    franchise = (
        franchise_of(session, catalog.get(limit), movie, language)
        if movie.collection_id is not None and limit
        else None
    )
    value = session.scalar(
        select(Rating.value).where(Rating.user_id == user.id, Rating.movie_id == movie.id)
    )
    mark = session.scalar(
        select(SeenMark.type).where(SeenMark.user_id == user.id, SeenMark.movie_id == movie.id)
    )
    return MovieDetail(
        **card.model_dump(),
        display_title=primary,
        second_title=second,
        type="tv" if is_tv else "movie",
        number_of_seasons=movie.number_of_seasons or None,
        number_of_episodes=movie.number_of_episodes or None,
        tagline=tagline,
        tagline_lang=tagline_lang,
        certification=certification_for(movie, language),
        keywords=list(keywords),
        studios=list(studios),
        countries=list(movie.countries or []),
        collection=collection.name if collection else None,
        franchise=franchise_out(franchise, movie.id, language),
        budget=(movie.budget or None) if not is_tv else None,
        revenue=(movie.revenue or None) if not is_tv else None,
        ratings=[
            RatingSourceOut(**vars(r)) for r in movie_ratings(session, movie, user.pool, language)
        ],
        user_value=value if value in (1, -1) else None,
        user_mark=mark,
        **_credits(session, movie.id),
    )


def import_quota(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> User:
    """The current user, if they may start another import today (``429`` otherwise)."""
    if recent_jobs(session, user) >= MAX_PER_DAY:
        raise HTTPException(status_code=429, detail=f"не больше {MAX_PER_DAY} импортов в сутки")
    return user


async def read_upload(request: Request, _user: Annotated[User, Depends(import_quota)]) -> bytes:
    """The raw request body, read in chunks so an oversized file stops at the limit (``413``)."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="файл больше 10 МБ")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BYTES:
            raise HTTPException(status_code=413, detail="файл больше 10 МБ")
    return bytes(body)


def _job_out(job: ImportJob) -> ImportJobOut:
    return ImportJobOut(
        id=job.id,
        source=job.source,
        status=job.status,
        total=job.total,
        processed=job.processed,
        found=job.found,
        not_found=job.not_found,
        imported=job.imported,
        already_rated=job.already_rated,
        unmatched=job.unmatched or [],
        error=job.error,
    )


@router.post("/import", response_model=ImportJobOut, status_code=202)
def start_import(
    request: Request,
    background: BackgroundTasks,
    data: Annotated[bytes, Depends(read_upload)],
    user: Annotated[User, Depends(import_quota)],
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
    source: Annotated[
        str | None, Query(description="imdb or letterboxd; detected if omitted")
    ] = None,
) -> ImportJobOut:
    """Upload an IMDb ``ratings.csv``, a Letterboxd ZIP or its ``ratings.csv`` (request body).

    The file is parsed and checked at once (``413`` over 10 MB or 20 000 rows, ``422`` for a
    broken or unknown file, ``429`` after three imports a day); matching runs in the background:
    poll ``GET /api/import/{id}``. The file is not stored.
    """
    if source is not None and source not in SOURCES:
        raise HTTPException(status_code=422, detail="source must be imdb or letterboxd")
    try:
        parsed = parse_upload(data, source)
    except UploadTooLarge as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    job = create_job(session, user, parsed)
    session.commit()  # the job must be visible to the background task and to the poller
    background.add_task(
        run_import,
        request.app.state.session_factory,
        job.id,
        parsed,
        request.app.state.tmdb_client,
        store,
    )
    return _job_out(job)


@router.get("/import/{job_id}", response_model=ImportJobOut)
def import_status(
    job_id: int,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> ImportJobOut:
    """Progress of the user's own import; ``404`` for an unknown or foreign one."""
    job = session.get(ImportJob, job_id)
    if job is None or job.user_id != user.id:
        raise HTTPException(status_code=404, detail="import not found")
    session.refresh(job)
    return _job_out(job)
