import json
import re
from pathlib import Path

from pydantic import BaseModel, Field, SecretStr, TypeAdapter, ValidationError, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEFAULT_CATEGORIES = Path(__file__).resolve().parents[2] / "config" / "categories.json"
_ORIGIN = re.compile(r"https?://(\[[0-9a-f:]+\]|[a-z0-9.-]+)(:[0-9]{1,5})?")
_PLACEHOLDER = "change-me"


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
    backup_dir: Path = Path("data/backups")
    backup_hour: int = Field(3, ge=0, le=23)


class Settings(StorageSettings):
    token: SecretStr
    allowed_origin: str
    openrouter_api_key: SecretStr = SecretStr("")
    model: str = "typesafe/jev-1.14"
    decisions_url: str = "https://openrouter.ai/api/v1/decisions"
    confidence_threshold: float = Field(0.8, ge=0, le=1)
    classify_timeout_seconds: float = Field(10, gt=0, le=120)
    categories_file: Path = _DEFAULT_CATEGORIES

    @field_validator("token")
    @classmethod
    def _check_token(cls, value: SecretStr) -> SecretStr:
        token = value.get_secret_value()
        if _PLACEHOLDER in token.lower():
            raise ValueError("still a placeholder; generate one with: openssl rand -hex 32")
        if len(token) < 32:
            raise ValueError("must be at least 32 characters")
        return value

    @field_validator("allowed_origin")
    @classmethod
    def _check_origin(cls, value: str) -> str:
        if _PLACEHOLDER in value.lower() or not _ORIGIN.fullmatch(value):
            raise ValueError(
                "must be an exact origin such as https://name.example, in lowercase, "
                "without a path or trailing slash"
            )
        return value


def load_settings() -> Settings:
    try:
        return Settings()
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
