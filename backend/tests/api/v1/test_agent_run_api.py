"""Agent 执行记录 API：列表、详情、工具调用、清理与报告。

约束：`/cleanup` 路由必须排在 `/{run_id}` 之前，否则会被当作 int 解析返回 422；
`running` 记录永不进入清理候选；列表默认不返回 body，需显式 `include_body=true`。
"""

from __future__ import annotations

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from src.api.deps import get_db
from src.data.models.base import Base

SPACE_ID = 8801
OTHER_SPACE_ID = 8802


@pytest.fixture()
def factory(tmp_path):
    """构造含两个空间的临时库，返回 sessionmaker。"""
    engine = create_engine(f"sqlite:///{tmp_path / 'agent_run.db'}")
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)

    with maker() as session:
        from src.data.models.space import Space

        session.add(Space(id=SPACE_ID, name="执行记录空间", workspace_path=f"workspaces/{SPACE_ID}"))
        session.add(Space(id=OTHER_SPACE_ID, name="另一个空间", workspace_path=f"workspaces/{OTHER_SPACE_ID}"))
        session.commit()

    yield maker
    engine.dispose()


@pytest.fixture()
def client(factory) -> Generator[TestClient, None, None]:
    """把数据库依赖指向临时库的客户端。"""

    def _get_db() -> Generator[Session, None, None]:
        session = factory()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    from app import app as fastapi_app

    fastapi_app.dependency_overrides[get_db] = _get_db
    try:
        yield TestClient(fastapi_app)
    finally:
        fastapi_app.dependency_overrides.clear()


@pytest.fixture()
def seed(factory):
    """插入执行记录 + 工具留痕 + 报告行的工厂。"""

    def _seed_run(
        *,
        run_id: int,
        space_id: int = SPACE_ID,
        status: str = "completed",
        created_at: str = "2026-01-01T10:00:00.000",
        title: str = "查一下订单接口",
    ) -> int:
        """插入一条执行记录并返回其 id。"""
        from src.data.models.agent_run import AgentRun

        with factory() as session:
            session.add(
                AgentRun(
                    id=run_id,
                    space_id=space_id,
                    title=title,
                    status=status,
                    created_at=created_at,
                    updated_at=created_at,
                    tool_call_count=2,
                    ok_count=1,
                    error_count=1,
                    success_rate=50.0,
                    avg_response_time=120.0,
                )
            )
            session.commit()
        return run_id

    def _seed_tool_call(
        run_id: int,
        *,
        seq: int,
        tool_name: str = "send_request",
        ok: int = 1,
        with_http: bool = True,
        response_body: str = '{"code": 0}',
        status_code: int | None = None,
        endpoint_id: int | None = None,
        endpoint_name: str = "",
        endpoint_path: str = "",
        endpoint_method: str = "",
        request_label: str = "",
        response_time_ms: int | None = None,
        blocked: int = 0,
        assertion_total: int = 0,
        assertion_passed: int = 0,
    ) -> int:
        """插入一条工具调用留痕并返回其 id。"""
        from src.data.models.agent_tool_call import AgentToolCall

        kwargs = {}
        if with_http:
            kwargs = {
                "http_method": "POST",
                "http_url": "https://api.example.com/v1/orders",
                # ok 与状态码刻意解耦：send_request 对 4xx/5xx 不抛异常，
                # 「ok=1 + 500」是真实存在的组合，报告的成功率必须按 2xx 算
                "http_status_code": status_code if status_code is not None else (200 if ok else 500),
                "request_headers": '{"content-type": "application/json"}',
                "request_body": '{"page": 1}',
                "response_headers": '{"server": "nginx"}',
                "response_body": response_body,
                "response_size_bytes": len(response_body.encode()),
                "response_time_ms": response_time_ms,
                "blocked": blocked,
                "endpoint_id": endpoint_id,
                "endpoint_name": endpoint_name,
                "endpoint_path": endpoint_path,
                "endpoint_method": endpoint_method,
                "request_label": request_label,
                "assertion_total": assertion_total,
                "assertion_passed": assertion_passed,
            }
        with factory() as session:
            row = AgentToolCall(
                run_id=run_id,
                step_index=1,
                seq=seq,
                call_id=f"call_{seq}",
                tool_name=tool_name,
                tool_type="http" if with_http else "db",
                args_json='{"method": "POST"}',
                ok=ok,
                error_type="" if ok else "HTTPError",
                error_message="" if ok else "500 Internal Server Error",
                result_preview=response_body[:100],
                result_chars=len(response_body),
                duration_ms=45,
                **kwargs,
            )
            session.add(row)
            session.commit()
            return row.id

    return type(
        "Seed",
        (),
        {"run": staticmethod(_seed_run), "tool_call": staticmethod(_seed_tool_call)},
    )


