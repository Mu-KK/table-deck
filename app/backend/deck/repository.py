from __future__ import annotations

import hashlib
import re
from datetime import date
from typing import Any
from uuid import uuid4

from fastapi import UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from .models import Asset, Meeting, Page, Project
from .schemas import (
    MeetingCreate,
    MeetingSummary,
    PageCreate,
    PageSplit,
    ProjectCreate,
)

# 新建章节时只创建一个空白内容页；页面标题、内容与章节结构完全由用户决定。
DEFAULT_PAGES = (("content_1", "内容页 1", "module"),)


SPLIT_MESSAGES = {
    "empty_title": "Page title cannot be empty",
    "missing_block": "The selected content block does not exist on this page",
    "keep_block": "At least one content block must remain on the original page",
}

ASSET_MESSAGES = {
    "mime": "Only image files are supported",
    "too_large": "Image must be 15 MB or smaller",
}


def _slug(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "_", value.casefold()).strip("_")
    return cleaned[:40] or uuid4().hex[:8]


def list_meetings(session: Session) -> list[MeetingSummary]:
    counts = {
        int(meeting_id): int(count)
        for meeting_id, count in session.execute(
            select(Project.meeting_id, func.count(Project.id)).group_by(
                Project.meeting_id
            )
        ).all()
    }
    meetings = session.scalars(
        select(Meeting).order_by(
            Meeting.meeting_date.desc().nullslast(), Meeting.id.desc()
        )
    ).all()
    return [
        MeetingSummary(
            id=meeting.id,
            name=meeting.name,
            meeting_date=meeting.meeting_date,
            country=meeting.country,
            status=meeting.status,
            project_count=int(counts.get(meeting.id, 0)),
        )
        for meeting in meetings
    ]


def get_meeting(session: Session, meeting_id: int) -> Meeting | None:
    return session.scalar(
        select(Meeting)
        .options(selectinload(Meeting.projects))
        .where(Meeting.id == meeting_id)
    )


def create_meeting(session: Session, body: MeetingCreate) -> Meeting:
    meeting = Meeting(
        name=body.name.strip(),
        meeting_date=body.meeting_date or date.today(),
        country=(body.country or "").strip() or None,
        note=body.note,
    )
    session.add(meeting)
    session.flush()
    return meeting


def get_project(session: Session, project_id: int) -> Project | None:
    return session.scalar(
        select(Project)
        .options(selectinload(Project.pages).selectinload(Page.assets))
        .where(Project.id == project_id)
    )


def create_project(session: Session, meeting: Meeting, body: ProjectCreate) -> Project:
    next_order = session.scalar(
        select(func.coalesce(func.max(Project.sort_order), -1) + 1).where(
            Project.meeting_id == meeting.id
        )
    )
    project = Project(
        meeting_id=meeting.id,
        name=body.name.strip(),
        kind="cn",
        note=body.note,
        sort_order=int(next_order or 0),
    )
    session.add(project)
    session.flush()
    for index, (key, title, page_type) in enumerate(DEFAULT_PAGES):
        payload: dict[str, Any] = {
            "tables": [],
            "content_order": [],
            "texts": [],
        }
        session.add(
            Page(
                project_id=project.id,
                key=key,
                title=title,
                page_type=page_type,
                sort_order=index,
                visible=True,
                payload=payload,
            )
        )
    session.flush()
    return project


def add_page(session: Session, project: Project, body: PageCreate) -> Page:
    next_order = session.scalar(
        select(func.coalesce(func.max(Page.sort_order), -1) + 1).where(
            Page.project_id == project.id
        )
    )
    key = f"custom_{_slug(body.title)}_{uuid4().hex[:6]}"
    page = Page(
        project_id=project.id,
        key=key,
        title=body.title.strip(),
        page_type=body.page_type,
        sort_order=int(next_order or 0),
        visible=True,
        payload={"tables": [], "content_order": [], "texts": []},
    )
    session.add(page)
    session.flush()
    return page


