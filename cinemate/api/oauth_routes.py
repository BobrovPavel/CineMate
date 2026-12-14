"""Sign-in through Yandex ID and VK ID: ``/api/oauth/{provider}/start`` and ``/callback``.

The browser is sent to the provider and comes back with a code; the result is shown on the
profile page (``/profile?oauth=ok`` or ``/profile?oauth_error=<reason>``).
"""

import hmac
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from cinemate.api.deps import (
    get_db_session,
    get_matrix_store,
    session_token,
)
from cinemate.db.matrix_store import MatrixStore
from cinemate.services.accounts import sign_in_with_identity
from cinemate.services.oauth import (
    OAuthError,
    OAuthSettings,
    fetch_identifier,
    start_auth,
)
from cinemate.services.users import get_device_session, get_user_by_token

OAUTH_COOKIE = "cinemate_oauth"
OAUTH_COOKIE_MAX_AGE = 600
RU_POOL = "ru"

router = APIRouter(prefix="/api/oauth")


def _back(reason: str | None) -> RedirectResponse:
    target = "/profile?oauth=ok" if reason is None else f"/profile?oauth_error={reason}"
    response = RedirectResponse(target, status_code=302)
    response.delete_cookie(OAUTH_COOKIE, path="/api/oauth")
    return response


def _settings(request: Request) -> OAuthSettings:
    return request.app.state.oauth_settings


@router.get("/{provider}/start")
def oauth_start(
    provider: str,
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
) -> RedirectResponse:
    """Send the browser to the provider. ``404`` for a provider that is off or not for the pool."""
    settings = _settings(request)
    token = session_token(request)
    user = get_user_by_token(session, token) if token else None
    if provider not in settings.providers or (user is not None and user.pool != RU_POOL):
        raise HTTPException(status_code=404, detail="unknown provider")
    if user is None:
        return _back("session")
    started = start_auth(settings, provider)
    response = RedirectResponse(started.url, status_code=302)
    response.set_cookie(
        OAUTH_COOKIE,
        f"{provider}.{started.state}.{started.verifier}",
        max_age=OAUTH_COOKIE_MAX_AGE,
        path="/api/oauth",
        httponly=True,
        samesite="lax",
        secure=request.app.state.cookie_secure,
    )
    return response


@router.get("/{provider}/callback")
def oauth_callback(
    provider: str,
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
    store: Annotated[MatrixStore, Depends(get_matrix_store)],
    code: str = "",
    state: str = "",
    error: str = "",
    device_id: str = "",
) -> RedirectResponse:
    """Finish the sign-in: attach the provider id to this profile or enter the profile it
    already belongs to. Every failure goes back to the profile page with a reason."""
    settings = _settings(request)
    if provider not in settings.providers:
        raise HTTPException(status_code=404, detail="unknown provider")
    parts = request.cookies.get(OAUTH_COOKIE, "").split(".")
    if (
        len(parts) != 3
        or parts[0] != provider
        or not state
        or not hmac.compare_digest(parts[1], state)
    ):
        response = _back("state")
        del response.headers["set-cookie"]  # a stray request must not end a running login
        return response
    verifier = parts[2]
    if error:  # the person declined, or the provider refused
        return _back("denied" if error == "access_denied" else "failed")
    if not code:
        return _back("failed")
    token = session_token(request)
    user = get_user_by_token(session, token) if token else None
    if user is None:
        return _back("session")
    if user.pool != RU_POOL:
        raise HTTPException(status_code=404, detail="unknown provider")
    http = request.app.state.oauth_http
    try:
        identifier = fetch_identifier(
            settings, provider, code, verifier, http, state=state, device_id=device_id
        )
    except OAuthError:
        return _back("failed")
    device = get_device_session(session, token) if token else None
    sign_in_with_identity(session, device, user, provider, identifier, store)
    return _back(None)
