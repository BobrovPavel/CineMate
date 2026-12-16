"""Log of Kinopoisk rating collection runs (``kinopoisk_sync_runs``).

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COUNTERS = (
    "last_page",
    "pages",
    "seen",
    "without_rating",
    "matched",
    "updated",
    "unmatched",
    "ambiguous",
    "conflicts",
)


def upgrade() -> None:
    op.create_table(
        "kinopoisk_sync_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        *(sa.Column(name, sa.Integer(), nullable=False) for name in _COUNTERS),
        sa.Column("error", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "status IN ('running', 'done', 'stopped', 'failed')", name="ck_kinopoisk_sync_status"
        ),
    )


def downgrade() -> None:
    op.drop_table("kinopoisk_sync_runs")
