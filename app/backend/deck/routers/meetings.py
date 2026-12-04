from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Meeting
from ..repository import create_meeting, create_project, get_meeting, list_meetings
from ..schemas import (
    MeetingCreate,
    MeetingRead,
    MeetingSummary,
    MeetingUpdate,
    ProjectCreate,
    ProjectRead,
)

router = APIRouter(prefix="/meetings", tags=["meetings"])


@router.get("", response_model=list[MeetingSummary])
def meetings_index(session: Session = Depends(get_db)):
    return list_meetings(session)


@router.post("", response_model=MeetingRead, status_code=status.HTTP_201_CREATED)
def meetings_create(body: MeetingCreate, session: Session = Depends(get_db)):
    meeting = create_meeting(session, body)
    session.commit()
    return get_meeting(session, meeting.id)


@router.get("/{meeting_id}", response_model=MeetingRead)
def meetings_show(meeting_id: int, session: Session = Depends(get_db)):
    meeting = get_meeting(session, meeting_id)
    if meeting is None:
        raise HTTPException(404, "Meeting not found")
    return meeting


@router.patch("/{meeting_id}", response_model=MeetingRead)
def meetings_update(
    meeting_id: int, body: MeetingUpdate, session: Session = Depends(get_db)
):
    meeting = session.get(Meeting, meeting_id)
    if meeting is None:
        raise HTTPException(404, "Meeting not found")
    for field, value in body.model_dump(exclude_unset=True).items():
        cleaned = str(value).strip() if field == "name" and value is not None else value
        setattr(meeting, field, cleaned)
    session.commit()
    return get_meeting(session, meeting_id)


@router.delete("/{meeting_id}", status_code=status.HTTP_204_NO_CONTENT)
def meetings_delete(meeting_id: int, session: Session = Depends(get_db)):
    meeting = session.get(Meeting, meeting_id)
    if meeting is None:
        raise HTTPException(404, "Meeting not found")
    session.delete(meeting)


@router.post(
    "/{meeting_id}/projects",
    response_model=ProjectRead,
    status_code=status.HTTP_201_CREATED,
)
def projects_create(
    meeting_id: int, body: ProjectCreate, session: Session = Depends(get_db)
):
    meeting = session.get(Meeting, meeting_id)
    if meeting is None:
        raise HTTPException(404, "Meeting not found")
    try:
        project = create_project(session, meeting, body)
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(409, "A project with this name already exists") from exc
    return project
