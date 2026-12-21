"""Index of ratings by movie: the rating of a movie page no longer scans the whole table.

The owner may have created it by hand on production (``CREATE INDEX CONCURRENTLY``), so the
migration tolerates an existing index. On PostgreSQL it is built without blocking writes.

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-21
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            op.create_index(
                "ix_ratings_movie_id",
                "ratings",
                ["movie_id"],
                if_not_exists=True,
                postgresql_concurrently=True,
            )
    else:
        op.create_index("ix_ratings_movie_id", "ratings", ["movie_id"], if_not_exists=True)


def downgrade() -> None:
    op.drop_index("ix_ratings_movie_id", table_name="ratings", if_exists=True)
