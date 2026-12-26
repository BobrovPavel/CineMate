"""Kinopoisk review: when TMDB was searched for a case and the variants it gave.

``cinemate kinopoisk-review find-missing`` searches TMDB for the ``unmatched`` cases; the date
keeps a case from being searched more than once in 30 days and the variants go to the export.

Revision ID: 0034
Revises: 0033
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0034"
down_revision: str | None = "0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "kinopoisk_review", sa.Column("tmdb_checked_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("kinopoisk_review", sa.Column("tmdb_candidates", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("kinopoisk_review", "tmdb_candidates")
    op.drop_column("kinopoisk_review", "tmdb_checked_at")
