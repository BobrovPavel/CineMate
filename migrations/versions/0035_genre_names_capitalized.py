"""Russian genre names with a capital letter ("боевик" -> "Боевик").

The names stored in ``genres.name_ru`` are updated by genre id; the old spelling is listed here
because SQLite's ``upper()`` does not change Cyrillic letters, and the downgrade restores it.

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0035"
down_revision: str | None = "0034"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# genre id -> the lower-case name used before this migration
OLD_NAMES: dict[int, str] = {
    28: "боевик",
    12: "приключения",
    16: "мультфильм",
    35: "комедия",
    80: "криминал",
    99: "документальный",
    18: "драма",
    10751: "семейный",
    14: "фэнтези",
    36: "история",
    27: "ужасы",
    10402: "музыка",
    9648: "детектив",
    10749: "мелодрама",
    878: "фантастика",
    10770: "телевизионный фильм",
    53: "триллер",
    10752: "военный",
    37: "вестерн",
    10762: "детский",
    10763: "новости",
    10764: "реалити-шоу",
    10766: "мыльная опера",
    10767: "ток-шоу",
}


def _capitalize(name: str) -> str:
    return name[:1].upper() + name[1:]


def _rename(names: dict[int, str]) -> None:
    genres = sa.table("genres", sa.column("id", sa.Integer), sa.column("name_ru", sa.String))
    for genre_id, name in names.items():
        op.execute(genres.update().where(genres.c.id == genre_id).values(name_ru=name))


def upgrade() -> None:
    _rename({i: _capitalize(n) for i, n in OLD_NAMES.items()})


def downgrade() -> None:
    _rename(OLD_NAMES)
