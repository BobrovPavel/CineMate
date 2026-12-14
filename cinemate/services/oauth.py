"""Sign-in through Yandex ID, VK ID (ru pool), Google and Telegram (world pool).

Yandex ID is the OAuth 2.0 code flow, VK ID and Google are the code flow with PKCE (Google as
OpenID Connect, only the ``sub`` claim is read), Telegram is the login widget whose signed data
is checked with the bot token. Only the provider's user id is read and kept: no email, phone
or name is requested or stored. Providers are configured by environment variables and are
hidden without them. The network is reached through an injectable ``HttpJson`` so tests
substitute the providers.
"""

import base64
import hashlib
import hmac
import json
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass

YANDEX = "yandex"
VK = "vk"
GOOGLE = "google"
TELEGRAM = "telegram"
PROVIDERS = (YANDEX, VK, GOOGLE, TELEGRAM)
# Which sign-in methods each pool of users may see (docs/VISION.md, "Аккаунты")
POOL_PROVIDERS = {"ru": (YANDEX, VK), "world": (GOOGLE, TELEGRAM)}
TIMEOUT = 10.0
GOOGLE_ISSUERS = ("https://accounts.google.com", "accounts.google.com")
# Fields of the Telegram widget data that are signed (anything else, e.g. our ``state``, is not)
TELEGRAM_FIELDS = ("id", "first_name", "last_name", "username", "photo_url", "auth_date")
TELEGRAM_MAX_AGE = 600  # seconds: older widget data is a replay
TELEGRAM_MAX_SKEW = 60

# (method, url, form data or None, headers) -> parsed JSON object; raises OAuthError
HttpJson = Callable[[str, str, Mapping[str, str] | None, Mapping[str, str]], dict]


class OAuthError(Exception):
    """A provider request failed or answered without a user id. Never carries secrets."""


@dataclass(frozen=True)
class ProviderConfig:
    name: str
    client_id: str
    # empty for VK ID: the PKCE verifier replaces it. Telegram: client_id is the bot username,
    # client_secret the bot token
    client_secret: str


@dataclass(frozen=True)
class OAuthSettings:
    """Applications of the providers and the public address that return URLs are built on."""

    base_url: str
    providers: Mapping[str, ProviderConfig]

    @classmethod
    def from_env(cls, environ: Mapping[str, str]) -> "OAuthSettings":
        """``PUBLIC_BASE_URL`` plus ``YANDEX_CLIENT_ID``/``YANDEX_CLIENT_SECRET`` and
        ``VK_CLIENT_ID``, ``GOOGLE_CLIENT_ID``/``GOOGLE_CLIENT_SECRET`` and
        ``TELEGRAM_BOT_USERNAME``/``TELEGRAM_BOT_TOKEN``. A provider without its settings (or
        without the base URL) is off."""

        def get(name: str) -> str:
            return environ.get(name, "").strip()

        base = get("PUBLIC_BASE_URL").rstrip("/")
        found: dict[str, ProviderConfig] = {}
        if base and get("YANDEX_CLIENT_ID") and get("YANDEX_CLIENT_SECRET"):
            found[YANDEX] = ProviderConfig(
                YANDEX, get("YANDEX_CLIENT_ID"), get("YANDEX_CLIENT_SECRET")
            )
        if base and get("VK_CLIENT_ID"):
            found[VK] = ProviderConfig(VK, get("VK_CLIENT_ID"), "")
        if base and get("GOOGLE_CLIENT_ID") and get("GOOGLE_CLIENT_SECRET"):
            found[GOOGLE] = ProviderConfig(
                GOOGLE, get("GOOGLE_CLIENT_ID"), get("GOOGLE_CLIENT_SECRET")
            )
        if base and get("TELEGRAM_BOT_USERNAME") and get("TELEGRAM_BOT_TOKEN"):
            found[TELEGRAM] = ProviderConfig(
                TELEGRAM, get("TELEGRAM_BOT_USERNAME").lstrip("@"), get("TELEGRAM_BOT_TOKEN")
            )
        return cls(base, found)

    def enabled(self, pool: str | None = None) -> list[str]:
        """Configured methods; with ``pool`` only those that pool of users may use."""
        allowed = PROVIDERS if pool is None else POOL_PROVIDERS.get(pool, ())
        return [p for p in PROVIDERS if p in self.providers and p in allowed]

    def redirect_uri(self, provider: str) -> str:
        return f"{self.base_url}/api/oauth/{provider}/callback"


@dataclass(frozen=True)
class AuthStart:
    url: str
    state: str
    verifier: str  # PKCE code verifier (also kept for Yandex, unused there)


