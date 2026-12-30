"""Application factory: engine, schema and :class:`MatrixStore` are created once at startup."""

import os
import threading
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from cinemate.api.email_routes import router as email_router
from cinemate.api.oauth_routes import router as oauth_router
from cinemate.api.passkey_routes import router as passkey_router
from cinemate.api.public_routes import router as public_router
from cinemate.api.routes import router
from cinemate.cli import resolve_database_url
from cinemate.config import RecommenderSettings
from cinemate.db.matrix_store import DEFAULT_MAX_AGE_SECONDS, DEFAULT_REBUILD_SECONDS, MatrixStore
from cinemate.db.migrations import ensure_schema
from cinemate.db.models import POOLS
from cinemate.db.session import make_engine
from cinemate.services.browse import CatalogCache
from cinemate.services.email_login import EmailSettings, Mailer, smtp_mailer
from cinemate.services.feed_cache import FeedCache
from cinemate.services.oauth import HttpJson, OAuthSettings, urllib_http_json
from cinemate.services.passkeys import PasskeySettings
from cinemate.services.people import PeopleCache
from cinemate.services.public_movies import PublicSetCache
from cinemate.services.search import (
    LOCAL_CATALOG_MIN_SIZE,
    SearchCache,
    SearchSelector,
    resolve_search_source,
)
from cinemate.services.showcase import ShowcaseCache
from cinemate.services.similar import SimilarCache
from cinemate.services.similar_pages import SimilarSitemapCache
from cinemate.services.title_index import TitleIndexCache
from cinemate.tmdb import TmdbClient

DEFAULT_CORS_ORIGINS = ["http://localhost:3000"]


def resolve_cors_origins(cors_origins: list[str] | None = None) -> list[str]:
    """Allowed CORS origins: argument → env ``CORS_ORIGINS`` (comma-separated) → localhost:3000.

    ``*`` is rejected because the API relies on credentialed (cookie) requests.
    """
    if cors_origins is None:
        raw = os.environ.get("CORS_ORIGINS", "")
        cors_origins = [o.strip() for o in raw.split(",") if o.strip()]
    origins = [o.strip() for o in cors_origins if o.strip()] or list(DEFAULT_CORS_ORIGINS)
    if "*" in origins:
        raise ValueError(
            "CORS origin '*' is not allowed together with credentials; list explicit origins"
        )
    return origins


_TRUE_VALUES = {"1", "true", "yes", "on"}
_FALSE_VALUES = {"0", "false", "no", "off"}


def resolve_cookie_secure(flag: bool, environ: Mapping[str, str] | None = None) -> bool:
    """Secure flag of the session cookie: ``flag`` → env ``COOKIE_SECURE`` → off.

    Accepts ``1/true/yes/on`` and ``0/false/no/off`` (case-insensitive); empty means off.
    Raises ``ValueError`` naming the variable for anything else.
    """
    if flag:
        return True
    env = os.environ if environ is None else environ
    raw = env.get("COOKIE_SECURE", "").strip().lower()
    if not raw or raw in _FALSE_VALUES:
        return False
    if raw in _TRUE_VALUES:
        return True
    raise ValueError(f"COOKIE_SECURE: invalid value {raw!r}; use 1/true/yes/on or 0/false/no/off")


def _resolve_seconds(
    name: str, value: float | None, default: float, environ: Mapping[str, str] | None
) -> float:
    """``value``, else env ``name``, else ``default``; must be a finite number >= 0."""
    if value is None:
        env = os.environ if environ is None else environ
        raw = env.get(name, "").strip()
        if not raw:
            return default
        try:
            value = float(raw)
        except ValueError:
            raise ValueError(f"{name}: invalid value {raw!r}") from None
    if not value >= 0 or value == float("inf"):
        raise ValueError(f"{name}: must be a number >= 0, got {value!r}")
    return value


def resolve_matrix_rebuild_seconds(
    value: float | None = None, environ: Mapping[str, str] | None = None
) -> float:
    """Minimum seconds between background matrix rebuilds: argument → ``MATRIX_REBUILD_SECONDS``.

    Defaults to 300; ``0`` rebuilds as soon as a pool is stale. Raises ``ValueError`` naming the
    variable for a value that is not a non-negative number.
    """
    return _resolve_seconds("MATRIX_REBUILD_SECONDS", value, DEFAULT_REBUILD_SECONDS, environ)


def resolve_matrix_max_age_seconds(
    value: float | None = None, environ: Mapping[str, str] | None = None
) -> float:
    """Age after which a matrix is rebuilt anyway: argument → ``MATRIX_MAX_AGE_SECONDS``.

    Defaults to 21600 (6 hours); ``0`` turns the periodic rebuild off. Raises ``ValueError``
    naming the variable for a value that is not a non-negative number.
    """
    return _resolve_seconds("MATRIX_MAX_AGE_SECONDS", value, DEFAULT_MAX_AGE_SECONDS, environ)


def _warm_caches(engine: Engine) -> bool:
    """Whether startup builds the sitemap-feeding caches in background threads (PostgreSQL only:
    the shared in-memory SQLite cannot serve several threads)."""
    return engine.dialect.name == "postgresql"


