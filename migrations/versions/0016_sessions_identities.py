"""Sessions of several devices, sign-in methods and the new event types.

Existing ``users.session_token`` values move to ``sessions`` (as SHA-256 hashes).

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-11
"""

import hashlib
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_EVENT_TYPES = "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested')"
NEW_EVENT_TYPES = (
    "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested', "
    "'profile_saved', 'login')"
)


def upgrade() -> None:
    sessions = op.create_table(
        "sessions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("token_hash", sa.String(length=64), nullable=False, unique=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_sessions_user_id", "sessions", ["user_id"])
    op.create_table(
        "user_identities",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("identifier", sa.String(length=128), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint(
            "provider", "identifier", name="uq_user_identities_provider_identifier"
        ),
    )
    op.create_index("ix_user_identities_user_id", "user_identities", ["user_id"])

    bind = op.get_bind()
    now = datetime.now(UTC)
    rows = bind.execute(
        sa.text("SELECT id, session_token FROM users WHERE session_token IS NOT NULL")
    ).all()
    if rows:
        op.bulk_insert(
            sessions,
            [
                {
                    "token_hash": hashlib.sha256(token.encode()).hexdigest(),
                    "user_id": user_id,
                    "created_at": now,
                    "last_seen_at": now,
                }
                for user_id, token in rows
            ],
        )

    with op.batch_alter_table("users") as batch:
        batch.drop_column("session_token")
    with op.batch_alter_table("events") as batch:
        batch.drop_constraint("ck_events_type", type_="check")
        batch.create_check_constraint("ck_events_type", NEW_EVENT_TYPES)


def downgrade() -> None:
    with op.batch_alter_table("events") as batch:
        batch.drop_constraint("ck_events_type", type_="check")
        batch.create_check_constraint("ck_events_type", OLD_EVENT_TYPES)
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("session_token", sa.String(length=128), nullable=True))
        batch.create_unique_constraint("uq_users_session_token", ["session_token"])
    # Tokens are stored only as hashes, so they cannot be restored: users start anonymous again.
    op.drop_table("user_identities")
    op.drop_table("sessions")
