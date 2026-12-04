from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

ProjectKind = Literal["cn", "overseas"]
PageType = Literal["module", "custom", "divider"]
AgendaKind = Literal["project", "custom"]


class AgendaEntry(BaseModel):
    id: str | None = Field(default=None, max_length=96)
    kind: AgendaKind
    project_id: int | None = None
    text: str = Field(default="", max_length=500)


class MeetingCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    meeting_date: date | None = None
    country: str | None = Field(default=None, max_length=64)
    note: str | None = None


class MeetingUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    meeting_date: date | None = None
    country: str | None = Field(default=None, max_length=64)
    status: str | None = Field(default=None, max_length=24)
    note: str | None = None
    agenda: list[AgendaEntry | str] | None = None


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    kind: ProjectKind = "overseas"
    note: str | None = None


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    kind: ProjectKind | None = None
    note: str | None = None


class PageCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    page_type: PageType = "custom"


class PageUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    page_type: PageType | None = None
    visible: bool | None = None
    payload: dict[str, Any] | None = None
    version: int | None = None


class PageOrderItem(BaseModel):
    id: int
    sort_order: int
    visible: bool = True


class PageOrderUpdate(BaseModel):
    pages: list[PageOrderItem]


class AssetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    filename: str | None
    mime: str
    size_bytes: int
    sort_order: int
    url: str | None = None


class PageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: int
    key: str
    title: str
    page_type: str
    sort_order: int
    visible: bool
    payload: dict[str, Any]
    version: int
    assets: list[AssetRead] = Field(default_factory=list)


class PageSplit(BaseModel):
    split_at: str = Field(min_length=3, max_length=128)
    version: int
    title: str = Field(min_length=1, max_length=160)
    payload: dict[str, Any]


class PageSplitRead(BaseModel):
    source: PageRead
    continuation: PageRead


class ProjectRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    meeting_id: int
    name: str
    kind: str
    sort_order: int
    note: str | None


class MeetingRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    meeting_date: date | None
    country: str | None
    status: str
    note: str | None
    agenda: list[AgendaEntry | str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    projects: list[ProjectRead] = Field(default_factory=list)


class MeetingSummary(BaseModel):
    id: int
    name: str
    meeting_date: date | None
    country: str | None
    status: str
    project_count: int


class HealthRead(BaseModel):
    status: str
    app: str
    version: str



