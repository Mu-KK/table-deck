from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Project
from ..repository import add_page, get_project
from ..schemas import (
    PageCreate,
    PageOrderUpdate,
    PageRead,
    ProjectRead,
    ProjectUpdate,
)

router = APIRouter(prefix="/projects", tags=["projects"])


@router.get("/{project_id}", response_model=ProjectRead)
def projects_show(project_id: int, session: Session = Depends(get_db)):
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "Project not found")
    return project


@router.patch("/{project_id}", response_model=ProjectRead)
def projects_update(
    project_id: int, body: ProjectUpdate, session: Session = Depends(get_db)
):
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "Project not found")
    for field, value in body.model_dump(exclude_unset=True).items():
        cleaned = str(value).strip() if field == "name" and value is not None else value
        setattr(project, field, cleaned)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(409, "A project with this name already exists") from exc
    return project


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def projects_delete(project_id: int, session: Session = Depends(get_db)):
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "Project not found")
    session.delete(project)


@router.get("/{project_id}/pages", response_model=list[PageRead])
def pages_index(project_id: int, session: Session = Depends(get_db)):
    project = get_project(session, project_id)
    if project is None:
        raise HTTPException(404, "Project not found")
    return project.pages


@router.post(
    "/{project_id}/pages",
    response_model=PageRead,
    status_code=status.HTTP_201_CREATED,
)
def pages_create(project_id: int, body: PageCreate, session: Session = Depends(get_db)):
    project = get_project(session, project_id)
    if project is None:
        raise HTTPException(404, "Project not found")
    page = add_page(session, project, body)
    session.commit()
    return page


@router.put("/{project_id}/pages/order", response_model=list[PageRead])
def pages_reorder(
    project_id: int, body: PageOrderUpdate, session: Session = Depends(get_db)
):
    project = get_project(session, project_id)
    if project is None:
        raise HTTPException(404, "Project not found")
    by_id = {page.id: page for page in project.pages}
    for item in body.pages:
        page = by_id.get(item.id)
        if page is None:
            raise HTTPException(400, f"Page {item.id} does not belong to this project")
        page.sort_order = item.sort_order
        page.visible = item.visible
    session.commit()
    return sorted(project.pages, key=lambda page: (page.sort_order, page.id))
