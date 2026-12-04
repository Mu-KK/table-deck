from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..models import Asset, Page
from ..repository import add_asset, split_page
from ..schemas import AssetRead, PageRead, PageSplit, PageSplitRead, PageUpdate

router = APIRouter(tags=["pages"])


def _asset_read(asset: Asset) -> AssetRead:
    return AssetRead(
        id=asset.id,
        filename=asset.filename,
        mime=asset.mime,
        size_bytes=asset.size_bytes,
        sort_order=asset.sort_order,
        url=f"/api/assets/{asset.id}",
    )


def _page_read(page: Page) -> PageRead:
    return PageRead(
        id=page.id,
        project_id=page.project_id,
        key=page.key,
        title=page.title,
        page_type=page.page_type,
        sort_order=page.sort_order,
        visible=page.visible,
        payload=page.payload,
        version=page.version,
        assets=[_asset_read(asset) for asset in page.assets],
    )


@router.patch("/pages/{page_id}", response_model=PageRead)
def pages_update(page_id: int, body: PageUpdate, session: Session = Depends(get_db)):
    page = session.get(Page, page_id)
    if page is None:
        raise HTTPException(404, "Page not found")
    if body.version is not None and body.version != page.version:
        raise HTTPException(409, "Page changed elsewhere; reload before saving")
    for field, value in body.model_dump(
        exclude_unset=True, exclude={"version"}
    ).items():
        setattr(page, field, value)
    page.version += 1
    session.commit()
    session.refresh(page)
    return _page_read(page)


@router.post("/pages/{page_id}/split", response_model=PageSplitRead)
def pages_split(
    page_id: int,
    body: PageSplit,
    session: Session = Depends(get_db),
):
    page = session.scalar(
        select(Page).options(selectinload(Page.assets)).where(Page.id == page_id)
    )
    if page is None:
        raise HTTPException(404, "Page not found")
    if body.version != page.version:
        raise HTTPException(409, "Page changed elsewhere; reload before splitting")
    try:
        source, continuation = split_page(session, page, body)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    session.commit()
    session.refresh(source)
    session.refresh(continuation)
    return PageSplitRead(
        source=_page_read(source),
        continuation=_page_read(continuation),
    )


@router.delete("/pages/{page_id}", status_code=status.HTTP_204_NO_CONTENT)
def pages_delete(page_id: int, session: Session = Depends(get_db)):
    page = session.get(Page, page_id)
    if page is None:
        raise HTTPException(404, "Page not found")
    session.delete(page)


@router.post(
    "/pages/{page_id}/assets",
    response_model=AssetRead,
    status_code=status.HTTP_201_CREATED,
)
async def assets_create(
    page_id: int,
    file: UploadFile = File(...),
    session: Session = Depends(get_db),
):
    page = session.get(Page, page_id)
    if page is None:
        raise HTTPException(404, "Page not found")
    content = await file.read()
    try:
        asset = add_asset(
            session,
            page,
            file,
            file.content_type or "application/octet-stream",
            content,
            file.filename,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    session.commit()
    return _asset_read(asset)


@router.delete("/assets/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
def assets_delete(asset_id: int, session: Session = Depends(get_db)):
    asset = session.get(Asset, asset_id)
    if asset is None:
        raise HTTPException(404, "Asset not found")
    session.delete(asset)


@router.get("/assets/{asset_id}")
def assets_show(asset_id: int, session: Session = Depends(get_db)):
    asset = session.get(Asset, asset_id)
    if asset is None:
        raise HTTPException(404, "Asset not found")
    return Response(
        content=asset.data,
        media_type=asset.mime,
        headers={
            "Cache-Control": "private, max-age=3600",
            "Content-Disposition": f'inline; filename="{asset.filename or asset.id}"',
        },
    )
