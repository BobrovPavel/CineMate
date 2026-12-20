"""Sign-in through Yandex ID, VK ID, Google and Telegram: ``/api/oauth/{provider}/start`` and
``/callback`` (Telegram: ``/api/oauth/telegram/widget`` and ``/callback``).

The browser is sent to the provider and comes back with a code (Telegram: the login widget
sends the signed data); the result is shown on the profile page (``/profile?oauth=ok`` or
``/profile?oauth_error=<reason>``). Each pool sees only its own methods.
"""

import hmac
import secrets
import urllib.parse
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response
from sqlalchemy.orm import Session

from cinemate.api.deps import (
    get_db_session,
    get_matrix_store,
    session_token,
)
from cinemate.db.matrix_store import MatrixStore
from cinemate.services.accounts import sign_in_with_identity
from cinemate.services.oauth import (
    TELEGRAM,
    OAuthError,
    OAuthSettings,
    fetch_identifier,
    start_auth,
    verify_telegram,
)
from cinemate.services.users import get_device_session, get_user_by_token

OAUTH_COOKIE = "cinemate_oauth"
OAUTH_COOKIE_MAX_AGE = 600
OAUTH_LANG_COOKIE = "cinemate_oauth_lang"

router = APIRouter(prefix="/api/oauth")


def _back(request: Request, reason: str | None) -> RedirectResponse:
    """Back to the profile page in the language the sign-in started on (Russian is under /ru)."""
    prefix = "/ru" if request.cookies.get(OAUTH_LANG_COOKIE) == "ru" else ""
    query = "oauth=ok" if reason is None else f"oauth_error={reason}"
    response = RedirectResponse(f"{prefix}/profile?{query}", status_code=302)
    response.delete_cookie(OAUTH_COOKIE, path="/api/oauth")
    response.delete_cookie(OAUTH_LANG_COOKIE, path="/api/oauth")
    return response


def _settings(request: Request) -> OAuthSettings:
    return request.app.state.oauth_settings


@router.get("/{provider}/start")
def oauth_start(
    provider: str,
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
    lang: str = "",
) -> RedirectResponse:
    """Send the browser to the provider. ``404`` for a provider that is off or not for the pool."""
    settings = _settings(request)
    token = session_token(request)
    user = get_user_by_token(session, token) if token else None
    if provider == TELEGRAM or provider not in settings.providers:
        raise HTTPException(status_code=404, detail="unknown provider")
    if user is not None and provider not in settings.enabled(user.pool):
        raise HTTPException(status_code=404, detail="unknown provider")
    if user is None:
        return _back(request, "session")
    started = start_auth(settings, provider)
    response = RedirectResponse(started.url, status_code=302)
    _set_state_cookie(request, response, provider, started.state, started.verifier)
    if lang == "ru":
        response.set_cookie(
            OAUTH_LANG_COOKIE,
            lang,
            max_age=OAUTH_COOKIE_MAX_AGE,
            httponly=True,
            samesite="lax",
            path="/api/oauth",
            secure=request.app.state.cookie_secure,
        )
    return response


def _set_state_cookie(
    request: Request, response: Response, provider: str, state: str, verifier: str
) -> None:
    response.set_cookie(
        OAUTH_COOKIE,
        f"{provider}.{state}.{verifier}",
        max_age=OAUTH_COOKIE_MAX_AGE,
        path="/api/oauth",
        httponly=True,
        samesite="lax",
        secure=request.app.state.cookie_secure,
    )


@router.get("/telegram/widget")
def telegram_widget(
    request: Request,
    session: Annotated[Session, Depends(get_db_session)],
) -> JSONResponse:
    """Bot name and return address for the Telegram login widget; the address carries a fresh
    ``state`` that is also kept in a cookie. ``404`` when Telegram is off or not for the pool."""
    settings = _settings(request)
    token = session_token(request)
    user = get_user_by_token(session, token) if token else None
    if user is None:
        raise HTTPException(status_code=401, detail="no session")
    if TELEGRAM not in settings.enabled(user.pool):
        raise HTTPException(status_code=404, detail="unknown provider")
    state = secrets.token_urlsafe(24)
    query = urllib.parse.urlencode({"state": state})
    response = JSONResponse(
        {
            "bot": settings.providers[TELEGRAM].client_id,
            "auth_url": f"{settings.redirect_uri(TELEGRAM)}?{query}",
        }
    )
    _set_state_cookie(request, response, TELEGRAM, state, "-")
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
        response = _back(request, "state")
        del response.headers["set-cookie"]  # a stray request must not end a running login
        return response
    verifier = parts[2]
    if provider == TELEGRAM:
        return _telegram_callback(request, session, store, settings)
    if error:  # the person declined, or the provider refused
        return _back(request, "denied" if error == "access_denied" else "failed")
    if not code:
        return _back(request, "failed")
    token = session_token(request)
    user = get_user_by_token(session, token) if token else None
    if user is None:
        return _back(request, "session")
    if provider not in settings.enabled(user.pool):
        raise HTTPException(status_code=404, detail="unknown provider")
    http = request.app.state.oauth_http
    try:
        identifier = fetch_identifier(
            settings, provider, code, verifier, http, state=state, device_id=device_id
        )
    except OAuthError:
        return _back(request, "failed")
    device = get_device_session(session, token) if token else None
    sign_in_with_identity(session, device, user, provider, identifier, store)
    return _back(request, None)


def _telegram_callback(
    request: Request, session: Session, store: MatrixStore, settings: OAuthSettings
) -> RedirectResponse:
    """The widget sent the signed data in the query; check it and sign in with the Telegram ID."""
    token = session_token(request)
    user = get_user_by_token(session, token) if token else None
    if user is None:
        return _back(request, "session")
    if TELEGRAM not in settings.enabled(user.pool):
        raise HTTPException(status_code=404, detail="unknown provider")
    try:
        identifier = verify_telegram(settings, dict(request.query_params))
    except OAuthError:
        return _back(request, "failed")
    device = get_device_session(session, token) if token else None
    sign_in_with_identity(session, device, user, TELEGRAM, identifier, store)
    return _back(request, None)
