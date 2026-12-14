"""Save-profile prompts: event types ``save_prompt_shown`` and ``save_prompt_clicked``.

The event type column grows from 16 to 24 characters; the reason goes to ``payload``.

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-14
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_EVENT_TYPES = (
    "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested', "
    "'want', 'profile_saved', 'login', 'ratings_imported')"
)
NEW_EVENT_TYPES = (
    "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested', "
    "'want', 'profile_saved', 'login', 'ratings_imported', "
    "'save_prompt_shown', 'save_prompt_clicked')"
)


def upgrade() -> None:
    with op.batch_alter_table("events") as batch:
        batch.drop_constraint("ck_events_type", type_="check")
        batch.alter_column(
            "type", existing_type=sa.String(length=16), type_=sa.String(length=24), nullable=False
        )
        batch.create_check_constraint("ck_events_type", NEW_EVENT_TYPES)


def downgrade() -> None:
    op.execute("DELETE FROM events WHERE type LIKE 'save_prompt_%'")
    with op.batch_alter_table("events") as batch:
        batch.drop_constraint("ck_events_type", type_="check")
        batch.alter_column(
            "type", existing_type=sa.String(length=24), type_=sa.String(length=16), nullable=False
        )
        batch.create_check_constraint("ck_events_type", OLD_EVENT_TYPES)
