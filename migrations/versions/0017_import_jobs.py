"""Rating history imports: ``import_jobs``, ``events.payload`` and the ``ratings_imported`` event.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-14
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_EVENT_TYPES = (
    "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested', "
    "'profile_saved', 'login')"
)
NEW_EVENT_TYPES = (
    "type IN ('impression', 'like', 'dislike', 'watched', 'not_interested', "
    "'profile_saved', 'login', 'ratings_imported')"
)


def upgrade() -> None:
    op.create_table(
        "import_jobs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("status", sa.String(length=8), nullable=False),
        sa.Column("total", sa.Integer(), nullable=False),
        sa.Column("processed", sa.Integer(), nullable=False),
        sa.Column("found", sa.Integer(), nullable=False),
        sa.Column("not_found", sa.Integer(), nullable=False),
        sa.Column("imported", sa.Integer(), nullable=False),
        sa.Column("already_rated", sa.Integer(), nullable=False),
        sa.Column("unmatched", sa.JSON(), nullable=False),
        sa.Column("error", sa.String(length=256), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("source IN ('imdb', 'letterboxd')", name="ck_import_jobs_source"),
        sa.CheckConstraint(
            "status IN ('pending', 'running', 'done', 'failed')", name="ck_import_jobs_status"
        ),
    )
    op.create_index("ix_import_jobs_user_id", "import_jobs", ["user_id"])
    with op.batch_alter_table("events") as batch:
        batch.add_column(sa.Column("payload", sa.JSON(), nullable=True))
        batch.drop_constraint("ck_events_type", type_="check")
        batch.create_check_constraint("ck_events_type", NEW_EVENT_TYPES)


def downgrade() -> None:
    op.execute("DELETE FROM events WHERE type = 'ratings_imported'")
    with op.batch_alter_table("events") as batch:
        batch.drop_constraint("ck_events_type", type_="check")
        batch.create_check_constraint("ck_events_type", OLD_EVENT_TYPES)
        batch.drop_column("payload")
    op.drop_table("import_jobs")
