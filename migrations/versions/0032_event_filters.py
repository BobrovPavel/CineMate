"""Feed filters of an impression (``events.filters``) to compare sessions with and without them.

The column holds the chosen filters as text (``type=tv;genre=35;max_runtime=120;year_from=2000``);
``NULL`` is the plain feed, so old events stay as they are.

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0032"
down_revision: str | None = "0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("events", sa.Column("filters", sa.String(128), nullable=True))


def downgrade() -> None:
    op.drop_column("events", "filters")
