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
    ledgers: dict[str, list[SecretStr]]
    # Directory of the built app; without it the server answers the API only.
    app_dir: Path | None = None
    openrouter_api_key: SecretStr = SecretStr("")
    model: str = "typesafe/jev-1.16"
    decisions_url: str = "https://openrouter.ai/api/v1/decisions"
    confidence_threshold: float = Field(0.8, ge=0, le=1)
    classify_timeout_seconds: float = Field(10, gt=0, le=120)
    classify_daily_limit: int = Field(50, ge=0, le=1000)
    categories_file: Path = _DEFAULT_CATEGORIES

    @field_validator("ledgers")
    @classmethod
    def _check_ledgers(cls, ledgers: dict[str, list[SecretStr]]) -> dict[str, list[SecretStr]]:
        if not ledgers or any(_LEDGER_ID.fullmatch(name) is None for name in ledgers):
            raise ValueError("must contain ledger IDs of 1–48 lowercase letters, digits, - or _")
        tokens = [token.get_secret_value() for devices in ledgers.values() for token in devices]
        if any(re.fullmatch(r"[0-9a-f]{64}", token) is None for token in tokens):
            raise ValueError("device codes must be generated with: openssl rand -hex 32")
        if len(tokens) != len(set(tokens)):
            raise ValueError("device codes must be unique across all ledgers")
        return ledgers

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
        raise ConfigError("Invalid configuration: JACOB_LEDGERS must be a JSON object") from None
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
