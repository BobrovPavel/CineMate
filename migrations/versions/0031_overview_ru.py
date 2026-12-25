"""English and Russian overview and tagline (``overview_ru``, ``tagline_ru``).

``overview`` and ``tagline`` become English only. Russian overviews written to ``overview``
before are moved to ``overview_ru`` in batches by id (one ``executemany`` per batch; the
migration runs in a single transaction, so only the moved rows are locked, and only until its
end). Downgrade restores the Russian text only where ``overview`` is empty.
A text is Russian when most of
its letters are Cyrillic. ``overview_checked_at`` marks the movies TMDB was asked for the
overview, so a movie that has no English one there is not requested every day. The first fill
of English overviews: ``enrich-movies --extended``.

Revision ID: 0031
Revises: 0030
Create Date: 2026-12-25
"""

import re
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0031"
down_revision: str | None = "0030"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

BATCH = 5000
_CYRILLIC = re.compile("[\u0400-\u04ff]")
_LETTER = re.compile("[^\\W\\d_]")


def is_russian(text: str | None) -> bool:
    """Whether most letters of ``text`` are Cyrillic (a Russian word in English text is not)."""
    if not text:
        return False
    letters = len(_LETTER.findall(text))
    return letters > 0 and len(_CYRILLIC.findall(text)) * 2 > letters


def move_russian_overviews(connection: sa.engine.Connection, batch: int = BATCH) -> int:
    """Move Russian ``movies.overview`` to ``overview_ru`` by id ranges; returns rows moved."""
    movies = sa.table(
        "movies",
        sa.column("id", sa.Integer),
        sa.column("overview", sa.Text),
        sa.column("overview_ru", sa.Text),
    )
    moved = 0
    last = 0
    while True:
        rows = connection.execute(
            sa.select(movies.c.id, movies.c.overview)
            .where(movies.c.id > last, movies.c.overview.is_not(None))
            .order_by(movies.c.id)
            .limit(batch)
        ).all()
        if not rows:
            return moved
        last = rows[-1].id
        found = [{"i": r.id, "t": r.overview} for r in rows if is_russian(r.overview)]
        if found:
            connection.execute(
                movies.update()
                .where(movies.c.id == sa.bindparam("i"))
                .values(overview_ru=sa.bindparam("t"), overview=None),
                found,
            )
            moved += len(found)


def upgrade() -> None:
    op.add_column("movies", sa.Column("overview_ru", sa.Text(), nullable=True))
    op.add_column("movies", sa.Column("tagline_ru", sa.String(512), nullable=True))
    op.add_column(
        "movies", sa.Column("overview_checked_at", sa.DateTime(timezone=True), nullable=True)
    )
    move_russian_overviews(op.get_bind())


def downgrade() -> None:
    op.get_bind().execute(
        sa.text("UPDATE movies SET overview = overview_ru WHERE overview IS NULL")
    )
    op.drop_column("movies", "overview_checked_at")
    op.drop_column("movies", "tagline_ru")
    op.drop_column("movies", "overview_ru")
