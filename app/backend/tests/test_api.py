from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient

from deck.db import Base, configure_database, get_engine, init_db
from deck.main import create_app


@pytest.fixture()
def client(tmp_path):
    db_path = tmp_path / "test.db"
    configure_database(f"sqlite:///{db_path.as_posix()}")
    Base.metadata.drop_all(bind=get_engine())
    init_db()
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


def create_meeting(client: TestClient, name: str = "季度经营汇报") -> dict:
    response = client.post(
        "/api/meetings",
        json={"name": name, "meeting_date": "2026-03-31", "country": None},
    )
    assert response.status_code == 201, response.text
    return response.json()


def create_project(client: TestClient, meeting_id: int, name: str = "章节 1") -> dict:
    response = client.post(
        f"/api/meetings/{meeting_id}/projects",
        json={"name": name, "kind": "cn"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_health(client: TestClient):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_meeting_crud_and_default_project_page(client: TestClient):
    meeting = create_meeting(client)
    assert meeting["name"] == "季度经营汇报"
    assert meeting["projects"] == []

    listing = client.get("/api/meetings").json()
    assert len(listing) == 1
    assert listing[0]["project_count"] == 0

    project = create_project(client, meeting["id"])
    pages = client.get(f"/api/projects/{project['id']}/pages").json()
    assert len(pages) == 1
    assert pages[0]["title"] == "内容页 1"
    assert pages[0]["page_type"] == "module"
    assert pages[0]["payload"]["tables"] == []

    updated = client.patch(
        f"/api/meetings/{meeting['id']}",
        json={"name": "改名后的汇报", "note": "备注"},
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "改名后的汇报"

    agenda = [{"id": "custom-1", "kind": "custom", "text": "第一部分"}]
    saved = client.patch(f"/api/meetings/{meeting['id']}", json={"agenda": agenda})
    assert saved.status_code == 200
    assert saved.json()["agenda"][0]["text"] == "第一部分"

    assert client.delete(f"/api/meetings/{meeting['id']}").status_code == 204
    assert client.get(f"/api/meetings/{meeting['id']}").status_code == 404


def test_page_payload_version_conflict_and_reorder(client: TestClient):
    meeting = create_meeting(client)
    project = create_project(client, meeting["id"])
    page = client.get(f"/api/projects/{project['id']}/pages").json()[0]

    payload = {
        "tables": [
            {
                "id": "t1",
                "rows": [["项目", "金额"], ["A", "100"]],
                "header_rows": [0],
                "spans": [{"r": 1, "c": 0, "rs": 1, "cs": 2}],
            }
        ],
        "texts": [],
        "content_order": ["table:t1"],
        "image_layouts": {},
    }
    response = client.patch(
        f"/api/pages/{page['id']}",
        json={"payload": payload, "title": "经营概况", "version": page["version"]},
    )
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["payload"]["tables"][0]["spans"] == [
        {"r": 1, "c": 0, "rs": 1, "cs": 2}
    ]

    conflict = client.patch(
        f"/api/pages/{page['id']}",
        json={"payload": payload, "version": page["version"]},
    )
    assert conflict.status_code == 409

    second = client.post(
        f"/api/projects/{project['id']}/pages",
        json={"title": "分隔页", "page_type": "divider"},
    ).json()
    ordered = client.put(
        f"/api/projects/{project['id']}/pages/order",
        json={
            "pages": [
                {"id": second["id"], "sort_order": 0, "visible": True},
                {"id": page["id"], "sort_order": 1, "visible": False},
            ]
        },
    )
    assert ordered.status_code == 200
    assert [item["id"] for item in ordered.json()] == [second["id"], page["id"]]
    assert ordered.json()[1]["visible"] is False


def test_page_split_moves_following_blocks(client: TestClient):
    meeting = create_meeting(client)
    project = create_project(client, meeting["id"])
    page = client.get(f"/api/projects/{project['id']}/pages").json()[0]

    tables = [
        {"id": "t1", "rows": [["A"], ["1"]], "header_rows": [0]},
        {"id": "t2", "rows": [["B"], ["2"]], "header_rows": [0]},
    ]
    payload = {
        "tables": tables,
        "texts": [],
        "content_order": ["table:t1", "table:t2"],
        "image_layouts": {},
    }
    current = client.patch(
        f"/api/pages/{page['id']}",
        json={"payload": payload, "version": page["version"]},
    ).json()

    split = client.post(
        f"/api/pages/{page['id']}/split",
        json={
            "split_at": "table:t2",
            "version": current["version"],
            "title": "经营概况",
            "payload": payload,
        },
    )
    assert split.status_code == 200, split.text
    result = split.json()
    assert [table["id"] for table in result["source"]["payload"]["tables"]] == ["t1"]
    assert [table["id"] for table in result["continuation"]["payload"]["tables"]] == [
        "t2"
    ]
    assert result["continuation"]["payload"]["manual_continuation"] is True

    bad = client.post(
        f"/api/pages/{page['id']}/split",
        json={
            "split_at": "table:t1",
            "version": result["source"]["version"],
            "title": "经营概况",
            "payload": payload,
        },
    )
    assert bad.status_code == 400


def test_asset_upload_and_delete(client: TestClient):
    meeting = create_meeting(client)
    project = create_project(client, meeting["id"])
    page = client.get(f"/api/projects/{project['id']}/pages").json()[0]
    png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00"
        b"\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    response = client.post(
        f"/api/pages/{page['id']}/assets",
        files={"file": ("pixel.png", io.BytesIO(png), "image/png")},
    )
    assert response.status_code == 201, response.text
    asset = response.json()
    assert asset["mime"] == "image/png"

    raw = client.get(asset["url"])
    assert raw.status_code == 200
    assert raw.content == png

    assert client.delete(f"/api/assets/{asset['id']}").status_code == 204
    assert client.get(asset["url"]).status_code == 404


def test_page_project_and_meeting_cascade_deletion(client: TestClient):
    meeting = create_meeting(client)
    project = create_project(client, meeting["id"])
    page = client.get(f"/api/projects/{project['id']}/pages").json()[0]
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 32
    asset = client.post(
        f"/api/pages/{page['id']}/assets",
        files={"file": ("a.png", io.BytesIO(png), "image/png")},
    ).json()

    assert client.delete(f"/api/pages/{page['id']}").status_code == 204
    assert client.get(f"/api/projects/{project['id']}/pages").json() == []
    client.delete(f"/api/projects/{project['id']}")

    refreshed = create_project(client, meeting["id"], "章节 2")
    page = client.get(f"/api/projects/{refreshed['id']}/pages").json()[0]
    client.post(
        f"/api/pages/{page['id']}/assets",
        files={"file": ("b.png", io.BytesIO(png), "image/png")},
    )
    assert client.delete(f"/api/meetings/{meeting['id']}").status_code == 204
    assert client.get(f"/api/assets/{asset['id']}").status_code == 404
