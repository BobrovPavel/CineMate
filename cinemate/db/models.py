"""SQLAlchemy 2.0 declarative models (see docs/VISION.md, data model)."""

from datetime import UTC, date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

POOLS = ("ru", "world")
DEFAULT_POOL = "world"


def _utcnow() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    """Declarative base for all CineMate tables."""


class Movie(Base):
    __tablename__ = "movies"
    __table_args__ = (
        UniqueConstraint("external_ratings_id", name="uq_movies_external_ratings_id"),
        UniqueConstraint("tmdb_type", "tmdb_id", name="uq_movies_tmdb"),
        CheckConstraint("tmdb_type IN ('movie', 'tv')", name="ck_movies_tmdb_type"),
        # the open catalogue: year slices and the popularity order of the public set
        Index("ix_movies_year", "year"),
        Index("ix_movies_tmdb_popularity", "tmdb_popularity"),
        # the films of a franchise on the movie page
        Index("ix_movies_collection_id", "collection_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tmdb_type: Mapped[str | None] = mapped_column(String(8))
    tmdb_id: Mapped[int | None] = mapped_column(Integer)
    imdb_id: Mapped[str | None] = mapped_column(String(16))
    external_movielens_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    external_kinopoisk_id: Mapped[int | None] = mapped_column(Integer)
    external_ratings_id: Mapped[int | None] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(512))
    original_title: Mapped[str | None] = mapped_column(String(512))
    title_ru: Mapped[str | None] = mapped_column(String(512))
    year: Mapped[int | None] = mapped_column(Integer)
    # TMDB release_date (movie) / first_air_date (tv); NULL = unknown or not given by TMDB
    release_date: Mapped[date | None] = mapped_column(Date)
    # when TMDB was last asked for the date: a NULL date with this set is not asked again
    release_date_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # ``overview`` and ``tagline`` are English; the ``_ru`` columns hold the Russian translation
    overview: Mapped[str | None] = mapped_column(Text)
    overview_ru: Mapped[str | None] = mapped_column(Text)
    # when TMDB was last asked for the overview: a movie it has no English one for is not asked
    # again every day (see ``enrich-movies --extended``)
    overview_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    poster_path: Mapped[str | None] = mapped_column(String(512))
    genres: Mapped[list[str]] = mapped_column(JSON, default=list)
    runtime: Mapped[int | None] = mapped_column(Integer)
    popularity_score: Mapped[float | None] = mapped_column(Float)
    tmdb_fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # TMDB's own popularity (not the like count in ``popularity_score``); used to sort search
    tmdb_popularity: Mapped[float | None] = mapped_column(Float)
    collection_id: Mapped[int | None] = mapped_column(ForeignKey("collections.id"))
    countries: Mapped[list[str] | None] = mapped_column(JSON)  # ISO 3166-1 codes
    original_language: Mapped[str | None] = mapped_column(String(8))  # ISO 639-1
    tmdb_vote_average: Mapped[float | None] = mapped_column(Float)
    # NULL = the movie features were never fetched from TMDB (see ``enrich-movies``)
    tmdb_vote_count: Mapped[int | None] = mapped_column(Integer)
    certification: Mapped[str | None] = mapped_column(String(16))  # age rating, e.g. "PG-13"
    certification_country: Mapped[str | None] = mapped_column(String(2))  # ISO 3166-1
    # age rating per country, both from one TMDB answer; NULL = TMDB has none for that country
    certification_us: Mapped[str | None] = mapped_column(String(16))
    certification_ru: Mapped[str | None] = mapped_column(String(16))  # e.g. "12+"
    budget: Mapped[int | None] = mapped_column(Integer)
    revenue: Mapped[int | None] = mapped_column(BigInteger)
    tagline: Mapped[str | None] = mapped_column(String(512))
    tagline_ru: Mapped[str | None] = mapped_column(String(512))
    number_of_seasons: Mapped[int | None] = mapped_column(Integer)
    number_of_episodes: Mapped[int | None] = mapped_column(Integer)
    # NULL = credits, keywords and age rating were never fetched (see ``enrich-movies --extended``)
    details_fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Genre(Base):
    """Genre dictionary: ``id`` is the TMDB genre id; filled from ``cinemate.genres.GENRES``."""

    __tablename__ = "genres"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    name_en: Mapped[str] = mapped_column(String(64))
    name_ru: Mapped[str] = mapped_column(String(64))


class MovieGenre(Base):
    __tablename__ = "movie_genres"
    __table_args__ = (Index("ix_movie_genres_genre_id", "genre_id"),)

    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"), primary_key=True)
    genre_id: Mapped[int] = mapped_column(ForeignKey("genres.id"), primary_key=True)


class Collection(Base):
    """A TMDB collection (franchise)."""

    __tablename__ = "collections"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(256))
    # Russian name from TMDB (Cyrillic only); NULL = none. ``name_ru_checked_at`` = last lookup
    name_ru: Mapped[str | None] = mapped_column(String(256))
    name_ru_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Company(Base):
    """A TMDB production company (studio)."""

    __tablename__ = "companies"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(256))
    logo_path: Mapped[str | None] = mapped_column(String(512))


