"""FastAPI dependencies: a session per request and the shared matrix store."""

from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import User
from cinemate.services.browse import CatalogCache
from cinemate.services.feed_cache import FeedCache
from cinemate.services.people import PeopleCache
from cinemate.services.public_movies import PublicSetCache
from cinemate.services.showcase import ShowcaseCache
from cinemate.services.similar import SimilarCache
from cinemate.services.similar_pages import SimilarSitemapCache
from cinemate.services.title_index import TitleIndexCache
from cinemate.services.users import LANGUAGES, get_user_by_token, language_from_headers
from cinemate.tmdb import TmdbClient

SESSION_COOKIE = "cinemate_session"
LANG_COOKIE = "cinemate_lang"
# The frontend sends the language of the page here; it wins over the cookie and the browser.
PAGE_LANG_HEADER = "x-page-lang"


def get_db_session(request: Request) -> Iterator[Session]:
    """Yield a session; commit if the handler succeeds, roll back if it raises."""
    with request.app.state.session_factory() as session:
        try:
            yield session
            session.commit()
        except BaseException:
            session.rollback()
            raise


def get_matrix_store(request: Request) -> MatrixStore:
    """Return the application-wide :class:`MatrixStore`."""
    return request.app.state.matrix_store


def get_feed_cache(request: Request) -> FeedCache:
    """Return the application-wide :class:`FeedCache`."""
    return request.app.state.feed_cache


def get_showcase_cache(request: Request) -> ShowcaseCache:
    """Return the application-wide :class:`ShowcaseCache`."""
    return request.app.state.showcase_cache


def session_token(request: Request) -> str | None:
    """Return the session token from the cookie, if any."""
    return request.cookies.get(SESSION_COOKIE)


def language_from_request(request: Request) -> str:
    """A code from ``LANGUAGES``: the ``X-Page-Lang`` header (the language of the page), else
    the ``cinemate_lang`` cookie, else ``Accept-Language`` (for old clients)."""
    page_lang = request.headers.get(PAGE_LANG_HEADER, "").strip().lower()
    if page_lang in LANGUAGES:
        return page_lang
    return language_from_headers(
        request.cookies.get(LANG_COOKIE), request.headers.get("accept-language")
    )


def get_current_user(
    request: Request, session: Annotated[Session, Depends(get_db_session)]
) -> User:
    """Resolve the user from the session cookie; ``401`` if absent or unknown."""
    token = session_token(request)
    user = get_user_by_token(session, token) if token else None
    if user is None:
        raise HTTPException(status_code=401, detail="no valid session")
    return user


def get_optional_user(
    request: Request, session: Annotated[Session, Depends(get_db_session)]
) -> User | None:
    """The user of the session cookie, or ``None`` for a visitor without a profile."""
    token = session_token(request)
    return get_user_by_token(session, token) if token else None


def get_tmdb_client(request: Request) -> TmdbClient:
    """Return the TMDB client; ``503`` when ``TMDB_API_KEY`` is not configured."""
    client = request.app.state.tmdb_client
    if client is None:
        raise HTTPException(status_code=503, detail="поиск недоступен: не задан TMDB_API_KEY")
    return client


def get_similar_cache(request: Request) -> SimilarCache:
    """Return the application-wide :class:`SimilarCache`."""
    return request.app.state.similar_cache


def get_similar_sitemap(request: Request) -> SimilarSitemapCache:
    """Return the application-wide :class:`SimilarSitemapCache`."""
    return request.app.state.similar_sitemap


def get_public_set(request: Request) -> PublicSetCache:
    """Return the application-wide :class:`PublicSetCache`."""
    return request.app.state.public_set


def get_title_index(request: Request) -> TitleIndexCache:
    """Return the application-wide :class:`TitleIndexCache` (search over the whole base)."""
    return request.app.state.title_index


def get_catalog_cache(request: Request) -> CatalogCache:
    """Return the application-wide :class:`CatalogCache`."""
    return request.app.state.catalog_cache


def get_people_cache(request: Request) -> PeopleCache:
    """Return the application-wide :class:`PeopleCache`."""
    return request.app.state.people_cache
