"""Sign-in with a passkey (WebAuthn): fingerprint, Face ID or the device PIN.

The relying party is the site itself (``PUBLIC_BASE_URL``: its host is the RP id, its origin the
only allowed origin). The database keeps the credential id and the public key, nothing else:
no names, no biometrics. Each challenge lives 5 minutes and works once. A passkey is also a row
of ``user_identities`` (provider ``passkey``), so signing in and merging the anonymous profile
of the device work as for the other methods. Functions flush; the caller commits.
"""

import base64
import hashlib
import json
import logging
import secrets
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import (
    DeviceSession,
    PasskeyChallenge,
    PasskeyCredential,
    User,
    UserIdentity,
)
from cinemate.services.accounts import _log, is_saved, merge_user
from cinemate.services.users import aware

log = logging.getLogger(__name__)

PASSKEY = "passkey"
REGISTER = "register"
LOGIN = "login"
CHALLENGE_TTL = timedelta(minutes=5)
MAX_LIVE_CHALLENGES = 5000  # unauthenticated sign-in requests cannot grow the table without bound
MAX_PER_PROFILE = 10
RP_NAME = "CineMate"


class PasskeyError(Exception):
    """The answer of the device is wrong, expired, repeated or for another site. Carries no
    secrets."""


class PasskeyBusy(Exception):
    """Too many challenges are waiting."""


@dataclass(frozen=True)
class PasskeySettings:
    rp_id: str
    origin: str

    @classmethod
    def from_env(cls, environ: Mapping[str, str]) -> "PasskeySettings | None":
        """From ``PUBLIC_BASE_URL``; without it (or without a host) passkeys are off."""
        base = environ.get("PUBLIC_BASE_URL", "").strip()
        parts = urlsplit(base)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            return None
        host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
        port = f":{parts.port}" if parts.port else ""
        return cls(rp_id=parts.hostname, origin=f"{parts.scheme}://{host}{port}")


def _now() -> datetime:
    return datetime.now(UTC)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(value: str) -> bytes:
    try:
        return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except (ValueError, TypeError):
        raise PasskeyError("bad encoding") from None


def credential_identifier(credential_id: str) -> str:
    """What ``user_identities`` keeps for a credential: a hash of its id."""
    return hashlib.sha256(credential_id.encode()).hexdigest()


def _store_challenge(
    session: Session, purpose: str, user: User | None, challenge: bytes, now: datetime
) -> None:
    session.execute(delete(PasskeyChallenge).where(PasskeyChallenge.expires_at <= now))
    live = session.scalar(select(func.count()).select_from(PasskeyChallenge)) or 0
    if live >= MAX_LIVE_CHALLENGES:
        raise PasskeyBusy
    session.add(
        PasskeyChallenge(
            challenge=_b64(challenge),
            purpose=purpose,
            user_id=user.id if user is not None else None,
            expires_at=now + CHALLENGE_TTL,
        )
    )
    session.flush()


def _consume_challenge(
    session: Session, credential: Mapping[str, Any], purpose: str, user: User | None, now: datetime
) -> bytes:
    """The challenge the device signed, deleted from the table; ``PasskeyError`` if it is
    unknown, expired, used already or issued for something else."""
    try:
        client_data = json.loads(_unb64(credential["response"]["clientDataJSON"]))
        value = client_data["challenge"]
    except (KeyError, TypeError, ValueError):
        raise PasskeyError("bad client data") from None
    if not isinstance(value, str):
        raise PasskeyError("bad client data")
    row = session.scalar(select(PasskeyChallenge).where(PasskeyChallenge.challenge == value))
    if row is None or row.purpose != purpose or aware(row.expires_at) <= now:
        raise PasskeyError("unknown challenge")
    if purpose == REGISTER and (user is None or row.user_id != user.id):
        raise PasskeyError("unknown challenge")
    # One winner among parallel requests: only the one that deletes the row goes on.
    deleted = session.execute(delete(PasskeyChallenge).where(PasskeyChallenge.id == row.id))
    if deleted.rowcount != 1:
        raise PasskeyError("unknown challenge")
    return _unb64(value)