class MovieCompany(Base):
    __tablename__ = "movie_companies"
    __table_args__ = (Index("ix_movie_companies_company_id", "company_id"),)

    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"), primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id"), primary_key=True)


class WatchProvider(Base):
    """A streaming service of TMDB's watch-provider directory (the data is JustWatch's).

    ``id`` is the TMDB provider id; ``display_priority`` (smaller shows first) is the value of the
    last response that mentioned the service. Rows are never removed: a service that left every
    movie just stays unused.
    """

    __tablename__ = "watch_providers"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(128))
    logo_path: Mapped[str | None] = mapped_column(String(512))
    display_priority: Mapped[int] = mapped_column(Integer, default=1000)


class MovieWatch(Base):
    """Where to watch a movie: one row per movie, the whole answer of TMDB as one JSON.

    ``providers`` is ``{"US": {"subscription": [8, 9], "free": [], "ads": [], "rent": [2],
    "buy": [2]}, ...}`` (country -> kind -> ``watch_providers.id`` in TMDB's order); a country with
    nothing is left out. ``{}`` means "checked, nothing found", so a movie without data is not
    requested every night: ``checked_at`` says when TMDB was asked, a movie is asked again after
    7 days. The row of a movie is deleted with it.
    """

    __tablename__ = "movie_watch"
    __table_args__ = (Index("ix_movie_watch_checked_at", "checked_at"),)

    movie_id: Mapped[int] = mapped_column(
        ForeignKey("movies.id", ondelete="CASCADE"), primary_key=True
    )
    providers: Mapped[dict] = mapped_column(JSON, default=dict)
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Person(Base):
    """A TMDB person (cast or crew); ``id`` is the TMDB person id."""

    __tablename__ = "people"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(256))
    profile_path: Mapped[str | None] = mapped_column(String(512))
    # Russian name from Wikidata (Cyrillic only); NULL = none. ``name_ru_checked_at`` = last lookup
    name_ru: Mapped[str | None] = mapped_column(String(256))
    name_ru_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class MovieCredit(Base):
    """``role``: cast, director, writer, producer, composer or creator; ``ord`` orders a role."""

    __tablename__ = "movie_credits"
    __table_args__ = (
        CheckConstraint(
            "role IN ('cast', 'director', 'writer', 'producer', 'composer', 'creator')",
            name="ck_movie_credits_role",
        ),
        Index("ix_movie_credits_person_id", "person_id"),
    )

    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"), primary_key=True)
    person_id: Mapped[int] = mapped_column(ForeignKey("people.id"), primary_key=True)
    role: Mapped[str] = mapped_column(String(16), primary_key=True)
    character: Mapped[str | None] = mapped_column(String(512))
    ord: Mapped[int] = mapped_column(Integer, default=0)


class Keyword(Base):
    """A TMDB keyword (English only); ``id`` is the TMDB keyword id."""

    __tablename__ = "keywords"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(256))


class MovieKeyword(Base):
    __tablename__ = "movie_keywords"
    __table_args__ = (Index("ix_movie_keywords_keyword_id", "keyword_id"),)

    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"), primary_key=True)
    keyword_id: Mapped[int] = mapped_column(ForeignKey("keywords.id"), primary_key=True)


class MovieExternalId(Base):
    """Id of a movie in an external source; one movie may have several ids per source."""

    __tablename__ = "movie_external_ids"
    __table_args__ = (Index("ix_movie_external_ids_movie_id", "movie_id"),)

    source: Mapped[str] = mapped_column(String(16), primary_key=True)
    external_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"))


class ExternalRating(Base):
    """A movie's rating on another platform: ``value`` on the source's own 10-point scale."""

    __tablename__ = "external_ratings"
    __table_args__ = (
        CheckConstraint("source IN ('imdb', 'kinopoisk')", name="ck_external_ratings_source"),
    )

    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"), primary_key=True)
    source: Mapped[str] = mapped_column(String(16), primary_key=True)
    value: Mapped[float] = mapped_column(Float)
    votes: Mapped[int | None] = mapped_column(Integer)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class TmdbLookup(Base):
    """Cache of TMDB lookups (``find`` by IMDb id, title search); ``tmdb_id`` NULL = no match."""

    __tablename__ = "tmdb_lookups"

    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    query_key: Mapped[str] = mapped_column(String(256), primary_key=True)
    tmdb_type: Mapped[str | None] = mapped_column(String(8))
    tmdb_id: Mapped[int | None] = mapped_column(Integer)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("external_ratings_id", name="uq_users_external_ratings_id"),
        CheckConstraint("pool IN ('ru', 'world')", name="ck_users_pool"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str | None] = mapped_column(String(320))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    is_synthetic: Mapped[bool] = mapped_column(default=False)
    external_movielens_id: Mapped[int | None] = mapped_column(Integer, unique=True)
    external_ratings_id: Mapped[int | None] = mapped_column(Integer)
    pool: Mapped[str] = mapped_column(String(8), default=DEFAULT_POOL, server_default=DEFAULT_POOL)


