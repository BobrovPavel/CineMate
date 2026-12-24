"""Release date of a movie (``movies.release_date``) for the "new" order of the catalogue.

``year`` stays as it is. ``release_date_checked_at`` marks the movies TMDB was already asked
for the date, so one that has none there is not requested again every day. Both are filled by
``enrich-movies`` (the first fill: ``enrich-movies --extended``).

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("movies", sa.Column("release_date", sa.Date(), nullable=True))
    op.add_column(
        "movies", sa.Column("release_date_checked_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("movies", "release_date_checked_at")
    op.drop_column("movies", "release_date")
