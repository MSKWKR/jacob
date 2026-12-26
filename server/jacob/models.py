"""Wire shapes. Field names match the SQLite columns and the app's Dexie rows."""

import re
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field

from jacob.normalize import normalize

MAX_ITEM = 500
MAX_CATEGORY = 100
# NFKC can expand one character into up to 18, so a normalized item may be longer than MAX_ITEM.
MAX_NORMALIZED_ITEM = MAX_ITEM * 18
MAX_ROWS = 1000
MAX_INT = 2**63 - 1

_TIMESTAMP = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z")
_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_UUID = re.compile(r"[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")


def _unicode(value: str) -> str:
    # JSON allows lone surrogates, which SQLite and the response encoder cannot store.
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError("must be valid Unicode") from None
    return value


def _timestamp(value: str) -> str:
    if not _TIMESTAMP.fullmatch(value):
        raise ValueError("must look like 2026-01-31T08:05:09.123Z")
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        raise ValueError("is not a real date and time") from None
    # Python 3.15 accepts 24:00:00 (midnight of the next day); require canonical 00-23 hours.
    if parsed.isoformat(timespec="milliseconds").replace("+00:00", "Z") != value:
        raise ValueError("is not a real date and time")
    return value


def _date(value: str) -> str:
    if not _DATE.fullmatch(value):
        raise ValueError("must look like YYYY-MM-DD")
    try:
        date.fromisoformat(value)
    except ValueError:
        raise ValueError("is not a real date") from None
    return value


def _uuid(value: str) -> str:
    if not _UUID.fullmatch(value):
        raise ValueError("must be a UUID")
    return value


def _normalized(value: str) -> str:
    if normalize(value) != value:
        raise ValueError("must be in normalized form")
    return value


def _not_blank(value: str) -> str:
    if not normalize(value):
        raise ValueError("must not be blank")
    return value


def _text(max_length: int):
    return Annotated[str, Field(min_length=1, max_length=max_length), AfterValidator(_unicode)]


Item = Annotated[_text(MAX_ITEM), AfterValidator(_not_blank)]
NormalizedItem = Annotated[_text(MAX_NORMALIZED_ITEM), AfterValidator(_normalized)]
CategoryName = _text(MAX_CATEGORY)
ServerId = _text(100)
DedupeKey = _text(200)
Timestamp = Annotated[str, AfterValidator(_timestamp)]
Day = Annotated[str, AfterValidator(_date)]
EntryId = Annotated[str, AfterValidator(_uuid)]
# strict rejects booleans and numeric strings but still accepts integers
Amount = Annotated[float, Field(strict=True, gt=0, lt=1e9, allow_inf_nan=False)]
Confidence = Annotated[float, Field(strict=True, ge=0, le=1, allow_inf_nan=False)]
Source = Literal["user", "jev", "import"]
Status = Literal["ok", "pending", "needs_review"]


class Entry(BaseModel):
    id: EntryId
    item: Item
    amount: Amount
    category: CategoryName | None
    confidence: Confidence | None
    status: Status
    source: Source
    payment_method: Literal["cash", "card", "cod"] | None
    occurred_on: Day
    created_at: Timestamp
    updated_at: Timestamp
    deleted: Annotated[int, Field(strict=True, ge=0, le=1)]
    dedupe_key: DedupeKey | None


class ItemMapping(BaseModel):
    item: NormalizedItem
    category: CategoryName
    source: Source
    updated_at: Timestamp


class Changes(BaseModel):
    entries: list[Entry] = Field(default_factory=list, max_length=MAX_ROWS)
    item_mappings: list[ItemMapping] = Field(default_factory=list, max_length=MAX_ROWS)


class SyncRequest(BaseModel):
    since: Annotated[int, Field(strict=True, ge=0, le=MAX_INT)] | None = None
    server_id: ServerId | None = None
    changes: Changes


class PulledChanges(BaseModel):
    entries: list[Entry]
    item_mappings: list[ItemMapping]


class SyncResponse(BaseModel):
    cursor: int
    server_id: str
    full_resync: bool
    has_more: bool
    changes: PulledChanges
    categories: list[str]


class ClassifyRequest(BaseModel):
    item: Item
    amount: Amount | None = None


class ClassifyResponse(BaseModel):
    category: str | None = None
    confidence: float | None = None
    status: Status
    source: Source | None = None
    mapping: ItemMapping | None = None


PhotoLocale = Literal["zh-TW", "en"]


class PhotoIdentifyResponse(BaseModel):
    """named: use `name`. unavailable: disabled, quota reached, or upstream call failed."""

    status: Literal["named", "unsure", "unavailable"]
    name: str = ""
