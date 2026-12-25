"""Product metrics computed from the event log.

Definitions:

* A **session** is a unique ``session_id`` that has at least one ``impression`` event.
  Events of a ``session_id`` without any impression (e.g. a stray ``like``) do not
  create a session.
* A session is **good** if it also contains at least one positive signal: a ``like`` or a
  ``want`` ("Буду смотреть") event. ``LIKE_ONLY`` gives the former like-only definition, kept
  for comparison with earlier numbers.
* A session's **variant** is the A/B variant recorded on its first impression;
  sessions without one are grouped under ``"none"``.
* A session is **filtered** if its first impression carries feed filters (``events.filters``).
* A session's **strategy** is the strategy recorded on its impressions (the first one
  by id); sessions without a recorded strategy are grouped under ``"unknown"``.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import Event

RETENTION_WINDOW = timedelta(days=7)
UNKNOWN_STRATEGY = "unknown"
NO_VARIANT = "none"
FEED_REACTIONS = ("like", "dislike", "watched", "not_interested", "want")
POSITIVE_SIGNALS = ("like", "want")
LIKE_ONLY = ("like",)


@dataclass(frozen=True)
class SessionRate:
    total: int
    good: int
    rate: float


def _rate(total: int, good: int) -> SessionRate:
    return SessionRate(total=total, good=good, rate=good / total if total else 0.0)


def _aware(value: datetime) -> datetime:
    """SQLite returns naive datetimes; treat them as UTC."""
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _session_stats(
    session: Session, since: datetime | None, signals: tuple[str, ...] = POSITIVE_SIGNALS
) -> dict[str, tuple[str, bool]]:
    """Map each session id to ``(strategy, has_signal)`` for sessions with an impression."""
    stmt = select(Event.session_id, Event.type, Event.strategy).order_by(Event.id)
    if since is not None:
        stmt = stmt.where(Event.created_at >= since)
    strategies: dict[str, str] = {}
    liked: set[str] = set()
    for session_id, type_, strategy in session.execute(stmt):
        if type_ == "impression":
            strategies.setdefault(session_id, strategy or UNKNOWN_STRATEGY)
        elif type_ in signals:
            liked.add(session_id)
    return {sid: (strategy, sid in liked) for sid, strategy in strategies.items()}


def good_session_rate(
    session: Session, since: datetime | None = None, signals: tuple[str, ...] = POSITIVE_SIGNALS
) -> SessionRate:
    """Share of sessions with at least one positive signal (``signals``: ``like`` or ``want``);
    ``rate`` is 0.0 when there are none.

    ``since`` filters events, not sessions: only events created at or after that moment
    count, so a session whose impression predates ``since`` is not counted at all.
    """
    stats = _session_stats(session, since, signals)
    return _rate(len(stats), sum(1 for _, has_like in stats.values() if has_like))


def good_session_rate_by_strategy(
    session: Session, since: datetime | None = None
) -> dict[str, SessionRate]:
    """Same as :func:`good_session_rate`, split by the session's recommendation strategy."""
    totals: dict[str, list[int]] = {}
    for strategy, has_like in _session_stats(session, since).values():
        counts = totals.setdefault(strategy, [0, 0])
        counts[0] += 1
        counts[1] += has_like
    return {s: _rate(total, good) for s, (total, good) in sorted(totals.items())}


def good_session_rate_by_filters(
    session: Session, since: datetime | None = None
) -> dict[str, SessionRate]:
    """Same as :func:`good_session_rate`, split into sessions ``with filters`` and ``without``.

    A session counts as filtered when its first impression has feed filters. Both keys are
    always present (a rate of 0.0 for an empty group).
    """
    stmt = select(Event.session_id, Event.type, Event.filters).order_by(Event.id)
    if since is not None:
        stmt = stmt.where(Event.created_at >= since)
    filtered: dict[str, bool] = {}
    liked: set[str] = set()
    for session_id, type_, filters in session.execute(stmt):
        if type_ == "impression":
            filtered.setdefault(session_id, filters is not None)
        elif type_ in POSITIVE_SIGNALS:
            liked.add(session_id)
    totals = {"with filters": [0, 0], "without filters": [0, 0]}
    for session_id, has_filters in filtered.items():
        counts = totals["with filters" if has_filters else "without filters"]
        counts[0] += 1
        counts[1] += session_id in liked
    return {name: _rate(total, good) for name, (total, good) in totals.items()}


