"""Add access-only identities and sessions without repurposing existing accounts."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.mysql import DATETIME

revision = "0003_visitor_access"
down_revision = "0002_config_items"
branch_labels = None
depends_on = None

_TABLE_OPTIONS = {"mysql_engine": "InnoDB", "mysql_charset": "utf8mb4", "mysql_collate": "utf8mb4_0900_ai_ci"}


def upgrade() -> None:
    """Create visitor tables in foreign-key order and preserve existing records."""
    op.create_table(
        "visitor_account",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("login", sa.String(190), nullable=False),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("failed_attempts", sa.SmallInteger(), nullable=False, server_default=sa.text("0")),
        sa.Column("locked_until", DATETIME(fsp=6)),
        sa.UniqueConstraint("login", name="uq_visitor_account_login"),
        sa.CheckConstraint("failed_attempts BETWEEN 0 AND 5", name="ck_visitor_failed_attempts"),
        **_TABLE_OPTIONS,
    )
    op.create_table(
        "visitor_session",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column("visitor_account_id", sa.BigInteger(), sa.ForeignKey("visitor_account.id"), nullable=False),
        sa.Column("expires_at", DATETIME(fsp=6), nullable=False),
        **_TABLE_OPTIONS,
    )
    op.create_index("ix_visitor_session_account_expiry", "visitor_session", ["visitor_account_id", "expires_at"])


def downgrade() -> None:
    """Keep issued identities during application rollback; recovery uses a coordinated backup."""
    raise RuntimeError("Visitor access data requires a coordinated backup restore to roll back")
