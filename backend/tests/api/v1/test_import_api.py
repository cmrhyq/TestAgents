"""两阶段导入的 HTTP 契约：预览不落业务表、按选择提交、冲突与过期处理。"""

from __future__ import annotations

import json
from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker

from src.api.deps import get_db
from src.data.models import Endpoint, Environment, ImportPreview, Space
from src.data.models.base import Base
from src.data.services import import_service as import_service_module

SPACE_ID = 9201


def _openapi_doc() -> dict:
    """两份环境、两个新接口与一个已存在接口的示例文档。"""
    return {
        "openapi": "3.0.3",
        "info": {"title": "用户中心", "version": "1.0.0"},
        "servers": [
            {"url": "https://dev.example.com", "description": "开发环境"},
            {"url": "https://prod.example.com", "description": "生产环境"},
        ],
        "paths": {
            "/users": {
                "get": {
                    "operationId": "listUsers",
                    "summary": "查询用户列表",
                    "tags": ["用户"],
                    "responses": {"200": {"description": "ok"}},
                }
            },
            "/orders": {
                "post": {
                    "operationId": "createOrder",
                    "summary": "创建订单",
                    "tags": ["订单"],
                    "requestBody": {"content": {"application/json": {"schema": {"type": "object"}}}},
                    "responses": {"201": {"description": "created"}},
                }
            },
        },
    }


@pytest.fixture()
def session_factory(tmp_path, monkeypatch):
    """临时库 + 预置空间，并把预览文件目录重定向到临时目录。"""
    monkeypatch.setattr(import_service_module, "_DEFAULT_PREVIEW_DIR", tmp_path / "previews")
    engine = create_engine(f"sqlite:///{tmp_path / 'import.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as s:
        s.add(Space(id=SPACE_ID, name="导入空间", workspace_path=f"workspaces/{SPACE_ID}"))
        s.commit()
    yield factory
    engine.dispose()


@pytest.fixture()
def client(session_factory) -> Generator[TestClient, None, None]:
    """替换数据库依赖的客户端，不触发 lifespan。"""
    from app import app

    def _get_db() -> Generator[Session, None, None]:
        session = session_factory()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    app.dependency_overrides[get_db] = _get_db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)


def _upload(client: TestClient, doc: dict | None = None):
    payload = json.dumps(doc or _openapi_doc(), ensure_ascii=False).encode("utf-8")
    return client.post(
        f"/api/v1/spaces/{SPACE_ID}/imports/preview",
        files={"file": ("api.json", payload, "application/json")},
    )


