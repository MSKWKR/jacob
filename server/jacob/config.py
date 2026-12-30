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
    model_validator,
)
from pydantic_settings import BaseSettings, SettingsConfigDict, SettingsError

_DEFAULT_CATEGORIES = Path(__file__).resolve().parents[2] / "config" / "categories.json"
_LEDGER_ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,47}")
_FIREBASE_PROJECT_ID = re.compile(r"[a-z0-9][a-z0-9-]{3,62}")
DEFAULT_FIREBASE_JWKS_URL = (
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
)
_DEFAULT_DECISIONS_URL = "https://openrouter.ai/api/v1/decisions"
_DEFAULT_CHAT_COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions"
_PLACEHOLDERS = {"fill_in", "change-me", "changeme", "your-project-id", "your-api-key"}


class ConfigError(Exception):
    """Startup configuration problem. The message never contains a configured value."""


class EnvironmentSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="JACOB_",
        env_ignore_empty=True,
        extra="ignore",
        hide_input_in_errors=True,
    )

    @classmethod
    def load(cls) -> Self:
        try:
            return cls()
        except SettingsError:
            raise ConfigError("Invalid configuration") from None
        except ValidationError as exc:
            problems = "; ".join(
                f"JACOB_{str(error['loc'][0]).upper()}: {error['msg']}"
                if error["loc"]
                else error["msg"]
                for error in exc.errors()
            )
            raise ConfigError(f"Invalid configuration: {problems}") from None


class JevSettings(EnvironmentSettings):
    """Classification settings shared by the API and standalone tools."""

    openrouter_api_key: SecretStr = SecretStr("")
    model: str = "typesafe/jev-1.16"
    decisions_url: str = _DEFAULT_DECISIONS_URL
    classify_timeout_seconds: float = Field(10, gt=0, le=120)
    categories_file: Path = _DEFAULT_CATEGORIES


class StorageSettings(EnvironmentSettings):
    """Paths and backup schedule. Needs no secrets, so the backup commands can use it."""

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
                "ledger_dir": self.ledger_root,
                "backup_dir": self.backup_dir / ledger,
            }
        )
        settings._ledger = ledger
        return settings


class Settings(StorageSettings, JevSettings):
    firebase_project_id: str
    firebase_api_key: str
    firebase_auth_domain: str = ""
    firebase_jwks_url: str = DEFAULT_FIREBASE_JWKS_URL
    max_ledgers: int = Field(16, ge=1, le=1024)
    ledger_max_mib: int = Field(64, ge=1, le=1024)
    allow_custom_endpoints: bool = False
    # Directory of the built app; without it the server answers the API only.
    app_dir: Path | None = None
    vision_model: str = "deepseek/deepseek-v4.1-flash-1214"
    chat_completions_url: str = _DEFAULT_CHAT_COMPLETIONS_URL
    # Validate legacy deployments without using confidence to decide acceptance.
    confidence_threshold: float = Field(0.8, ge=0, le=1)
    classify_daily_limit: int = Field(50, ge=0, le=1000)
    classify_global_daily_limit: int = Field(200, ge=0, le=10000)
    photo_timeout_seconds: float = Field(15, gt=0, le=120)
    photo_daily_limit: int = Field(30, ge=0, le=1000)
    photo_global_daily_limit: int = Field(100, ge=0, le=10000)

    @property
    def effective_firebase_auth_domain(self) -> str:
        return self.firebase_auth_domain or f"{self.firebase_project_id}.firebaseapp.com"

    @property
    def ledger_max_bytes(self) -> int:
        return self.ledger_max_mib * 1024 * 1024

    @model_validator(mode="after")
    def _check_endpoints(self) -> Self:
        if not self.allow_custom_endpoints and (
            self.firebase_jwks_url != DEFAULT_FIREBASE_JWKS_URL
            or self.decisions_url != _DEFAULT_DECISIONS_URL
            or self.chat_completions_url != _DEFAULT_CHAT_COMPLETIONS_URL
        ):
            raise ValueError("Custom endpoints require JACOB_ALLOW_CUSTOM_ENDPOINTS")
        return self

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
    return Settings.load()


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