def want_share(session: Session, since: datetime | None = None) -> float:
    """Share of ``want`` among the feed reactions (of sessions with an impression)."""
    sessions = _session_stats(session, since)
    stmt = select(Event.session_id, Event.type).where(Event.type.in_(FEED_REACTIONS))
    if since is not None:
        stmt = stmt.where(Event.created_at >= since)
    reactions = [type_ for sid, type_ in session.execute(stmt) if sid in sessions]
    return reactions.count("want") / len(reactions) if reactions else 0.0


def retention_7d(
    session: Session, now: datetime | None = None, user_ids: set[int] | None = None
) -> float:
    """Share of users who had another event within 7 days after their first event.

    Only users whose first event is at least 7 days old at ``now`` are counted;
    returns 0.0 when there are no such users. ``user_ids`` limits the users considered.
    """
    now = _aware(now) if now is not None else datetime.now(UTC)
    times: dict[int, list[datetime]] = {}
    for user_id, created_at in session.execute(
        select(Event.user_id, Event.created_at).order_by(Event.created_at)
    ):
        if user_ids is None or user_id in user_ids:
            times.setdefault(user_id, []).append(_aware(created_at))
    eligible = retained = 0
    for stamps in times.values():
        first = stamps[0]
        if now - first < RETENTION_WINDOW:
            continue
        eligible += 1
        if any(first < t <= first + RETENTION_WINDOW for t in stamps[1:]):
            retained += 1
    return retained / eligible if eligible else 0.0


@dataclass(frozen=True)
class VariantMetrics:
    """Metrics of one A/B variant.

    ``like_dislike_ratio`` is ``None`` without dislikes; ``not_interested_share`` is the share
    of ``not_interested`` among the feed reactions (like, dislike, watched, not_interested,
    want); ``want_share`` is the share of ``want``. A session is good with a ``like`` or a
    ``want``; ``like_only_good_session_rate`` counts ``like`` alone (the former definition).
    """

    users: int
    sessions: int
    good_sessions: int
    good_session_rate: float
    like_only_good_session_rate: float
    wants: int
    want_share: float
    likes: int
    dislikes: int
    like_dislike_ratio: float | None
    not_interested_share: float
    retention_7d: float