def registration_options(
    session: Session, settings: PasskeySettings, user: User, now: datetime | None = None
) -> dict[str, Any]:
    """Options for ``navigator.credentials.create`` that add a passkey to ``user``'s profile.
    ``PasskeyBusy`` when too many challenges wait."""
    moment = now or _now()
    existing = list(
        session.scalars(
            select(PasskeyCredential.credential_id)
            .join(UserIdentity, UserIdentity.id == PasskeyCredential.identity_id)
            .where(UserIdentity.user_id == user.id)
        )
    )
    options = generate_registration_options(
        rp_id=settings.rp_id,
        rp_name=RP_NAME,
        user_id=secrets.token_bytes(16),  # not tied to the profile: nothing to link keys by
        user_name=RP_NAME,
        user_display_name=RP_NAME,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[
            PublicKeyCredentialDescriptor(id=_unb64(c)) for c in existing[:MAX_PER_PROFILE]
        ],
    )
    _store_challenge(session, REGISTER, user, options.challenge, moment)
    return json.loads(options_to_json(options))


def register_passkey(
    session: Session,
    settings: PasskeySettings,
    user: User,
    credential: Mapping[str, Any],
    now: datetime | None = None,
) -> None:
    """Check the answer of the device and attach the new passkey to ``user`` (which saves the
    profile). Raises ``PasskeyError`` for anything that does not check out."""
    moment = now or _now()
    challenge = _consume_challenge(session, credential, REGISTER, user, moment)
    try:
        verified = verify_registration_response(
            credential=dict(credential),
            expected_challenge=challenge,
            expected_rp_id=settings.rp_id,
            expected_origin=settings.origin,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, KeyError, TypeError):
        raise PasskeyError("registration did not verify") from None
    credential_id = _b64(verified.credential_id)
    count = (
        session.scalar(
            select(func.count())
            .select_from(UserIdentity)
            .where(UserIdentity.user_id == user.id, UserIdentity.provider == PASSKEY)
        )
        or 0
    )
    if count >= MAX_PER_PROFILE:
        raise PasskeyError("too many passkeys")
    first = not is_saved(session, user)
    try:
        with session.begin_nested():
            identity = UserIdentity(
                user_id=user.id, provider=PASSKEY, identifier=credential_identifier(credential_id)
            )
            session.add(identity)
            session.flush()
            session.add(
                PasskeyCredential(
                    identity_id=identity.id,
                    credential_id=credential_id,
                    public_key=verified.credential_public_key,
                    sign_count=verified.sign_count,
                )
            )
    except IntegrityError:  # this credential is already registered
        raise PasskeyError("credential exists") from None
    if first:
        _log(session, user, "profile_saved")


def authentication_options(
    session: Session, settings: PasskeySettings, now: datetime | None = None
) -> dict[str, Any]:
    """Options for ``navigator.credentials.get`` without a list of keys: the device offers its
    passkeys for this site. ``PasskeyBusy`` when too many challenges wait."""
    options = generate_authentication_options(
        rp_id=settings.rp_id, user_verification=UserVerificationRequirement.REQUIRED
    )
    _store_challenge(session, LOGIN, None, options.challenge, now or _now())
    return json.loads(options_to_json(options))


def sign_in_with_passkey(
    session: Session,
    settings: PasskeySettings,
    device: DeviceSession | None,
    credential: Mapping[str, Any],
    store: MatrixStore | None = None,
    now: datetime | None = None,
) -> User:
    """Check the signature and sign this device in to the profile the passkey belongs to.

    The anonymous profile of the device (one without a sign-in method) is merged into it, as
    with a secret link. The caller sets a cookie when ``device`` is ``None``. Raises
    ``PasskeyError`` for an unknown key, a wrong signature, a used challenge or a passkey of the
    other pool.
    """
    moment = now or _now()
    challenge = _consume_challenge(session, credential, LOGIN, None, moment)
    raw_id = credential.get("rawId") if isinstance(credential, Mapping) else None
    if not isinstance(raw_id, str):
        raise PasskeyError("bad credential")
    credential_id = _b64(_unb64(raw_id))
    stored = session.scalar(
        select(PasskeyCredential).where(PasskeyCredential.credential_id == credential_id)
    )
    if stored is None:
        raise PasskeyError("unknown passkey")
    try:
        verified = verify_authentication_response(
            credential=dict(credential),
            expected_challenge=challenge,
            expected_rp_id=settings.rp_id,
            expected_origin=settings.origin,
            credential_public_key=stored.public_key,
            credential_current_sign_count=stored.sign_count,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, KeyError, TypeError):
        raise PasskeyError("signature did not verify") from None
    identity = session.get(UserIdentity, stored.identity_id)
    target = session.get(User, identity.user_id) if identity is not None else None
    if identity is None or target is None:
        raise PasskeyError("unknown passkey")
    previous = session.get(User, device.user_id) if device is not None else None
    if previous is not None and previous.pool != target.pool:
        raise PasskeyError("passkey of another pool")
    stored.sign_count = verified.new_sign_count
    identity.last_login_at = moment
    if device is not None and (previous is None or previous.id != target.id):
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
