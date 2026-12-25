import json
import re
from pathlib import Path
from typing import Self

from pydantic import (
    BaseModel,
    Field,
    PrivateAttr,
    SecretStr,
    TypeAdapter,
    ValidationError,
    field_validator,
)
from pydantic_settings import BaseSettings, SettingsConfigDict, SettingsError

_DEFAULT_CATEGORIES = Path(__file__).resolve().parents[2] / "config" / "categories.json"
_LEDGER_ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,47}")
_FIREBASE_PROJECT_ID = re.compile(r"[a-z0-9][a-z0-9-]{3,62}")
_DEFAULT_FIREBASE_JWKS_URL = (
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
)
_PLACEHOLDERS = {"fill_in", "change-me", "changeme", "your-project-id", "your-api-key"}


class ConfigError(Exception):
    """Startup configuration problem. The message never contains a configured value."""


class StorageSettings(BaseSettings):
    """Paths and backup schedule. Needs no secrets, so the backup commands can use it."""

    model_config = SettingsConfigDict(
        env_prefix="JACOB_",
        env_ignore_empty=True,
        extra="ignore",
        hide_input_in_errors=True,
    )

    db_path: Path = Path("data/jacob.db")
    ledger_dir: Path | None = None
    backup_dir: Path = Path("data/backups")
    backup_hour: int = Field(3, ge=0, le=23)
    _ledger: str | None = PrivateAttr(default=None)

    @property
    def ledger(self) -> str | None:
        return self._ledger

    @property
    def ledger_root(self) -> Path:
        return self.ledger_dir or self.db_path.parent / "ledgers"

    def for_ledger(self, ledger: str) -> Self:
        if _LEDGER_ID.fullmatch(ledger) is None:
            raise ConfigError("Invalid ledger ID")
        settings = self.model_copy(
            update={
                "db_path": self.ledger_root / f"{ledger}.db",
                "backup_dir": self.backup_dir / ledger,
            }
        )
        settings._ledger = ledger
        return settings


class Settings(StorageSettings):
    firebase_project_id: str
    firebase_api_key: str
    firebase_auth_domain: str = ""
    firebase_jwks_url: str = _DEFAULT_FIREBASE_JWKS_URL
    # Optional comma-separated email allowlist; empty allows any verified email on the tailnet.
    allowed_emails: str = ""
    # Directory of the built app; without it the server answers the API only.
    app_dir: Path | None = None
    openrouter_api_key: SecretStr = SecretStr("")
    model: str = "typesafe/jev-1.16"
    decisions_url: str = "https://openrouter.ai/api/v1/decisions"
    confidence_threshold: float = Field(0.8, ge=0, le=1)
    classify_timeout_seconds: float = Field(10, gt=0, le=120)
    classify_daily_limit: int = Field(50, ge=0, le=1000)
    classify_global_daily_limit: int = Field(200, ge=0, le=10000)
    categories_file: Path = _DEFAULT_CATEGORIES

    @property
    def effective_firebase_auth_domain(self) -> str:
        return self.firebase_auth_domain or f"{self.firebase_project_id}.firebaseapp.com"

    @property
    def allowed_email_set(self) -> frozenset[str]:
        return frozenset(
            item.strip().lower() for item in self.allowed_emails.split(",") if item.strip()
        )

    @field_validator("firebase_project_id")
    @classmethod
    def _check_project_id(cls, value: str) -> str:
        trimmed = value.strip()
        if trimmed.lower() in _PLACEHOLDERS or _FIREBASE_PROJECT_ID.fullmatch(trimmed) is None:
            raise ValueError("must be a valid Firebase project ID")
        return trimmed

    @field_validator("firebase_api_key")
    @classmethod
    def _check_api_key(cls, value: str) -> str:
        trimmed = value.strip()
        if (
            not trimmed
            or trimmed.lower() in _PLACEHOLDERS
            or re.fullmatch(r"[\x21-\x7e]{10,200}", trimmed) is None
        ):
            raise ValueError("must be a valid Firebase Web API key")
        return trimmed

    @field_validator("firebase_auth_domain")
    @classmethod
    def _check_auth_domain(cls, value: str) -> str:
        trimmed = value.strip()
        if trimmed and re.fullmatch(r"[a-zA-Z0-9.-]{3,253}", trimmed) is None:
            raise ValueError("must be a valid domain name")
        return trimmed

    @field_validator("app_dir")
    @classmethod
    def _check_app(cls, value: Path | None) -> Path | None:
        if value is not None and not (value / "index.html").is_file():
            raise ValueError("does not contain the built app (no index.html)")
        return value


def load_settings() -> Settings:
    try:
        return Settings()
    except SettingsError:
        raise ConfigError("Invalid configuration") from None
    except ValidationError as exc:
        problems = "; ".join(
            f"JACOB_{str(error['loc'][0]).upper()}: {error['msg']}" for error in exc.errors()
        )
        raise ConfigError(f"Invalid configuration: {problems}") from None


class Category(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str


def load_categories(path: Path | str) -> list[Category]:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        categories = TypeAdapter(list[Category]).validate_python(data)
    except (OSError, ValueError) as exc:
        raise ConfigError(f"Cannot load categories file {path}: {type(exc).__name__}") from None
    names = [category.name for category in categories]
    if not names or len(set(names)) != len(names):
        raise ConfigError(f"Categories file {path} needs at least one entry and unique names")
    return categories
