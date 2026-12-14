"""Sign-in by a one-time link sent to an email address (world pool):
``POST /api/email/request`` sends the letter, ``POST /api/email/verify`` uses the link.

The answer to a request is the same whether or not the address has a profile.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from cinemate.api.deps import (
    get_current_user,
    get_db_session,
    get_matrix_store,
    language_from_request,
    session_token,
)
from cinemate.api.routes import _set_session_cookie
from cinemate.api.schemas import EmailRequestIn, LoginIn, OkOut, SessionOut
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import User
from cinemate.services.email_login import (
    POOL,
    EmailSettings,
    MailError,
    normalize_email,
    redeem_login_link,
    request_login_link,
)
from cinemate.services.users import create_device_session, get_device_session

router = APIRouter(prefix="/api/email")


def client_ip(request: Request) -> str:
    """The caller's address: the last ``X-Forwarded-For`` entry, i.e. the one the nearest
    reverse proxy added (entries before it can be forged by the client), else the socket peer."""
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[-1].strip()
    if forwarded:
        return forwarded[:64]
    return request.client.host if request.client else "unknown"


def _settings(request: Request) -> EmailSettings:
    settings = request.app.state.email_settings
    if settings is None:
        raise HTTPException(status_code=404, detail="email sign-in is off")
    return settings


@router.post("/request", response_model=OkOut)
def email_request(
    body: EmailRequestIn,
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[Session, Depends(get_db_session)],
) -> OkOut:
    """Send a sign-in link. ``404`` when the method is off or not for this pool, ``422`` for
    something that is not an address, ``429`` over the limits, ``503`` if sending fails."""
    settings = _settings(request)
    if user.pool != POOL:
        raise HTTPException(status_code=404, detail="email sign-in is off")
    email = normalize_email(body.email)
    if email is None:
        raise HTTPException(status_code=422, detail="invalid email")
    try:
        sent = request_login_link(
            session,
            settings,
            request.app.state.email_mailer,
            user,
            email,
            client_ip(request),
            language_from_request(request),
        )
    except MailError:
        # the request stays counted (an exception would roll it back): a broken mail server
        # must not be hammered
        session.commit()
        raise HTTPException(status_code=503, detail="could not send the letter") from None
    if not sent:
        raise HTTPException(status_code=429, detail="too many requests")
    return OkOut(ok=True)


@router.post("/verify", response_model=SessionOut)
def email_verify(
    body: LoginIn,
    request: Request,
    response: Response,
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
) -> SessionOut:
    """Use the link from the letter: this device now uses the profile of the address (or the
    address is attached to the profile that asked). ``404`` for an unknown, expired or used link."""
    settings = _settings(request)
    token = session_token(request)
    device = get_device_session(session, token) if token else None
    user = redeem_login_link(session, settings, device, body.token, store)
    if user is None:
        raise HTTPException(status_code=404, detail="unknown link")
    if device is None:
        _set_session_cookie(request, response, create_device_session(session, user))
    return SessionOut(user_id=user.id, pool=user.pool)