def _manual_page_order(
    payload: dict[str, Any],
    asset_ids: set[int],
) -> tuple[list[str], dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    tables = [
        item
        for item in payload.get("tables", [])
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    ]
    texts = [
        item
        for item in payload.get("texts", [])
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    ]
    table_by_key = {f"table:{item['id']}": item for item in tables}
    text_by_key = {f"text:{item['id']}": item for item in texts}
    valid = [
        *table_by_key,
        *text_by_key,
        *(f"asset:{asset_id}" for asset_id in asset_ids),
    ]
    saved = [
        key
        for key in payload.get("content_order", [])
        if isinstance(key, str) and key in valid
    ]
    implicit = [key for key in (*table_by_key, *text_by_key) if key not in saved]
    return [*saved, *implicit], table_by_key, text_by_key


def split_page(
    session: Session,
    page: Page,
    body: PageSplit,
) -> tuple[Page, Page]:
    title = body.title.strip()
    if not title:
        raise ValueError(SPLIT_MESSAGES["empty_title"])

    payload = body.payload
    asset_by_id = {asset.id: asset for asset in page.assets}
    order, table_by_key, text_by_key = _manual_page_order(payload, set(asset_by_id))
    if body.split_at not in order:
        raise ValueError(SPLIT_MESSAGES["missing_block"])
    split_index = order.index(body.split_at)
    if split_index == 0:
        raise ValueError(SPLIT_MESSAGES["keep_block"])

    before_keys = order[:split_index]
    after_keys = order[split_index:]
    source_payload = {
        **payload,
        "tables": [table_by_key[key] for key in before_keys if key in table_by_key],
        "texts": [text_by_key[key] for key in before_keys if key in text_by_key],
        "content_order": before_keys,
    }
    continuation_payload = {
        **payload,
        "tables": [table_by_key[key] for key in after_keys if key in table_by_key],
        "texts": [text_by_key[key] for key in after_keys if key in text_by_key],
        "content_order": after_keys,
        "layout_key": payload.get("layout_key") or page.key,
        "manual_continuation": True,
    }

    pages = session.scalars(
        select(Page)
        .where(Page.project_id == page.project_id)
        .order_by(Page.sort_order, Page.id)
    ).all()
    source_index = next(index for index, item in enumerate(pages) if item.id == page.id)
    for following in pages[source_index + 1 :]:
        following.sort_order += 1

    page.title = title
    page.payload = source_payload
    page.version += 1
    continuation = Page(
        project_id=page.project_id,
        key=f"custom_{_slug(title)}_{uuid4().hex[:6]}",
        title=title,
        page_type="custom",
        sort_order=page.sort_order + 1,
        visible=page.visible,
        payload=continuation_payload,
    )
    session.add(continuation)
    session.flush()

    moved_asset_ids = [
        int(key.split(":", 2)[1]) for key in after_keys if key.startswith("asset:")
    ]
    for sort_order, asset_id in enumerate(moved_asset_ids):
        asset = asset_by_id[asset_id]
        asset.page = continuation
        asset.sort_order = sort_order

    session.flush()
    return page, continuation


def add_asset(
    session: Session,
    page: Page,
    upload: UploadFile,
    mime: str,
    content: bytes,
    filename: str | None,
) -> Asset:
    if not mime.startswith("image/"):
        raise ValueError(ASSET_MESSAGES["mime"])
    if len(content) > 15 * 1024 * 1024:
        raise ValueError(ASSET_MESSAGES["too_large"])
    next_order = session.scalar(
        select(func.coalesce(func.max(Asset.sort_order), -1) + 1).where(
            Asset.page_id == page.id
        )
    )
    asset = Asset(
        page_id=page.id,
        filename=filename,
        mime=mime,
        size_bytes=len(content),
        sha256=hashlib.sha256(content).hexdigest(),
        sort_order=int(next_order or 0),
        data=content,
    )
    session.add(asset)
    session.flush()
    return asset