def create_app(
    database_url: str | None = None,
    cookie_secure: bool = False,
    cors_origins: list[str] | None = None,
    recommender_settings: RecommenderSettings | None = None,
    tmdb_client: TmdbClient | None = None,
    matrix_rebuild_seconds: float | None = None,
    matrix_max_age_seconds: float | None = None,
    search_source: str | None = None,
    search_local_threshold: int = LOCAL_CATALOG_MIN_SIZE,
    warm_matrices: bool = True,
    oauth_settings: OAuthSettings | None = None,
    oauth_http: HttpJson | None = None,
    email_settings: EmailSettings | None = None,
    email_mailer: Mailer | None = None,
    passkey_settings: PasskeySettings | None = None,
) -> FastAPI:
    """Build the app; ``database_url`` follows the same resolution rule as the CLI commands.

    ``cookie_secure`` sets the ``Secure`` flag of the session cookie (off for local development).
    ``cors_origins`` overrides the ``CORS_ORIGINS`` environment variable.
    ``tmdb_client`` overrides the client built from env ``TMDB_API_KEY`` (tests pass a fake).
    ``matrix_rebuild_seconds`` overrides env ``MATRIX_REBUILD_SECONDS`` (default 300): the
    minimum interval between background rebuilds of a pool's ratings matrix.
    ``matrix_max_age_seconds`` overrides env ``MATRIX_MAX_AGE_SECONDS`` (default 21600, ``0`` =
    off): a matrix older than that is rebuilt even without new ratings.
    ``search_source`` (``auto``/``local``/``tmdb``) overrides env ``SEARCH_SOURCE``; in ``auto``
    the own catalog is used once it holds ``search_local_threshold`` movies with a TMDB pair.
    ``warm_matrices`` builds the matrices of all pools in a background thread at startup (in the
    app lifespan); a request that arrives meanwhile waits for that build.
    ``oauth_settings`` overrides the Yandex ID / VK ID settings read from the environment
    (``PUBLIC_BASE_URL``, ``YANDEX_CLIENT_ID``, ``YANDEX_CLIENT_SECRET``, ``VK_CLIENT_ID``);
    ``oauth_http`` replaces the provider HTTP calls (tests pass a fake).
    ``email_settings`` overrides the email sign-in settings read from the environment
    (``None`` there turns it off) and ``email_mailer`` replaces SMTP (tests pass a fake).
    ``passkey_settings`` overrides the passkey relying party taken from ``PUBLIC_BASE_URL``
    (``None`` there turns passkeys off).
    ``recommender_settings`` overrides the ``REC_*`` environment variables; invalid ones raise
    ``ValueError`` at startup. A database that is not on the latest migration revision raises
    ``SchemaNotMigratedError`` (in-memory SQLite and empty SQLite files are set up automatically).
    """
    origins = resolve_cors_origins(cors_origins)
    source = resolve_search_source(search_source)
    settings = recommender_settings or RecommenderSettings.from_env()
    engine = make_engine(resolve_database_url(database_url))
    ensure_schema(engine)
    session_factory = sessionmaker(engine, expire_on_commit=False, class_=Session)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if warm_matrices:
            threading.Thread(
                target=app.state.matrix_store.warm, args=(POOLS,), daemon=True, name="matrix-warm"
            ).start()
            if _warm_caches(engine):  # not on the shared in-memory SQLite
                threading.Thread(
                    target=app.state.similar_sitemap.warm, daemon=True, name="similar-sitemap-warm"
                ).start()
                threading.Thread(
                    target=app.state.catalog_cache.warm, daemon=True, name="catalog-warm"
                ).start()
                threading.Thread(
                    target=app.state.people_cache.warm, daemon=True, name="people-warm"
                ).start()
                threading.Thread(
                    target=app.state.title_index.warm, daemon=True, name="title-index-warm"
                ).start()
        yield

    app = FastAPI(title="CineMate", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type"],
    )
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.matrix_store = MatrixStore(
        session_factory,
        resolve_matrix_rebuild_seconds(matrix_rebuild_seconds),
        resolve_matrix_max_age_seconds(matrix_max_age_seconds),
    )
    app.state.recommender_settings = settings
    app.state.cookie_secure = cookie_secure
    api_key = os.environ.get("TMDB_API_KEY", "").strip()
    # without a key the search endpoints answer 503
    app.state.tmdb_client = tmdb_client or (TmdbClient(api_key) if api_key else None)
    app.state.feed_cache = FeedCache()
    app.state.showcase_cache = ShowcaseCache()
    app.state.similar_cache = SimilarCache(
        settings.similar_min_support, settings.similar_pop_exponent
    )
    app.state.similar_sitemap = SimilarSitemapCache(
        session_factory, app.state.matrix_store, app.state.similar_cache
    )
    app.state.public_set = PublicSetCache(session_factory)
    app.state.catalog_cache = CatalogCache(session_factory)
    app.state.people_cache = PeopleCache(session_factory)
    app.state.title_index = TitleIndexCache(session_factory)
    app.state.search_cache = SearchCache()
    app.state.search_selector = SearchSelector(
        source, session_factory, threshold=search_local_threshold
    )
    if source == "auto":
        app.state.search_selector.refresh()
    app.state.oauth_settings = oauth_settings or OAuthSettings.from_env(os.environ)
    app.state.oauth_http = oauth_http or urllib_http_json
    app.state.email_settings = email_settings or EmailSettings.from_env(os.environ)
    app.state.email_mailer = email_mailer or (
        smtp_mailer(app.state.email_settings) if app.state.email_settings else None
    )
    app.state.passkey_settings = passkey_settings or PasskeySettings.from_env(os.environ)
    app.include_router(public_router)
    app.include_router(router)
    app.include_router(oauth_router)
    app.include_router(email_router)
    app.include_router(passkey_router)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app
