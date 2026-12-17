"""Validate access-only account management and sign-in bodies at the HTTP boundary."""
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, StrictBool, StringConstraints, model_validator

VisitorLogin = Annotated[str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=190)]
VisitorPhone = Annotated[str, StringConstraints(strict=True, strip_whitespace=True, pattern=r"^1[3-9][0-9]{9}$")]
Pin = Annotated[str, StringConstraints(strict=True, min_length=6, max_length=6, pattern=r"^[0-9]{6}$")]


class PasswordChoice(BaseModel):
    """Accept a six-digit string for manual entry or an explicit generation request."""

    model_config = ConfigDict(extra="forbid")
    password_mode: Literal["manual", "generate"]
    password: Pin | None = None

    @model_validator(mode="after")
    def validate_choice(self) -> Self:
        """Allow a password only with the matching explicit mode."""
        if (self.password_mode == "manual") != (self.password is not None):
            raise ValueError("手动设置时必须填写六位数字密码")
        return self


class NewVisitorAccount(PasswordChoice):
    """Name a visitor by mainland mobile number without granting any admin capability or initial access."""

    login: VisitorPhone


class VisitorAccountChange(BaseModel):
    """Only the enablement flag is editable through the update endpoint."""

    model_config = ConfigDict(extra="forbid")
    enabled: StrictBool


class VisitorSignIn(BaseModel):
    """Accept any stored login text with the two supported session transports."""

    model_config = ConfigDict(extra="forbid")
    # The sign-in API still looks up existing logins, including names created before the phone requirement.
    login: VisitorLogin
    password: Pin
    client: Literal["h5", "miniapp"]