def metrics_by_variant(
    session: Session, since: datetime | None = None, now: datetime | None = None
) -> dict[str, VariantMetrics]:
    """Metrics per A/B variant, sorted by variant name (``"none"`` for no variant).

    Sessions, users and reactions are attributed through the session's first impression.
    Reactions of a ``session_id`` without an impression are ignored. ``since`` filters events
    as in :func:`good_session_rate`; retention counts a user's whole log, like
    :func:`retention_7d`, over the users with an impression of that variant.
    """
    stmt = select(Event.session_id, Event.user_id, Event.type, Event.variant).order_by(Event.id)
    if since is not None:
        stmt = stmt.where(Event.created_at >= since)
    variants: dict[str, str] = {}
    session_users: dict[str, int] = {}
    reactions: list[tuple[str, str]] = []
    for session_id, user_id, type_, variant in session.execute(stmt):
        if type_ == "impression":
            if session_id not in variants:
                variants[session_id] = variant or NO_VARIANT
                session_users[session_id] = user_id
        elif type_ in FEED_REACTIONS:
            reactions.append((session_id, type_))

    sessions: dict[str, set[str]] = {}
    users: dict[str, set[int]] = {}
    for session_id, variant in variants.items():
        sessions.setdefault(variant, set()).add(session_id)
        users.setdefault(variant, set()).add(session_users[session_id])
    counts: dict[str, dict[str, int]] = {v: dict.fromkeys(FEED_REACTIONS, 0) for v in sessions}
    good: dict[str, set[str]] = {v: set() for v in sessions}
    liked: dict[str, set[str]] = {v: set() for v in sessions}
    for session_id, type_ in reactions:
        variant = variants.get(session_id)
        if variant is None:
            continue
        counts[variant][type_] += 1
        if type_ in POSITIVE_SIGNALS:
            good[variant].add(session_id)
        if type_ == "like":
            liked[variant].add(session_id)

    result: dict[str, VariantMetrics] = {}
    for variant in sorted(sessions):
        c = counts[variant]
        total = len(sessions[variant])
        reacted = sum(c.values())
        result[variant] = VariantMetrics(
            users=len(users[variant]),
            sessions=total,
            good_sessions=len(good[variant]),
            good_session_rate=len(good[variant]) / total,
            like_only_good_session_rate=len(liked[variant]) / total,
            wants=c["want"],
            want_share=c["want"] / reacted if reacted else 0.0,
            likes=c["like"],
            dislikes=c["dislike"],
            like_dislike_ratio=c["like"] / c["dislike"] if c["dislike"] else None,
            not_interested_share=c["not_interested"] / reacted if reacted else 0.0,
            retention_7d=retention_7d(session, now, users[variant]),
        )
    return result


@dataclass(frozen=True)
class SavePromptStats:
    """Save-profile prompts of one reason.

    ``shown``/``clicked`` count events; ``users`` the people who were shown it; ``saved`` those
    of them whose profile got a way in (``profile_saved``) after the first time it was shown.
    """

    shown: int
    clicked: int
    users: int
    saved: int

    @property
    def saved_share(self) -> float:
        return self.saved / self.users if self.users else 0.0


def save_prompt_stats(
    session: Session, since: datetime | None = None
) -> dict[str, SavePromptStats]:
    """Prompts per reason (sorted): how often shown and clicked, and how many saved the profile.

    A person who saw prompts of several reasons counts for each of them; ``saved`` looks at
    the first ``profile_saved`` after the person first saw that reason. ``since`` limits the
    prompt events (``profile_saved`` is looked up over the whole log).
    """
    stmt = select(Event.user_id, Event.type, Event.payload, Event.created_at).where(
        Event.type.in_(("save_prompt_shown", "save_prompt_clicked"))
    )
    if since is not None:
        stmt = stmt.where(Event.created_at >= since)
    shown: dict[str, int] = {}
    clicked: dict[str, int] = {}
    first_seen: dict[str, dict[int, datetime]] = {}
    for user_id, type_, payload, created_at in session.execute(stmt):
        reason = (payload or {}).get("reason")
        if not isinstance(reason, str):
            continue
        if type_ == "save_prompt_clicked":
            clicked[reason] = clicked.get(reason, 0) + 1
            continue
        shown[reason] = shown.get(reason, 0) + 1
        seen = first_seen.setdefault(reason, {})
        stamp = _aware(created_at)
        if user_id not in seen or stamp < seen[user_id]:
            seen[user_id] = stamp
    saves: dict[int, list[datetime]] = {}
    for user_id, created_at in session.execute(
        select(Event.user_id, Event.created_at).where(Event.type == "profile_saved")
    ):
        saves.setdefault(user_id, []).append(_aware(created_at))
    result: dict[str, SavePromptStats] = {}
    for reason in sorted(set(shown) | set(clicked)):
        seen = first_seen.get(reason, {})
        saved = sum(
            1 for user_id, stamp in seen.items() if any(t >= stamp for t in saves.get(user_id, ()))
        )
        result[reason] = SavePromptStats(
            shown=shown.get(reason, 0), clicked=clicked.get(reason, 0), users=len(seen), saved=saved
        )
    return result