class TestAgentRunList:
    """列表：统计列、过滤、排序与分页。"""

    def test_empty_list(self, client):
        response = client.get("/api/v1/agent/runs/")

        assert response.status_code == 200, response.text
        body = response.json()
        assert body["items"] == []
        assert body["total"] == 0

    def test_returns_new_stat_columns(self, client, seed):
        seed.run(run_id=1001)
        body = client.get("/api/v1/agent/runs/").json()

        item = body["items"][0]
        # 新统计列，旧字段必须消失
        assert item["tool_call_count"] == 2
        assert item["ok_count"] == 1
        assert item["error_count"] == 1
        assert item["success_rate"] == 50.0
        assert item["avg_response_time"] == 120.0
        assert "pass_rate" not in item
        assert "total_cases" not in item

    def test_filter_by_space_and_status(self, client, seed):
        seed.run(run_id=1002, space_id=SPACE_ID, status="completed")
        seed.run(run_id=1003, space_id=OTHER_SPACE_ID, status="completed")
        seed.run(run_id=1004, space_id=SPACE_ID, status="failed")

        by_space = client.get("/api/v1/agent/runs/", params={"space_id": SPACE_ID}).json()
        assert {i["id"] for i in by_space["items"]} == {1002, 1004}

        by_status = client.get("/api/v1/agent/runs/", params={"status": "failed"}).json()
        assert {i["id"] for i in by_status["items"]} == {1004}

    def test_sorted_by_created_at_desc(self, client, seed):
        seed.run(run_id=1005, created_at="2026-01-01T10:00:00.000")
        seed.run(run_id=1006, created_at="2026-03-01T10:00:00.000")
        seed.run(run_id=1007, created_at="2026-02-01T10:00:00.000")

        items = client.get("/api/v1/agent/runs/").json()["items"]
        assert [i["id"] for i in items] == [1006, 1007, 1005]

    def test_pagination(self, client, seed):
        for index in range(5):
            seed.run(run_id=1100 + index, created_at=f"2026-01-0{index + 1}T10:00:00.000")

        page2 = client.get("/api/v1/agent/runs/", params={"page": 2, "page_size": 2}).json()
        assert page2["total"] == 5
        assert len(page2["items"]) == 2
        # 倒序第 2 页对应 1102、1101
        assert [i["id"] for i in page2["items"]] == [1102, 1101]


class TestAgentRunDetail:
    """详情内嵌工具调用摘要，记录缺失返回 404。"""

    def test_detail_embeds_tool_call_briefs(self, client, seed):
        seed.run(run_id=1200)
        seed.tool_call(1200, seq=1, ok=1)
        seed.tool_call(1200, seq=2, ok=0)

        response = client.get("/api/v1/agent/runs/1200")

        assert response.status_code == 200, response.text
        body = response.json()
        assert body["id"] == 1200
        assert body["title"] == "查一下订单接口"
        assert len(body["tool_calls"]) == 2
        first = body["tool_calls"][0]
        assert first["seq"] == 1
        assert first["tool_name"] == "send_request"
        assert first["http_method"] == "POST"
        # 摘要不带正文
        assert "request_body" not in first
        assert "response_body" not in first

    def test_detail_404(self, client):
        response = client.get("/api/v1/agent/runs/999999")

        assert response.status_code == 404, response.text


class TestAgentToolCallList:
    """工具调用列表与 body 的按需返回。"""

    def test_excludes_body_by_default(self, client, seed):
        seed.run(run_id=1300)
        seed.tool_call(1300, seq=1, response_body='{"code": 0}')

        body = client.get("/api/v1/agent/runs/1300/tool-calls").json()

        assert body["total"] == 1
        item = body["items"][0]
        # 默认返回字段不存在而非 null，避免被误读为本次调用无请求体
        assert "request_body" not in item
        assert "response_body" not in item
        assert "args_json" not in item
        assert item["response_size_bytes"] == len('{"code": 0}')

    def test_include_body_true_returns_content(self, client, seed):
        seed.run(run_id=1301)
        seed.tool_call(1301, seq=1, response_body='{"code": 0, "data": []}')

        body = client.get("/api/v1/agent/runs/1301/tool-calls", params={"include_body": True}).json()

        item = body["items"][0]
        assert item["request_body"] == '{"page": 1}'
        assert item["response_body"] == '{"code": 0, "data": []}'

    def test_non_http_tool_has_null_http_columns(self, client, seed):
        seed.run(run_id=1302)
        seed.tool_call(1302, seq=1, tool_name="query_db", with_http=False)

        item = client.get("/api/v1/agent/runs/1302/tool-calls").json()["items"][0]

        assert item["tool_type"] == "db"
        assert item["http_url"] is None
        assert item["http_status_code"] is None

    def test_404_when_run_missing(self, client):
        response = client.get("/api/v1/agent/runs/999998/tool-calls")

        assert response.status_code == 404, response.text


