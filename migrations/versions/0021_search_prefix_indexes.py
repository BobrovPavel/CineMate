"""Btree prefix indexes on movie titles for one- and two-character search (PostgreSQL only).

Trigram indexes do not help queries shorter than three characters, so those queries match the
start of a title instead (``LIKE 'q%'``), served by these indexes.

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-14
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEXES = {
    "ix_movies_title_prefix": "title",
    "ix_movies_original_title_prefix": "original_title",
    "ix_movies_title_ru_prefix": "title_ru",
}

# must equal cinemate.services.search._normalized_column (same as migration 0010)
_PUNCTUATION = "-:.·'’,!?\"()&/;"


def _normalized(column: str) -> str:
    expr = f"replace(lower({column}), 'ё', 'е')"
    for char in _PUNCTUATION:
        expr = f"replace({expr}, '{char.replace(chr(39), chr(39) * 2)}', ' ')"
    for _ in range(2):
        expr = f"replace({expr}, '  ', ' ')"
    return f"trim({expr})"


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for name, column in _INDEXES.items():
        op.execute(
            f"CREATE INDEX IF NOT EXISTS {name} ON movies ({_normalized(column)} text_pattern_ops)"
        )


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for name in _INDEXES:
        op.execute(f"DROP INDEX IF EXISTS {name}")
