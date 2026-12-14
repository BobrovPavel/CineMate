"""Passkey sign-in (both pools): ``/api/passkey/register/options`` and ``/register/verify`` add
a passkey to the profile of this device; ``/login/options`` and ``/login/verify`` sign in with
one. ``404`` everywhere when ``PUBLIC_BASE_URL`` is not set."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from cinemate.api.deps import get_current_user, get_db_session, get_matrix_store, session_token
from cinemate.api.routes import _set_session_cookie
from cinemate.api.schemas import OkOut, PasskeyIn, SessionOut
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import User
from cinemate.services.passkeys import (
    PasskeyBusy,
    PasskeyError,
    PasskeySettings,
    authentication_options,
    register_passkey,
    registration_options,
    sign_in_with_passkey,
)
from cinemate.services.users import create_device_session, get_device_session

router = APIRouter(prefix="/api/passkey")


def _settings(request: Request) -> PasskeySettings:
    settings = request.app.state.passkey_settings
    if settings is None:
        raise HTTPException(status_code=404, detail="passkeys are off")
    return settings


@router.post("/register/options")
def register_options(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> dict[str, Any]:
    """Options for ``navigator.credentials.create``. ``429`` when too many requests wait."""
    settings = _settings(request)
    try:
        return registration_options(session, settings, user)
    except PasskeyBusy:
        raise HTTPException(status_code=429, detail="too many requests") from None


@router.post("/register/verify", response_model=OkOut)
def register_verify(
    body: PasskeyIn,
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> OkOut:
    """Add the passkey to the profile. ``400`` when the answer does not check out; the used
    challenge is gone either way."""
    settings = _settings(request)
    try:
        register_passkey(session, settings, user, body.credential)
    except PasskeyError:
        session.commit()  # the challenge is spent even if the answer was wrong
        raise HTTPException(status_code=400, detail="passkey was not accepted") from None
    return OkOut(ok=True)


@router.post("/login/options")
def login_options(
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
) -> dict[str, Any]:
    """Options for ``navigator.credentials.get``; no session is needed."""
    settings = _settings(request)
    try:
        return authentication_options(session, settings)
    except PasskeyBusy:
        raise HTTPException(status_code=429, detail="too many requests") from None


@router.post("/login/verify", response_model=SessionOut)
def login_verify(
    body: PasskeyIn,
    request: Request,
    response: Response,
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> SessionOut:
    """Sign in: this device now uses the profile of the passkey. ``401`` for any answer that
    does not check out (unknown key, bad signature, used challenge, other pool)."""
    settings = _settings(request)
    token = session_token(request)
    device = get_device_session(session, token) if token else None
    try:
        user = sign_in_with_passkey(session, settings, device, body.credential, store)
    except PasskeyError:
        session.commit()  # the challenge is spent even if the answer was wrong
        raise HTTPException(status_code=401, detail="passkey was not accepted") from None
    if device is None:
        _set_session_cookie(request, response, create_device_session(session, user))
    return SessionOut(user_id=user.id, pool=user.pool)
