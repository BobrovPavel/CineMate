"""Sign-in by a one-time link sent to an email address (world pool).

The address is used only to send the letter. The database keeps an HMAC of the normalised
address (key from ``EMAIL_HMAC_KEY``) as the identity, and the link as a SHA-256 hash. A link
works once and for 15 minutes. At most 3 letters an hour go to one address and 10 an hour are
requested from one IP; the answer does not depend on whether the address has a profile. The
letter is sent through an injectable ``Mailer`` (SMTP by default) so tests substitute it.
"""

import hashlib
import hmac
import logging
import re
import secrets
import smtplib
import ssl
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from html import escape

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import DeviceSession, EmailLoginToken, User, UserIdentity
from cinemate.services.accounts import _log, sign_in_with_identity
from cinemate.services.users import aware, hash_token

log = logging.getLogger(__name__)

EMAIL = "email"
POOL = "world"
LINK_TTL = timedelta(minutes=15)
WINDOW = timedelta(hours=1)
MAX_PER_EMAIL = 3
MAX_PER_IP = 10
KEEP_ROWS = timedelta(days=1)
SMTP_TIMEOUT = 15.0
MAX_EMAIL_LENGTH = 254
MIN_KEY_LENGTH = 32  # a short key lets stored hashes be guessed offline from lists of addresses
_EMAIL_RE = re.compile(r"^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$")

Mailer = Callable[[EmailMessage], None]


class MailError(Exception):
    """The letter could not be sent. Never carries the address or SMTP credentials."""


@dataclass(frozen=True)
class EmailSettings:
    """SMTP access, the sender and the secret key for hashing addresses."""

    base_url: str
    hmac_key: str
    host: str
    port: int
    user: str
    password: str
    sender: str

    @classmethod
    def from_env(cls, environ: Mapping[str, str]) -> "EmailSettings | None":
        """``PUBLIC_BASE_URL``, ``EMAIL_HMAC_KEY``, ``SMTP_HOST``, ``SMTP_PORT`` (default 587;
        465 means implicit TLS, others STARTTLS), ``SMTP_USER``, ``SMTP_PASSWORD`` and
        ``SMTP_FROM``. Without any of them (but the port), or with an ``EMAIL_HMAC_KEY`` shorter
        than 32 characters, the method is off: ``None``."""

        def get(name: str) -> str:
            return environ.get(name, "").strip()

        values = [get(n) for n in ("PUBLIC_BASE_URL", "EMAIL_HMAC_KEY", "SMTP_HOST")]
        values += [get("SMTP_USER"), environ.get("SMTP_PASSWORD", ""), get("SMTP_FROM")]
        if not all(values) or len(values[1]) < MIN_KEY_LENGTH:
            return None
        try:
            port = int(get("SMTP_PORT") or 587)
        except ValueError:
            return None
        base, key, host, user, password, sender = values
        return cls(base.rstrip("/"), key, host, port, user, password, sender)


def normalize_email(raw: str) -> str | None:
    """The address as it is hashed (trimmed, lower case), or ``None`` if it is not an address."""
    value = raw.strip().lower()
    if not value or len(value) > MAX_EMAIL_LENGTH or not _EMAIL_RE.match(value):
        return None
    return value


def _hmac(settings: EmailSettings, purpose: str, value: str) -> str:
    return hmac.new(
        settings.hmac_key.encode(), f"{purpose}:{value}".encode(), hashlib.sha256
    ).hexdigest()


def email_identifier(settings: EmailSettings, normalized: str) -> str:
    """What ``user_identities`` keeps for an address."""
    return _hmac(settings, "email", normalized)


def link_url(settings: EmailSettings, token: str, lang: str = "en") -> str:
    """The letter's link: English pages live at the root, Russian ones under ``/ru``."""
    prefix = "/ru" if lang == "ru" else ""
    return f"{settings.base_url}{prefix}/login/email/{token}"


_TEXTS = {
    "ru": {
        "subject": "Вход в CineMate",
        "intro": "Чтобы войти в CineMate, откройте ссылку:",
        "valid": "Ссылка одноразовая и действует 15 минут.",
        "ignore": "Если вы не просили вход, просто проигнорируйте письмо.",
        "button": "Войти в CineMate",
    },
    "en": {
        "subject": "Sign in to CineMate",
        "intro": "To sign in to CineMate, open this link:",
        "valid": "The link works once and for 15 minutes.",
        "ignore": "If you did not ask to sign in, just ignore this letter.",
        "button": "Sign in to CineMate",
    },
}


def build_message(settings: EmailSettings, to: str, url: str, lang: str) -> EmailMessage:
    """The letter in Russian or English: plain text plus a small HTML part with no images and no
    tracking (the link is the real address, not a redirect)."""
    text = _TEXTS["ru" if lang == "ru" else "en"]
    message = EmailMessage()
    message["Subject"] = text["subject"]
    message["From"] = settings.sender
    message["To"] = to
    message.set_content(f"{text['intro']}\n\n{url}\n\n{text['valid']}\n{text['ignore']}\n")
    safe = escape(url, quote=True)
    message.add_alternative(
        '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1a1a1f;'
        'max-width:480px;margin:0 auto;padding:24px">'
        f'<p style="margin:0 0 16px">{escape(text["intro"])}</p>'
        f'<p style="margin:0 0 16px"><a href="{safe}" style="display:inline-block;'
        "background:#4a3fd6;color:#ffffff;text-decoration:none;border-radius:999px;"
        f'padding:12px 24px">{escape(text["button"])}</a></p>'
        f'<p style="margin:0 0 8px;color:#55555f">{escape(text["valid"])}</p>'
        f'<p style="margin:0;color:#55555f">{escape(text["ignore"])}</p></div>',
        subtype="html",
    )
    return message


