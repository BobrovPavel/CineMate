"""User-facing operations: anonymous sessions, ratings and seen marks.

No web framework is used here. All functions only ``flush`` the session; committing the
transaction is the caller's responsibility.
"""

import hashlib
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import (
    DEFAULT_POOL,
    POOLS,
    DeviceSession,
    Movie,
    Rating,
    SeenMark,
    User,
)

SEEN_MARK_TYPES = ("not_seen", "watched", "not_interested")


def _preferred_tag(header: str | None) -> str | None:
    """The most preferred tag (lowercase) of an ``Accept-Language`` header.

    Ties on quality go to the tag listed first; ``q=0`` entries and malformed
    qualities are ignored.
    """
    best_lang, best_q = None, 0.0
    for part in (header or "").split(","):
        lang, *params = (p.strip() for p in part.split(";"))
        if not lang:
            continue
        q = 1.0
        for param in params:
            key, _, value = param.partition("=")
            if key.strip().lower() == "q":
                try:
                    q = float(value)
                except ValueError:
                    q = 0.0
        if q > best_q:
            best_lang, best_q = lang.lower(), q
    return best_lang


def pool_from_accept_language(header: str | None) -> str:
    """``'ru'`` if the most preferred language of an ``Accept-Language`` header is Russian.

    Anything else, including a missing header, gives ``'world'``.
    """
    best = _preferred_tag(header) or ""
    if best == "ru" or best.startswith("ru-"):
        return "ru"
    return DEFAULT_POOL


@dataclass(frozen=True)
class LanguageInfo:
    """What the API needs to know about an interface language."""

    tmdb_language: str
    pool: str


# The one list of interface languages (the frontend keeps its own in ``locale.ts``).
# To add a language: an entry here, an entry in ``LANGUAGES`` on the frontend and translations.
LANGUAGES: dict[str, LanguageInfo] = {
    "ru": LanguageInfo(tmdb_language="ru-RU", pool="ru"),
    "en": LanguageInfo(tmdb_language="en-US", pool=DEFAULT_POOL),
}
FALLBACK_LANGUAGE = "en"


def tmdb_language_for(lang: str) -> str:
    """TMDB search language for an interface language (unknown codes use the fallback)."""
    return LANGUAGES.get(lang, LANGUAGES[FALLBACK_LANGUAGE]).tmdb_language


def pool_for_language(lang: str) -> str:
    """User pool for an interface language (unknown codes use the fallback)."""
    return LANGUAGES.get(lang, LANGUAGES[FALLBACK_LANGUAGE]).pool


def language_from_headers(cookie_lang: str | None, accept_language: str | None) -> str:
    """Interface language: a valid ``cinemate_lang`` cookie wins, else the browser language.

    Returns a code from ``LANGUAGES``: the main language of the browser if listed, else ``'en'``.
    """
    if cookie_lang in LANGUAGES:
        return cookie_lang
    primary = (_preferred_tag(accept_language) or "").split("-")[0]
    return primary if primary in LANGUAGES else FALLBACK_LANGUAGE


# Below this many ratings (onboarding not done) a language switch also moves the user to the
# matching recommendation pool; from this many on only an explicit choice in the profile does.
POOL_FOLLOWS_LANGUAGE_BELOW = 5


def set_pool(session: Session, user: User, pool: str, store: MatrixStore | None = None) -> bool:
    """Move ``user`` to ``pool`` (``'ru'`` or ``'world'``); True if it changed.

    Only flushes; the caller commits. If ``store`` is given, both pool caches are dropped.
    """
    if pool not in POOLS:
        raise ValueError(f"unknown pool: {pool}")
    if user.pool == pool:
        return False
    previous = user.pool
    user.pool = pool
    session.flush()
    if store is not None:
        store.invalidate(previous)
        store.invalidate(pool)
    return True


def follow_language(
    session: Session, user: User, lang: str, store: MatrixStore | None = None
) -> bool:
    """Move a user who has fewer than ``POOL_FOLLOWS_LANGUAGE_BELOW`` ratings to the pool of
    ``lang``; later the language no longer changes the pool. True if the pool changed."""
    if lang not in LANGUAGES:
        raise ValueError(f"unknown language: {lang}")
    rated = session.scalar(
        select(func.count()).select_from(Rating).where(Rating.user_id == user.id)
    )
    if (rated or 0) >= POOL_FOLLOWS_LANGUAGE_BELOW:
        return False
    return set_pool(session, user, pool_for_language(lang), store)


# ``last_seen_at`` is refreshed at most this often, so reads do not write on every request.
LAST_SEEN_INTERVAL = timedelta(hours=1)


def hash_token(token: str) -> str:
    """SHA-256 hex of a secret token; the database never holds a token itself."""
    return hashlib.sha256(token.encode()).hexdigest()


