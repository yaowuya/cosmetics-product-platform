"""Access-only accounts and revocable sessions shared by H5 and WeChat."""
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, CheckConstraint, ForeignKey, Index, SmallInteger, String, UniqueConstraint, text
from sqlalchemy.dialects.mysql import DATETIME
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, INNODB


class VisitorAccount(Base):
    """Keep credentials and consecutive login failures outside the admin identity store."""

    __tablename__ = "visitor_account"
    __table_args__ = (
        UniqueConstraint("login", name="uq_visitor_account_login"),
        CheckConstraint("failed_attempts BETWEEN 0 AND 5", name="ck_visitor_failed_attempts"),
        INNODB,
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    login: Mapped[str] = mapped_column(String(190))
    password_hash: Mapped[str] = mapped_column(String(255))
    enabled: Mapped[bool] = mapped_column(Boolean, server_default=text("0"))
    failed_attempts: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    locked_until: Mapped[datetime | None] = mapped_column(DATETIME(fsp=6))


class VisitorSession(Base):
    """Persist only the token digest and an absolute UTC expiry for a visitor."""

    __tablename__ = "visitor_session"
    __table_args__ = (
        # The account prefix serves both revocation and expiry cleanup for that account.
        Index("ix_visitor_session_account_expiry", "visitor_account_id", "expires_at"),
        INNODB,
    )
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    visitor_account_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("visitor_account.id"))
    expires_at: Mapped[datetime] = mapped_column(DATETIME(fsp=6))