def smtp_mailer(settings: EmailSettings) -> Mailer:
    """Default ``Mailer``: SMTP with TLS. Errors become ``MailError`` without details."""

    def send(message: EmailMessage) -> None:
        context = ssl.create_default_context()
        try:
            if settings.port == 465:
                with smtplib.SMTP_SSL(
                    settings.host, settings.port, timeout=SMTP_TIMEOUT, context=context
                ) as smtp:
                    smtp.login(settings.user, settings.password)
                    smtp.send_message(message)
            else:
                with smtplib.SMTP(settings.host, settings.port, timeout=SMTP_TIMEOUT) as smtp:
                    smtp.starttls(context=context)
                    smtp.login(settings.user, settings.password)
                    smtp.send_message(message)
        except (smtplib.SMTPException, OSError) as error:
            # class and SMTP code only: never the address, the password or the server's text
            log.warning(
                "email sign-in: SMTP send failed: %s %s",
                type(error).__name__,
                getattr(error, "smtp_code", ""),
            )
            raise MailError("could not send the letter") from None

    return send


def _now() -> datetime:
    return datetime.now(UTC)


def request_login_link(
    session: Session,
    settings: EmailSettings,
    mailer: Mailer,
    user: User,
    email: str,
    ip: str,
    lang: str,
    now: datetime | None = None,
) -> bool:
    """Send a sign-in link to ``email`` for the profile ``user`` (of this device).

    Returns ``False`` when a limit is hit (nothing is sent). The result never depends on
    whether the address has a profile. ``email`` must be normalised. Raises ``MailError`` if
    the letter cannot be sent; the caller decides whether the request still counts.
    """
    moment = now or _now()
    session.execute(delete(EmailLoginToken).where(EmailLoginToken.created_at < moment - KEEP_ROWS))
    email_hash = email_identifier(settings, email)
    ip_hash = _hmac(settings, "ip", ip)
    since = moment - WINDOW

    def recent(column, value: str) -> int:
        return (
            session.scalar(
                select(func.count())
                .select_from(EmailLoginToken)
                .where(column == value, EmailLoginToken.created_at > since)
            )
            or 0
        )

    if (
        recent(EmailLoginToken.email_hash, email_hash) >= MAX_PER_EMAIL
        or recent(EmailLoginToken.ip_hash, ip_hash) >= MAX_PER_IP
    ):
        return False
    token = secrets.token_urlsafe(32)
    session.add(
        EmailLoginToken(
            token_hash=hash_token(token),
            email_hash=email_hash,
            ip_hash=ip_hash,
            user_id=user.id,
            created_at=moment,
            expires_at=moment + LINK_TTL,
        )
    )
    session.flush()
    mailer(build_message(settings, email, link_url(settings, token, lang), lang))
    return True


def redeem_login_link(
    session: Session,
    settings: EmailSettings,
    device: DeviceSession | None,
    token: str,
    store: MatrixStore | None = None,
    now: datetime | None = None,
) -> User | None:
    """Use a link: sign this device in to the profile of the address, or attach the address to
    the profile that asked for the link (it becomes saved). ``None`` if the link is unknown,
    expired or already used. The caller sets a cookie when ``device`` is ``None``.
    """
    moment = now or _now()
    row = session.scalar(
        select(EmailLoginToken).where(EmailLoginToken.token_hash == hash_token(token))
    )
    if row is None or row.used_at is not None or aware(row.expires_at) <= moment:
        return None
    requester = session.get(User, row.user_id)
    if requester is None or requester.pool != POOL:
        return None
    current = session.get(User, device.user_id) if device is not None else None
    if current is not None and current.pool != POOL:
        return None
    known = session.scalar(
        select(UserIdentity).where(
            UserIdentity.provider == EMAIL, UserIdentity.identifier == row.email_hash
        )
    )
    target = session.get(User, known.user_id) if known is not None else None
    if known is not None and target is None:
        return None
    # Claim the link atomically: of parallel requests with the same link only one wins.
    claimed = session.execute(
        update(EmailLoginToken)
        .where(EmailLoginToken.id == row.id, EmailLoginToken.used_at.is_(None))
        .values(used_at=moment)
    )
    if claimed.rowcount != 1:
        return None
    if known is not None and current is None:
        # another device without a session: just enter the profile of the address
        known.last_login_at = moment
        session.flush()
        if store is not None:
            store.invalidate(target.pool)
        _log(session, target, "login")
        return target
    user = current or requester
    return sign_in_with_identity(session, device, user, EMAIL, row.email_hash, store)
