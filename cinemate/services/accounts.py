"""Saving a profile: sign-in methods, the secret link, signing in and out.

Only hashes of secrets are stored. Functions flush; the caller commits.
"""

import secrets
import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import (
    DeviceSession,
    Event,
    Rating,
    SeenMark,
    User,
    UserCategoryPref,
    UserIdentity,
)
from cinemate.services.users import aware, hash_token

SECRET_LINK = "secret_link"


def _log(session: Session, user: User, type_: str) -> None:
    session.add(Event(user_id=user.id, session_id=uuid.uuid4().hex, type=type_))
    session.flush()


def list_identities(session: Session, user: User) -> list[UserIdentity]:
    return list(
        session.scalars(
            select(UserIdentity).where(UserIdentity.user_id == user.id).order_by(UserIdentity.id)
        )
    )


def providers(session: Session, user: User) -> list[str]:
    """Distinct sign-in providers connected to ``user``, in the order they were added."""
    return list(dict.fromkeys(i.provider for i in list_identities(session, user)))


def is_saved(session: Session, user: User) -> bool:
    return bool(list_identities(session, user))


def create_secret_link(session: Session, user: User) -> str:
    """A new secret token for ``user`` (128+ bits); the previous link stops working.

    Only the hash is stored. Logs ``profile_saved`` the first time a profile gets a way in.
    """
    first = not is_saved(session, user)
    session.execute(
        delete(UserIdentity).where(
            UserIdentity.user_id == user.id, UserIdentity.provider == SECRET_LINK
        )
    )
    token = secrets.token_urlsafe(32)
    session.add(UserIdentity(user_id=user.id, provider=SECRET_LINK, identifier=hash_token(token)))
    session.flush()
    if first:
        _log(session, user, "profile_saved")
    return token


def user_by_secret_link(session: Session, token: str) -> tuple[User, UserIdentity] | None:
    identity = session.scalar(
        select(UserIdentity).where(
            UserIdentity.provider == SECRET_LINK, UserIdentity.identifier == hash_token(token)
        )
    )
    if identity is None:
        return None
    user = session.get(User, identity.user_id)
    return (user, identity) if user is not None else None


def merge_user(session: Session, source: User, target: User) -> None:
    """Move the ratings, seen marks and category choices of ``source`` into ``target``.

    On a movie rated by both, the later rating wins; for marks and category choices the
    ones of ``target`` stay. ``source`` keeps nothing and is no longer used.
    """
    mine = {
        r.movie_id: r for r in session.scalars(select(Rating).where(Rating.user_id == target.id))
    }
    for rating in list(session.scalars(select(Rating).where(Rating.user_id == source.id))):
        existing = mine.get(rating.movie_id)
        if existing is None:
            rating.user_id = target.id
        else:
            if aware(rating.created_at) > aware(existing.created_at):
                existing.value = rating.value
                existing.created_at = rating.created_at
            session.delete(rating)
    marked = set(session.scalars(select(SeenMark.movie_id).where(SeenMark.user_id == target.id)))
    for mark in list(session.scalars(select(SeenMark).where(SeenMark.user_id == source.id))):
        if mark.movie_id in marked:
            session.delete(mark)
        else:
            mark.user_id = target.id
    session.flush()
    # a rated movie has been watched: it does not stay on the "Буду смотреть" list
    session.execute(
        delete(SeenMark).where(
            SeenMark.user_id == target.id,
            SeenMark.type == "want",
            SeenMark.movie_id.in_(select(Rating.movie_id).where(Rating.user_id == target.id)),
        )
    )
    prefs = set(
        session.execute(
            select(UserCategoryPref.kind, UserCategoryPref.key).where(
                UserCategoryPref.user_id == target.id
            )
        ).all()
    )
    for pref in list(
        session.scalars(select(UserCategoryPref).where(UserCategoryPref.user_id == source.id))
    ):
        if (pref.kind, pref.key) in prefs:
            session.delete(pref)
        else:
            pref.user_id = target.id
    session.flush()


def sign_in_with_link(
    session: Session,
    device: DeviceSession | None,
    token: str,
    store: MatrixStore | None = None,
) -> User | None:
    """Switch the device to the profile behind a secret link; ``None`` if the link is unknown.

    ``device`` is the session of this device (if any). Its anonymous profile, when it has no
    sign-in method, is merged into the saved one and not used any more. The caller sets a
    cookie for a device that had no session: see the returned user and ``device``.
    """
    found = user_by_secret_link(session, token)
    if found is None:
        return None
    target, identity = found
    identity.last_login_at = datetime.now(UTC)
    if device is not None and device.user_id != target.id:
        previous = session.get(User, device.user_id)
        if previous is not None and not is_saved(session, previous):
            merge_user(session, previous, target)
            if store is not None:
                store.invalidate(previous.pool)
        device.user_id = target.id
    session.flush()
    if store is not None:
        store.invalidate(target.pool)
    _log(session, target, "login")
    return target


def sign_in_with_identity(
    session: Session,
    device: DeviceSession | None,
    user: User,
    provider: str,
    identifier: str,
    store: MatrixStore | None = None,
) -> User:
    """Sign ``user`` (the profile of this device) in with a provider id, or attach the id.

    An id not yet known is attached to ``user``, which saves the profile. An id already
    attached to ``user`` changes nothing. An id of another profile moves the device into that
    profile; the anonymous profile of the device is merged into it, as with a secret link.
    Returns the profile the device uses now.
    """
    identity = session.scalar(
        select(UserIdentity).where(
            UserIdentity.provider == provider, UserIdentity.identifier == identifier
        )
    )
    if identity is None:
        first = not is_saved(session, user)
        try:
            with session.begin_nested():
                session.add(UserIdentity(user_id=user.id, provider=provider, identifier=identifier))
        except IntegrityError:  # the same id was attached by a parallel request: retry as known
            return sign_in_with_identity(session, device, user, provider, identifier, store)
        if first:
            _log(session, user, "profile_saved")
        return user
    identity.last_login_at = datetime.now(UTC)
    target = session.get(User, identity.user_id)
    if target is None:  # cannot happen with the foreign key; keep the device as it is
        return user
    if target.id != user.id and target.pool == user.pool:
        # A saved profile of the device is left as it is (it stays reachable by its own ways
        # in); only an anonymous one is merged into the profile the id belongs to.
        if not is_saved(session, user):
            merge_user(session, user, target)
            if store is not None:
                store.invalidate(user.pool)
        if device is not None:
            device.user_id = target.id
        session.flush()
        if store is not None:
            store.invalidate(target.pool)
        _log(session, target, "login")
    session.flush()
    return target


def sign_out(session: Session, device: DeviceSession) -> None:
    """End the session of this device."""
    session.delete(device)
    session.flush()
