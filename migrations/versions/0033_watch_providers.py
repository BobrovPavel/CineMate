"""Where to watch: the directory of streaming services and the per-movie data (TMDB, JustWatch).

``watch_providers`` is the directory of services; ``movie_watch`` holds one row per movie with
the whole answer as JSON (country -> kind -> service ids) and the date TMDB was asked, so a
movie without data is not requested every night. The first fill: ``cinemate
sync-watch-providers`` (docs/DEPLOY.md).

Revision ID: 0033
Revises: 0032
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0033"
down_revision: str | None = "0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "watch_providers",
        sa.Column("id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("name", sa.String(128), nullable=False),
        sa.Column("logo_path", sa.String(512), nullable=True),
        sa.Column("display_priority", sa.Integer(), nullable=False, server_default="1000"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "movie_watch",
        sa.Column("movie_id", sa.Integer(), nullable=False),
        sa.Column("providers", sa.JSON(), nullable=False),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["movie_id"], ["movies.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("movie_id"),
    )
    op.create_index("ix_movie_watch_checked_at", "movie_watch", ["checked_at"])


def downgrade() -> None:
    op.drop_index("ix_movie_watch_checked_at", table_name="movie_watch")
    op.drop_table("movie_watch")
    op.drop_table("watch_providers")