class TestCleanupRoute:
    """清理路由匹配与清理范围。"""

    def test_cleanup_route_not_shadowed_by_run_id(self, client):
        """路由顺序回归：`/cleanup` 排在 `/{run_id}` 之后会被当作 int 解析并返回 422。"""
        response = client.delete("/api/v1/agent/runs/cleanup", params={"dry_run": True})

        assert response.status_code == 200, response.text
        assert "cutoff" in response.json()

    def test_dry_run_deletes_nothing(self, client, seed):
        seed.run(run_id=1400, created_at="2020-01-01T00:00:00.000", status="completed")

        body = client.delete("/api/v1/agent/runs/cleanup", params={"days": 90, "dry_run": True}).json()

        assert body["dry_run"] is True
        assert body["deleted_runs"] == 1
        assert body["deleted_tool_calls"] == 0
        # 试运行不真删
        assert client.get("/api/v1/agent/runs/").json()["total"] == 1

    def test_real_cleanup_removes_old_terminal_runs(self, client, seed):
        seed.run(run_id=1401, created_at="2020-01-01T00:00:00.000", status="completed")
        seed.tool_call(1401, seq=1)

        body = client.delete("/api/v1/agent/runs/cleanup", params={"days": 90}).json()

        assert body["deleted_runs"] == 1
        assert body["deleted_tool_calls"] == 1
        # 报告不再是独立表，跟着 run 一起消失，没有额外的清理计数
        assert "deleted_reports" not in body
        assert client.get("/api/v1/agent/runs/").json()["total"] == 0
        assert client.get("/api/v1/agent/runs/1401").status_code == 404
        assert client.get("/api/v1/reports/").json()["total"] == 0

    def test_running_runs_never_cleaned(self, client, seed):
        seed.run(run_id=1402, created_at="2020-01-01T00:00:00.000", status="running")

        body = client.delete("/api/v1/agent/runs/cleanup", params={"days": 1}).json()

        assert body["deleted_runs"] == 0
        assert client.get("/api/v1/agent/runs/").json()["total"] == 1

    def test_recent_runs_survive_cleanup(self, client, seed):
        from src.data.models.base import local_now

        seed.run(run_id=1403, created_at=local_now(), status="completed")

        body = client.delete("/api/v1/agent/runs/cleanup", params={"days": 90}).json()

        assert body["deleted_runs"] == 0
        assert client.get("/api/v1/agent/runs/").json()["total"] == 1

    def test_space_scoped_cleanup(self, client, seed):
        seed.run(run_id=1404, space_id=SPACE_ID, created_at="2020-01-01T00:00:00.000")
        seed.run(run_id=1405, space_id=OTHER_SPACE_ID, created_at="2020-01-01T00:00:00.000")

        body = client.delete("/api/v1/agent/runs/cleanup", params={"days": 90, "space_id": SPACE_ID}).json()

        assert body["deleted_runs"] == 1
        remaining = client.get("/api/v1/agent/runs/").json()["items"]
        assert [i["id"] for i in remaining] == [1405]


