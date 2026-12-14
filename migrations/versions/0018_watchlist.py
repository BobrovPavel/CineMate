"""Watchlist ("Буду смотреть"): ``seen_marks`` type ``want`` with a date, event type ``want``.

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-14
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_MARK_TYPES = "type IN ('not_seen', 'watched', 'not_interested')"
NEW_MARK_TYPES = "type IN ('not_seen', 'watched', 'not_interested', 'want')"
OLD_EVENT_TYPES = (
    "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested', "
    "'profile_saved', 'login', 'ratings_imported')"
)
NEW_EVENT_TYPES = (
    "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested', "
    "'want', 'profile_saved', 'login', 'ratings_imported')"
)


def upgrade() -> None:
    with op.batch_alter_table("seen_marks") as batch:
        batch.add_column(sa.Column("created_at", sa.DateTime(timezone=True), nullable=True))
        batch.drop_constraint("ck_seen_marks_type", type_="check")
        batch.create_check_constraint("ck_seen_marks_type", NEW_MARK_TYPES)
    with op.batch_alter_table("events") as batch:
        batch.drop_constraint("ck_events_type", type_="check")
        batch.create_check_constraint("ck_events_type", NEW_EVENT_TYPES)


def downgrade() -> None:
    # Watchlist entries and their events have no older equivalent: they are dropped.
    op.execute("DELETE FROM events WHERE type = 'want'")
    op.execute("DELETE FROM seen_marks WHERE type = 'want'")
    with op.batch_alter_table("events") as batch:
        batch.drop_constraint("ck_events_type", type_="check")
        batch.create_check_constraint("ck_events_type", OLD_EVENT_TYPES)
    with op.batch_alter_table("seen_marks") as batch:
        batch.drop_constraint("ck_seen_marks_type", type_="check")
        batch.create_check_constraint("ck_seen_marks_type", OLD_MARK_TYPES)
        batch.drop_column("created_at")