class TestPreview:
    """预览只读：返回识别结果与冲突标记，不产生业务写入。"""

    def test_preview_recognizes_and_marks_conflicts(self, client, session_factory):
        with session_factory() as s:
            s.add(
                Endpoint(
                    space_id=SPACE_ID,
                    operation_id="listUsers",
                    name="已有用户",
                    path="/users",
                    method="GET",
                )
            )
            s.commit()

        resp = _upload(client)
        assert resp.status_code == 200, resp.text
        body = resp.json()

        assert body["document"]["title"] == "用户中心"
        assert body["stats"]["endpoints"] == 2
        assert body["stats"]["environments"] == 2
        assert body["stats"]["endpoint_conflicts"] == 1
        assert body["conflict_endpoint_keys"] == ["ep:GET:/users"]
        assert [env["name"] for env in body["environments"]] == ["开发环境", "生产环境"]
        assert body["environments"][0]["is_default"] is True
        endpoints = {item["key"]: item for item in body["endpoints"]["items"]}
        assert endpoints["ep:GET:/users"]["conflict"] == "exists"
        assert endpoints["ep:POST:/orders"]["conflict"] == "new"

        with session_factory() as s:
            assert len(s.scalars(select(Endpoint)).all()) == 1
            assert s.scalars(select(Environment)).all() == []
            assert s.scalars(select(ImportPreview)).one().status == "pending"

    def test_preview_supports_filter_and_pagination(self, client):
        resp = _upload(client)
        import_id = resp.json()["import_id"]

        resp = client.get(
            f"/api/v1/spaces/{SPACE_ID}/imports/{import_id}/endpoints",
            params={"conflict": "new", "method": "post", "page": 1, "page_size": 1},
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["total"] == 1
        assert body["items"][0]["path"] == "/orders"

    def test_preview_rejects_invalid_file_and_unknown_space(self, client):
        resp = client.post(
            f"/api/v1/spaces/{SPACE_ID}/imports/preview",
            files={"file": ("bad.txt", b"not openapi", "text/plain")},
        )
        assert resp.status_code == 422

        resp = client.post(
            "/api/v1/spaces/999999/imports/preview",
            files={"file": ("api.json", json.dumps(_openapi_doc()).encode(), "application/json")},
        )
        assert resp.status_code == 404

    def test_empty_preview_file_rejected(self, client):
        resp = client.post(
            f"/api/v1/spaces/{SPACE_ID}/imports/preview",
            files={"file": ("empty.json", b"", "application/json")},
        )
        assert resp.status_code == 422


class TestCommit:
    """提交按勾选写库，重复提交与过期会话被拒绝。"""

    def test_commit_selected_only(self, client, session_factory):
        with session_factory() as s:
            s.add(
                Endpoint(
                    space_id=SPACE_ID,
                    operation_id="listUsers",
                    name="已有用户",
                    path="/users",
                    method="GET",
                )
            )
            s.commit()

        preview = _upload(client).json()
        import_id = preview["import_id"]

        resp = client.post(
            f"/api/v1/spaces/{SPACE_ID}/imports/{import_id}/commit",
            json={
                "environments": {"mode": "include", "keys": ["env:开发环境"]},
                "endpoints": {"mode": "include", "keys": ["ep:POST:/orders"]},
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["environments"]["created"] == 1
        assert body["endpoints"]["created"] == 1
        assert body["endpoints"]["skipped"] == 0

        with session_factory() as s:
            envs = s.scalars(select(Environment)).all()
            assert [env.name for env in envs] == ["开发环境"]
            assert envs[0].is_default == 1
            assert json.loads(envs[0].variables) == {}
            endpoints = s.scalars(select(Endpoint)).all()
            assert {(ep.method, ep.path) for ep in endpoints} == {("GET", "/users"), ("POST", "/orders")}
            assert s.scalars(select(ImportPreview)).one().status == "committed"

    def test_commit_all_with_exclude_and_default_environment(self, client, session_factory):
        with session_factory() as s:
            s.add(
                Environment(
                    space_id=SPACE_ID,
                    name="原默认",
                    base_url="https://old.example.com",
                    is_default=1,
                )
            )
            s.commit()

        preview = _upload(client).json()
        import_id = preview["import_id"]

        resp = client.post(
            f"/api/v1/spaces/{SPACE_ID}/imports/{import_id}/commit",
            json={
                "environments": {"mode": "all"},
                "endpoints": {"mode": "all", "exclude_keys": ["ep:GET:/users"]},
                "options": {"use_selected_as_default": True},
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["endpoints"]["created"] == 1

        with session_factory() as s:
            envs = {env.name: env for env in s.scalars(select(Environment)).all()}
            assert envs["原默认"].is_default == 0
            assert envs["开发环境"].is_default == 1
            assert envs["生产环境"].is_default == 0
            endpoints = s.scalars(select(Endpoint)).all()
            assert {(ep.method, ep.path) for ep in endpoints} == {("POST", "/orders")}

    def test_duplicate_commit_rejected(self, client):
        import_id = _upload(client).json()["import_id"]
        payload = {
            "environments": {"mode": "none"},
            "endpoints": {"mode": "include", "keys": ["ep:GET:/users"]},
        }
        first = client.post(f"/api/v1/spaces/{SPACE_ID}/imports/{import_id}/commit", json=payload)
        assert first.status_code == 200, first.text
        second = client.post(f"/api/v1/spaces/{SPACE_ID}/imports/{import_id}/commit", json=payload)
        assert second.status_code == 409

    def test_expired_preview_rejected(self, client, session_factory):
        import_id = _upload(client).json()["import_id"]
        with session_factory() as s:
            record = s.scalars(select(ImportPreview)).one()
            record.expires_at = "2000-01-01T00:00:00.000"
            s.commit()

        resp = client.post(
            f"/api/v1/spaces/{SPACE_ID}/imports/{import_id}/commit",
            json={"environments": {"mode": "none"}, "endpoints": {"mode": "none"}},
        )
        assert resp.status_code == 409

    def test_commit_wrong_space_returns_404(self, client):
        import_id = _upload(client).json()["import_id"]
        resp = client.post(
            f"/api/v1/spaces/999999/imports/{import_id}/commit",
            json={"environments": {"mode": "none"}, "endpoints": {"mode": "none"}},
        )
        assert resp.status_code == 404

    def test_cancel_then_commit_rejected(self, client):
        import_id = _upload(client).json()["import_id"]
        resp = client.delete(f"/api/v1/spaces/{SPACE_ID}/imports/{import_id}")
        assert resp.status_code == 204
        resp = client.post(
            f"/api/v1/spaces/{SPACE_ID}/imports/{import_id}/commit",
            json={"environments": {"mode": "none"}, "endpoints": {"mode": "none"}},
        )
        assert resp.status_code == 409


class TestLegacyRoute:
    """旧版一键导入接口保持可用。"""

    def test_legacy_parse_imports_all(self, client, session_factory):
        payload = json.dumps(_openapi_doc(), ensure_ascii=False).encode("utf-8")
        resp = client.post(
            f"/api/v1/spaces/parse/openapi/{SPACE_ID}",
            files={"file": ("api.json", payload, "application/json")},
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["endpoints_count"] == 2
        with session_factory() as s:
            assert len(s.scalars(select(Endpoint)).all()) == 2
            assert len(s.scalars(select(Environment)).all()) == 2
