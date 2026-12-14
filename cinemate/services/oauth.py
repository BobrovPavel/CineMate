"""Sign-in through Yandex ID (OAuth 2.0 code flow) and VK ID (OAuth 2.1 with PKCE).

Only the provider's user id is read and kept: no email, phone or name is requested or stored.
Providers are configured by environment variables and are hidden without them. The network is
reached through an injectable ``HttpJson`` so tests substitute the providers.
"""

import base64
import hashlib
import json
import secrets
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass

YANDEX = "yandex"
VK = "vk"
PROVIDERS = (YANDEX, VK)
TIMEOUT = 10.0

# (method, url, form data or None, headers) -> parsed JSON object; raises OAuthError
HttpJson = Callable[[str, str, Mapping[str, str] | None, Mapping[str, str]], dict]


class OAuthError(Exception):
    """A provider request failed or answered without a user id. Never carries secrets."""


@dataclass(frozen=True)
class ProviderConfig:
    name: str
    client_id: str
    client_secret: str  # empty for VK ID: the PKCE verifier replaces it


@dataclass(frozen=True)
class OAuthSettings:
    """Applications of the providers and the public address that return URLs are built on."""

    base_url: str
    providers: Mapping[str, ProviderConfig]

    @classmethod
    def from_env(cls, environ: Mapping[str, str]) -> "OAuthSettings":
        """``PUBLIC_BASE_URL`` plus ``YANDEX_CLIENT_ID``/``YANDEX_CLIENT_SECRET`` and
        ``VK_CLIENT_ID``. A provider without its settings (or without the base URL) is off."""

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
        return cls(base, found)

    def enabled(self) -> list[str]:
        return [p for p in PROVIDERS if p in self.providers]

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
    if provider == VK:
        params["code_challenge"] = _code_challenge(verifier)
        params["code_challenge_method"] = "S256"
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
