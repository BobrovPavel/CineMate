"""Russian names of people and franchises, age ratings per country (US and RU).

``movies.certification`` / ``certification_country`` keep the single rating stored so far; the
upgrade copies it into ``certification_us`` or ``certification_ru`` by its country, so no saved
rating is lost. The other country is filled by the next ``enrich-movies --extended`` refresh.

Revision ID: 0028
Revises: 0027
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0028"
down_revision: str | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("movies", sa.Column("certification_us", sa.String(16), nullable=True))
    op.add_column("movies", sa.Column("certification_ru", sa.String(16), nullable=True))
    for table in ("people", "collections"):
        op.add_column(table, sa.Column("name_ru", sa.String(256), nullable=True))
        op.add_column(table, sa.Column("name_ru_checked_at", sa.DateTime(timezone=True)))
    for column, country in (("certification_us", "US"), ("certification_ru", "RU")):
        op.execute(
            sa.text(
                f"UPDATE movies SET {column} = certification "  # noqa: S608
                "WHERE certification IS NOT NULL AND certification_country = :country"
            ).bindparams(country=country)
        )


def downgrade() -> None:
    for table in ("people", "collections"):
        op.drop_column(table, "name_ru_checked_at")
        op.drop_column(table, "name_ru")
    op.drop_column("movies", "certification_ru")
    op.drop_column("movies", "certification_us")
