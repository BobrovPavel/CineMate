"""Index of movies by collection: the franchise block of a movie page finds its films by it.

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-24
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index("ix_movies_collection_id", "movies", ["collection_id"], if_not_exists=True)


def downgrade() -> None:
    op.drop_index("ix_movies_collection_id", table_name="movies", if_exists=True)
