"""user_category_prefs: mode ``hide`` (the user moves a category down by hand).

Revision ID: 0025
Revises: 0024
Create Date: 2026-12-18
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("user_category_prefs") as batch:
        batch.drop_constraint("ck_user_category_prefs_mode", type_="check")
        batch.create_check_constraint("ck_user_category_prefs_mode", "mode IN ('show', 'hide')")


def downgrade() -> None:
    op.execute("DELETE FROM user_category_prefs WHERE mode = 'hide'")
    with op.batch_alter_table("user_category_prefs") as batch:
        batch.drop_constraint("ck_user_category_prefs_mode", type_="check")
        batch.create_check_constraint("ck_user_category_prefs_mode", "mode IN ('show')")