def aware(value: datetime) -> datetime:
    """SQLite returns naive datetimes; treat them as UTC."""
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def create_device_session(session: Session, user: User) -> str:
    """Open a session of ``user`` on a device; returns the new token (kept only as a hash)."""
    token = secrets.token_urlsafe(32)
    session.add(DeviceSession(token_hash=hash_token(token), user_id=user.id))
    session.flush()
    return token


def create_session_user(session: Session, pool: str = DEFAULT_POOL) -> User:
    """Create an anonymous user in ``pool``; ``create_device_session`` then opens a session."""
    user = User(is_synthetic=False, pool=pool)
    session.add(user)
    session.flush()
    return user


def get_device_session(session: Session, token: str) -> DeviceSession | None:
    """The device session owning ``token`` or ``None``; refreshes ``last_seen_at`` now and then."""
    device = session.scalar(
        select(DeviceSession).where(DeviceSession.token_hash == hash_token(token))
    )
    if device is not None:
        now = datetime.now(UTC)
        if now - aware(device.last_seen_at) > LAST_SEEN_INTERVAL:
            device.last_seen_at = now
    return device


def get_user_by_token(session: Session, token: str) -> User | None:
    """Return the user owning ``token`` or ``None``."""
    device = get_device_session(session, token)
    return session.get(User, device.user_id) if device is not None else None


def _require_movie(session: Session, movie_id: int) -> None:
    if session.get(Movie, movie_id) is None:
        raise LookupError(f"movie {movie_id} not found")


def set_rating(
    session: Session,
    user: User,
    movie_id: int,
    value: int,
    store: MatrixStore | None = None,
) -> Rating:
    """Create or update the user's rating (``+1`` or ``-1``) for a movie.

    Raises ``ValueError`` for any other value and ``LookupError`` for an unknown movie.
    A movie on the "Буду смотреть" list leaves it: it has been watched and rated.
    Only flushes; the caller commits. If ``store`` is given, the user's pool cache is dropped.
    """
    if isinstance(value, bool) or value not in (1, -1):
        raise ValueError(f"rating value must be +1 or -1, got {value!r}")
    _require_movie(session, movie_id)
    rating = session.scalar(
        select(Rating).where(Rating.user_id == user.id, Rating.movie_id == movie_id)
    )
    if rating is None:
        rating = Rating(user_id=user.id, movie_id=movie_id, value=value)
        session.add(rating)
    else:
        rating.value = value
    session.execute(
        delete(SeenMark).where(
            SeenMark.user_id == user.id, SeenMark.movie_id == movie_id, SeenMark.type == "want"
        )
    )
    session.flush()
    if store is not None:
        store.invalidate(user.pool)
    return rating


def set_seen_mark(session: Session, user: User, movie_id: int, type: str) -> SeenMark:
    """Create or update the user's seen mark; it never affects the ratings matrix.

    Raises ``ValueError`` for an unknown type and ``LookupError`` for an unknown movie.
    Only flushes; the caller commits.
    """
    if type not in SEEN_MARK_TYPES:
        raise ValueError(f"seen mark type must be one of {SEEN_MARK_TYPES}, got {type!r}")
    _require_movie(session, movie_id)
    mark = session.scalar(
        select(SeenMark).where(SeenMark.user_id == user.id, SeenMark.movie_id == movie_id)
    )
    if mark is None:
        mark = SeenMark(user_id=user.id, movie_id=movie_id, type=type)
        session.add(mark)
    else:
        mark.type = type
    session.flush()
    return mark


def clear_rating_with_mark(
    session: Session,
    user: User,
    movie_id: int,
    mark: str,
    store: MatrixStore | None = None,
) -> SeenMark:
    """Drop the user's rating of a movie and set a ``watched``/``not_interested`` mark at once.

    Raises ``ValueError`` for any other mark and ``LookupError`` for an unknown movie. Repeating
    it changes nothing. Only flushes; the caller commits (one transaction). If ``store`` is given,
    the user's pool cache is dropped.
    """
    if mark not in ("watched", "not_interested"):
        raise ValueError(f"mark must be 'watched' or 'not_interested', got {mark!r}")
    _require_movie(session, movie_id)
    session.execute(delete(Rating).where(Rating.user_id == user.id, Rating.movie_id == movie_id))
    seen = set_seen_mark(session, user, movie_id, mark)
    if store is not None:
        store.invalidate(user.pool)
    return seen


def get_ratings(session: Session, user: User) -> list[Rating]:
    """Return all ratings of the user ordered by id (for the profile)."""
    return list(
        session.scalars(select(Rating).where(Rating.user_id == user.id).order_by(Rating.id))
    )