class TestReportApi:
    """报告 = 一次执行里所有 send_request 的请求/响应，成功率按 HTTP 2xx 算。"""

    def test_list_groups_by_run_and_only_counts_http_calls(self, client, seed):
        seed.run(run_id=1500, title="验证下单链路")
        seed.tool_call(1500, seq=1)
        seed.tool_call(1500, seq=2, tool_name="query_db", with_http=False)
        # 只有 query_db、没有 send_request 的执行不该出现在报告里
        seed.run(run_id=1503, title="只查库的执行")
        seed.tool_call(1503, seq=1, tool_name="query_db", with_http=False)

        body = client.get("/api/v1/reports/").json()

        assert body["total"] == 1
        item = body["items"][0]
        assert item["run_id"] == 1500
        assert item["title"] == "验证下单链路"
        assert item["request_count"] == 1
        assert item["success_count"] == 1
        assert item["success_rate"] == 100.0
        # 旧的报告行字段必须彻底消失
        assert "file_path" not in item
        assert "run_title" not in item

    def test_success_rate_uses_http_2xx_not_tool_ok(self, client, seed):
        """ok=1 但状态码 500 必须算失败——这是最容易搞错的口径。"""
        seed.run(run_id=1510)
        seed.tool_call(1510, seq=1, ok=1, status_code=200)
        seed.tool_call(1510, seq=2, ok=1, status_code=500)
        seed.tool_call(1510, seq=3, ok=0, with_http=False)  # 连响应都没有

        item = client.get("/api/v1/reports/").json()["items"][0]

        assert item["request_count"] == 3
        assert item["success_count"] == 1
        assert item["error_count"] == 1
        assert item["exception_count"] == 1
        assert item["success_rate"] == 33.33

    def test_ok_without_status_code_counts_as_exception(self, client, seed):
        """返回 {"error": ...} 时 ok=1 但没有状态码——必须算异常，不能算成功。"""
        seed.run(run_id=1515)
        seed.tool_call(1515, seq=1, ok=1, with_http=False)

        item = client.get("/api/v1/reports/").json()["items"][0]

        assert item["success_count"] == 0
        assert item["exception_count"] == 1
        assert item["error_count"] == 0
        assert item["success_rate"] == 0.0

    def test_filter_by_space_and_status(self, client, seed):
        seed.run(run_id=1520, space_id=SPACE_ID, status="completed")
        seed.run(run_id=1521, space_id=OTHER_SPACE_ID, status="completed")
        seed.run(run_id=1522, space_id=SPACE_ID, status="failed")
        for run_id in (1520, 1521, 1522):
            seed.tool_call(run_id, seq=1)

        by_space = client.get("/api/v1/reports/", params={"space_id": SPACE_ID}).json()
        assert {i["run_id"] for i in by_space["items"]} == {1520, 1522}
        assert by_space["total"] == 2

        by_status = client.get("/api/v1/reports/", params={"status": "failed"}).json()
        assert {i["run_id"] for i in by_status["items"]} == {1522}

    def test_detail_returns_stat_and_requests_without_body(self, client, seed):
        seed.run(run_id=1530, title="验证退款链路")
        seed.tool_call(1530, seq=1, status_code=200)
        seed.tool_call(1530, seq=2, status_code=404)

        body = client.get("/api/v1/reports/1530").json()

        assert body["run"]["id"] == 1530
        assert body["run"]["title"] == "验证退款链路"
        assert body["stat"]["request_count"] == 2
        assert body["stat"]["success_count"] == 1
        assert body["stat"]["error_count"] == 1
        assert body["stat"]["success_rate"] == 50.0
        assert len(body["requests"]) == 2
        # 正文必须留给懒加载接口，列表里不出现
        assert "response_body" not in body["requests"][0]
        assert "request_body" not in body["requests"][0]

    def test_detail_exposes_endpoint_snapshot_and_assertions(self, client, seed):
        """接口名称来自执行时快照；断言通过率与 HTTP 成功率分开统计。"""
        seed.run(run_id=1550, title="验证下单链路")
        seed.tool_call(
            1550,
            seq=1,
            status_code=200,
            endpoint_id=900,
            endpoint_name="创建订单",
            endpoint_path="/orders",
            endpoint_method="POST",
            request_label="下单成功场景",
            response_time_ms=50,
            assertion_total=2,
            assertion_passed=1,
        )

        body = client.get("/api/v1/reports/1550").json()

        request = body["requests"][0]
        assert request["endpoint_id"] == 900
        assert request["endpoint_name"] == "创建订单"
        assert request["endpoint_path"] == "/orders"
        assert request["endpoint_method"] == "POST"
        assert request["request_label"] == "下单成功场景"
        assert request["http_result"] == "passed"
        assert request["assertion_result"] == "failed"
        assert request["assertion_failed"] == 1
        assert request["response_time_ms"] == 50

        stat = body["stat"]
        assert stat["endpoint_count"] == 1
        assert stat["linked_request_count"] == 1
        assert stat["assertion_total"] == 2
        assert stat["assertion_passed"] == 1
        assert stat["assertion_pass_rate"] == 50.0
        assert stat["conclusion"] == "failed"
        assert body["run"]["space_name"] == "执行记录空间"

    def test_detail_404_when_run_missing(self, client):
        assert client.get("/api/v1/reports/999999").status_code == 404

    def test_single_request_returns_full_payload(self, client, seed):
        seed.run(run_id=1540)
        request_id = seed.tool_call(1540, seq=1, response_body='{"code": 0, "data": []}')

        body = client.get(f"/api/v1/reports/1540/requests/{request_id}").json()

        assert body["request_body"] == '{"page": 1}'
        assert body["response_body"] == '{"code": 0, "data": []}'
        assert body["http_status_code"] == 200

    def test_single_request_scoped_by_run(self, client, seed):
        """用别的 run 的 id 拼 URL 读不到——避免越权拿别次执行的响应体。"""
        seed.run(run_id=1550)
        seed.run(run_id=1551)
        request_id = seed.tool_call(1550, seq=1)

        assert client.get(f"/api/v1/reports/1551/requests/{request_id}").status_code == 404

    def test_single_request_rejects_non_http_tool(self, client, seed):
        seed.run(run_id=1560)
        request_id = seed.tool_call(1560, seq=1, tool_name="query_db", with_http=False)

        assert client.get(f"/api/v1/reports/1560/requests/{request_id}").status_code == 404