class DeviceSession(Base):
    """One signed-in device: the cookie token is kept only as a SHA-256 hash.

    A user may have several (one per device); the table replaces ``users.session_token``.
    """

    __tablename__ = "sessions"
    __table_args__ = (Index("ix_sessions_user_id", "user_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class UserIdentity(Base):
    """A way to sign in to a user. ``identifier`` is the provider's id or a hash of a secret;
    no names, emails or phones are stored."""

    __tablename__ = "user_identities"
    __table_args__ = (
        UniqueConstraint("provider", "identifier", name="uq_user_identities_provider_identifier"),
        Index("ix_user_identities_user_id", "user_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    provider: Mapped[str] = mapped_column(String(32))
    identifier: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class EmailLoginToken(Base):
    """A one-time sign-in link sent by email. Only hashes are stored: of the link token and
    HMACs of the address and of the requester's IP (never the address itself). The rows also
    serve the rate limit of the requests."""

    __tablename__ = "email_login_tokens"
    __table_args__ = (
        Index("ix_email_login_tokens_email_hash", "email_hash", "created_at"),
        Index("ix_email_login_tokens_ip_hash", "ip_hash", "created_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    email_hash: Mapped[str] = mapped_column(String(64))
    ip_hash: Mapped[str] = mapped_column(String(64))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PasskeyCredential(Base):
    """A passkey (WebAuthn credential) of a profile. Only the credential id and the public key
    are kept; ``identity_id`` is its row in ``user_identities`` (provider ``passkey``, whose
    ``identifier`` is the SHA-256 of the credential id)."""

    __tablename__ = "passkey_credentials"

    id: Mapped[int] = mapped_column(primary_key=True)
    identity_id: Mapped[int] = mapped_column(
        ForeignKey("user_identities.id", ondelete="CASCADE"), unique=True
    )
    credential_id: Mapped[str] = mapped_column(String(1400), unique=True)  # base64url
    public_key: Mapped[bytes] = mapped_column(LargeBinary)
    sign_count: Mapped[int] = mapped_column(BigInteger, default=0)


class PasskeyChallenge(Base):
    """A WebAuthn challenge waiting for the answer of the device. It works once, for 5 minutes:
    the row is deleted when it is used."""

    __tablename__ = "passkey_challenges"
    __table_args__ = (Index("ix_passkey_challenges_expires_at", "expires_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    challenge: Mapped[str] = mapped_column(String(64), unique=True)  # base64url
    purpose: Mapped[str] = mapped_column(String(16))  # "register" or "login"
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Rating(Base):
    __tablename__ = "ratings"
    __table_args__ = (
        UniqueConstraint("user_id", "movie_id", name="uq_ratings_user_movie"),
        CheckConstraint("value IN (1, -1)", name="ck_ratings_value"),
        Index("ix_ratings_movie_id", "movie_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"))
    value: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class SeenMark(Base):
    """Not a rating: never used for similarity, only for excluding movies from results.

    ``want`` is the "Буду смотреть" list (watchlist): ``created_at`` is when it was added.
    """

    __tablename__ = "seen_marks"
    __table_args__ = (
        UniqueConstraint("user_id", "movie_id", name="uq_seen_marks_user_movie"),
        CheckConstraint(
            "type IN ('not_seen', 'watched', 'not_interested', 'want')",
            name="ck_seen_marks_type",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    movie_id: Mapped[int] = mapped_column(ForeignKey("movies.id"))
    type: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=_utcnow)


class UserCategoryPref(Base):
    """A user's override of the automatic category rule: ``mode`` ``show`` keeps the category
    in the feed despite the ratings, ``hide`` moves it down whatever the ratings. No row means
    the automatic rule decides."""

    __tablename__ = "user_category_prefs"
    __table_args__ = (
        CheckConstraint("mode IN ('show', 'hide')", name="ck_user_category_prefs_mode"),
        CheckConstraint(
            "kind IN ('collection', 'studio', 'genre', 'anime')",
            name="ck_user_category_prefs_kind",
        ),
    )

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    mode: Mapped[str] = mapped_column(String(8), default="show")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Event(Base):
    """Product event log: impressions and reactions. Only ids, no personal data."""

    __tablename__ = "events"
    __table_args__ = (
        CheckConstraint(
            "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested', "
            "'want', 'profile_saved', 'login', 'ratings_imported', "
            "'save_prompt_shown', 'save_prompt_clicked')",
            name="ck_events_type",
        ),
        CheckConstraint(
            "strategy IS NULL OR strategy IN ('collaborative', 'fallback')",
            name="ck_events_strategy",
        ),
        Index("ix_events_session_id", "session_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    session_id: Mapped[str] = mapped_column(String(128))
    type: Mapped[str] = mapped_column(String(24))
    movie_id: Mapped[int | None] = mapped_column(ForeignKey("movies.id"))
    strategy: Mapped[str | None] = mapped_column(String(16))
    variant: Mapped[str | None] = mapped_column(String(32))
    # feed filters of an impression as text (``type=tv;genre=35``), ``None`` without filters
    filters: Mapped[str | None] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    # counters of an event that has no movie (``ratings_imported``) or the reason of a
    # ``save_prompt_*`` event; never personal data
    payload: Mapped[dict | None] = mapped_column(JSON)


class ImportJob(Base):
    """Import of a user's rating history from another service (the file itself is not kept).

    ``status``: ``pending``, ``running``, ``done`` or ``failed``. ``unmatched`` lists up to
    ``UNMATCHED_LIMIT`` items as ``{"title", "year", "reason"}``; ``not_found`` counts all.
    """

    __tablename__ = "import_jobs"
    __table_args__ = (
        CheckConstraint("source IN ('imdb', 'letterboxd')", name="ck_import_jobs_source"),
        CheckConstraint(
            "status IN ('pending', 'running', 'done', 'failed')", name="ck_import_jobs_status"
        ),
        Index("ix_import_jobs_user_id", "user_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    source: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(8), default="pending")
    total: Mapped[int] = mapped_column(Integer, default=0)
    processed: Mapped[int] = mapped_column(Integer, default=0)
    found: Mapped[int] = mapped_column(Integer, default=0)
    not_found: Mapped[int] = mapped_column(Integer, default=0)
    imported: Mapped[int] = mapped_column(Integer, default=0)
    already_rated: Mapped[int] = mapped_column(Integer, default=0)
    unmatched: Mapped[list] = mapped_column(JSON, default=list)
    error: Mapped[str | None] = mapped_column(String(256))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CatalogSync(Base):
    """Per TMDB type: the moment up to which ``/changes`` have been processed."""

    __tablename__ = "catalog_sync"

    tmdb_type: Mapped[str] = mapped_column(String(8), primary_key=True)
    changes_synced_until: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class KinopoiskSyncRun(Base):
    """One run of ``sync-kinopoisk-ratings``: where it stopped and what it counted."""

    __tablename__ = "kinopoisk_sync_runs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('running', 'done', 'stopped', 'failed')", name="ck_kinopoisk_sync_status"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), default="running")
    last_page: Mapped[int] = mapped_column(Integer, default=0)
    pages: Mapped[int] = mapped_column(Integer, default=0)
    seen: Mapped[int] = mapped_column(Integer, default=0)
    without_rating: Mapped[int] = mapped_column(Integer, default=0)
    matched: Mapped[int] = mapped_column(Integer, default=0)
    updated: Mapped[int] = mapped_column(Integer, default=0)
    unmatched: Mapped[int] = mapped_column(Integer, default=0)
    ambiguous: Mapped[int] = mapped_column(Integer, default=0)
    conflicts: Mapped[int] = mapped_column(Integer, default=0)
    duplicates: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    error: Mapped[str | None] = mapped_column(Text)


class KinopoiskReview(Base):
    """A Kinopoisk movie that needs a human decision (``cinemate kinopoisk-review``).

    One row per ``kp_id``. ``candidates`` are our movie ids, comma separated. ``decision`` is
    ``skip`` or the text that was applied (``movie:<id>``, ``tmdb:<type>/<id>``); ``NULL`` = open.
    """

    __tablename__ = "kinopoisk_review"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('unmatched', 'ambiguous', 'duplicate')", name="ck_kinopoisk_review_kind"
        ),
    )

    kp_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    kind: Mapped[str] = mapped_column(String(16))
    title: Mapped[str | None] = mapped_column(Text)
    original_title: Mapped[str | None] = mapped_column(Text)
    year: Mapped[int | None] = mapped_column(Integer)
    media_type: Mapped[str | None] = mapped_column(String(8))
    rating: Mapped[float | None] = mapped_column(Float)
    votes: Mapped[int | None] = mapped_column(Integer)
    candidates: Mapped[str | None] = mapped_column(Text)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    decision: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # ``cinemate kinopoisk-review find-missing``: when TMDB was last searched for this case and
    # the variants it gave, as JSON ``[[type, id, title, year], ...]``.
    tmdb_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    tmdb_candidates: Mapped[str | None] = mapped_column(Text)
