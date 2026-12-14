"""Save-profile prompts: the moments the frontend offers to save a profile, as events.

``save_prompt_shown`` and ``save_prompt_clicked`` carry the reason in ``payload``. Only
``flush``; the caller commits.
"""

import uuid

from sqlalchemy.orm import Session

from cinemate.db.models import Event, User

REASONS = ("first_like", "ratings_15", "second_visit", "before_restart", "import")
ACTIONS = {"shown": "save_prompt_shown", "clicked": "save_prompt_clicked"}


def log_save_prompt(session: Session, user: User, action: str, reason: str) -> Event:
    """Record that a prompt with ``reason`` was ``shown`` or ``clicked``.

    Raises ``ValueError`` for an unknown action or reason.
    """
    if action not in ACTIONS:
        raise ValueError(f"invalid save prompt action {action!r}")
    if reason not in REASONS:
        raise ValueError(f"invalid save prompt reason {reason!r}")
    event = Event(
        user_id=user.id,
        session_id=uuid.uuid4().hex,
        type=ACTIONS[action],
        payload={"reason": reason},
    )
    session.add(event)
    session.flush()
    return event
