"""One-time email sign-in links (``email_login_tokens``): hashes only, no addresses.

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-14
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "email_login_tokens",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("token_hash", sa.String(length=64), nullable=False, unique=True),
        sa.Column("email_hash", sa.String(length=64), nullable=False),
        sa.Column("ip_hash", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_email_login_tokens_email_hash", "email_login_tokens", ["email_hash", "created_at"]
    )
    op.create_index(
        "ix_email_login_tokens_ip_hash", "email_login_tokens", ["ip_hash", "created_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_email_login_tokens_ip_hash", table_name="email_login_tokens")
    op.drop_index("ix_email_login_tokens_email_hash", table_name="email_login_tokens")
    op.drop_table("email_login_tokens")