def _code_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def start_auth(settings: OAuthSettings, provider: str) -> AuthStart:
    """The provider's authorization URL with a fresh ``state`` (and PKCE for VK ID)."""
    config = settings.providers[provider]
    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(48)  # 64 characters, within the 43..128 PKCE range
    params = {
        "response_type": "code",
        "client_id": config.client_id,
        "redirect_uri": settings.redirect_uri(provider),
        "state": state,
    }
    if provider in (VK, GOOGLE):
        params["code_challenge"] = _code_challenge(verifier)
        params["code_challenge_method"] = "S256"
    if provider == GOOGLE:
        params["scope"] = "openid"  # only ``sub``: no email and no profile
        base = "https://accounts.google.com/o/oauth2/v2/auth"
    elif provider == VK:
        base = "https://id.vk.com/authorize"
    else:
        base = "https://oauth.yandex.ru/authorize"
    return AuthStart(f"{base}?{urllib.parse.urlencode(params)}", state, verifier)


def fetch_identifier(
    settings: OAuthSettings,
    provider: str,
    code: str,
    verifier: str,
    http: HttpJson,
    state: str = "",
    device_id: str = "",
) -> str:
    """Exchange the authorization ``code`` and return the provider's user id."""
    config = settings.providers[provider]
    redirect_uri = settings.redirect_uri(provider)
    if provider == YANDEX:
        token = http(
            "POST",
            "https://oauth.yandex.ru/token",
            {
                "grant_type": "authorization_code",
                "code": code,
                "client_id": config.client_id,
                "client_secret": config.client_secret,
            },
            {},
        ).get("access_token")
        if not isinstance(token, str) or not token:
            raise OAuthError("no access token")
        info = http(
            "GET",
            "https://login.yandex.ru/info?format=json",
            None,
            {"Authorization": f"OAuth {token}"},
        )
        value = info.get("id")
    elif provider == GOOGLE:
        data = http(
            "POST",
            "https://oauth2.googleapis.com/token",
            {
                "grant_type": "authorization_code",
                "code": code,
                "code_verifier": verifier,
                "client_id": config.client_id,
                "client_secret": config.client_secret,
                "redirect_uri": redirect_uri,
            },
            {},
        )
        value = _google_subject(data.get("id_token"), config.client_id)
    else:
        data = http(
            "POST",
            "https://id.vk.com/oauth2/auth",
            {
                "grant_type": "authorization_code",
                "code": code,
                "code_verifier": verifier,
                "client_id": config.client_id,
                "device_id": device_id,
                "redirect_uri": redirect_uri,
                "state": state,
            },
            {},
        )
        value = data.get("user_id")
    identifier = str(value).strip() if isinstance(value, str | int) else ""
    if not identifier or len(identifier) > 128:
        raise OAuthError("no user id")
    return identifier


def _google_subject(id_token: object, client_id: str) -> str | None:
    """``sub`` of an ID token received straight from Google's token endpoint over TLS (OpenID
    Connect Core 3.1.3.7 allows skipping the signature check then); issuer, audience and expiry
    are still checked."""
    if not isinstance(id_token, str) or id_token.count(".") != 2:
        raise OAuthError("no id token")
    try:
        payload = id_token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except ValueError:
        raise OAuthError("bad id token") from None
    if not isinstance(claims, dict):
        raise OAuthError("bad id token")
    audience = claims.get("aud")
    audiences = audience if isinstance(audience, list) else [audience]
    expires = claims.get("exp")
    if (
        claims.get("iss") not in GOOGLE_ISSUERS
        or client_id not in audiences
        or not isinstance(expires, int | float)
        or expires < time.time()
    ):
        raise OAuthError("id token rejected")
    return claims.get("sub")


def verify_telegram(
    settings: OAuthSettings, params: Mapping[str, str], now: float | None = None
) -> str:
    """Telegram ID from the login widget's data, after checking the signature (HMAC-SHA256 with
    a key made of the bot token) and that the data is fresh."""
    config = settings.providers[TELEGRAM]
    given = params.get("hash", "")
    fields = {k: params[k] for k in TELEGRAM_FIELDS if k in params}
    check = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    key = hashlib.sha256(config.client_secret.encode()).digest()
    expected = hmac.new(key, check.encode(), hashlib.sha256).hexdigest()
    if not given or not hmac.compare_digest(expected, given.lower()):
        raise OAuthError("bad signature")
    try:
        age = (time.time() if now is None else now) - int(fields["auth_date"])
    except (KeyError, ValueError):
        raise OAuthError("no auth date") from None
    if age > TELEGRAM_MAX_AGE or age < -TELEGRAM_MAX_SKEW:
        raise OAuthError("stale data")
    identifier = fields.get("id", "").strip()
    if not identifier.isdigit() or len(identifier) > 128:
        raise OAuthError("no user id")
    return identifier


def urllib_http_json(
    method: str, url: str, data: Mapping[str, str] | None, headers: Mapping[str, str]
) -> dict:
    """Default ``HttpJson``. Errors become ``OAuthError`` without the request or its secrets."""
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    request = urllib.request.Request(url, data=body, method=method, headers=dict(headers))
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:  # noqa: S310
            parsed = json.loads(response.read())
    except (urllib.error.URLError, OSError, ValueError):
        raise OAuthError("provider request failed") from None
    if not isinstance(parsed, dict):
        raise OAuthError("unexpected provider answer")
    return parsed
