"""Indexes for the open catalogue: movies by year and by TMDB popularity.

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-20
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index("ix_movies_year", "movies", ["year"])
    op.create_index("ix_movies_tmdb_popularity", "movies", ["tmdb_popularity"])


def downgrade() -> None:
    op.drop_index("ix_movies_tmdb_popularity", table_name="movies")
    op.drop_index("ix_movies_year", table_name="movies")
