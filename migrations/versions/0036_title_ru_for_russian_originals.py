"""Russian title for Russian-language films whose TMDB translation is empty.

TMDB leaves the Russian title blank when it equals the original one, so such movies showed the
English ``title``. For ``original_language = 'ru'`` with an empty ``title_ru`` and a known
``original_title`` the latter is copied. The downgrade clears only the titles that still equal
``original_title`` (the copied ones; some rows may have had that value before, which is harmless
because the site shows the same text either way).

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0036"
down_revision: str | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

movies = sa.table(
    "movies",
    sa.column("original_language", sa.String),
    sa.column("title_ru", sa.String),
    sa.column("original_title", sa.String),
)


def upgrade() -> None:
    op.execute(
        movies.update()
        .where(
            movies.c.original_language == "ru",
            sa.or_(movies.c.title_ru.is_(None), movies.c.title_ru == ""),
            movies.c.original_title.is_not(None),
            movies.c.original_title != "",
        )
        .values(title_ru=movies.c.original_title)
    )


def downgrade() -> None:
    op.execute(
        movies.update()
        .where(
            movies.c.original_language == "ru",
            movies.c.title_ru == movies.c.original_title,
        )
        .values(title_ru=None)
    )
