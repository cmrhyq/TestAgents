from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from src.api.deps import get_db
from src.data.models.agent_tool_call import AgentToolCall
from src.data.models.environment import Environment
from src.data.models.space import Space
from src.data.schemas.agent_run import AgentRunBrief
from src.data.schemas.agent_tool_call import AgentToolCallDetail, AgentToolCallResponse
from src.data.schemas.report import (
    ReportDetailResponse,
    ReportListResponse,
    ReportResponse,
    ReportStat,
)
from src.data.services import AgentRunService, AgentToolCallService

router = APIRouter(prefix="/reports", tags=["测试报告"])


def _is_success(call: AgentToolCall) -> bool:
    """HTTP 2xx 才算成功——口径与 ``ReportStat.success_count`` 保持一致。"""
    code = call.http_status_code
    return code is not None and 200 <= code <= 299


def _percentile(values: list[int], ratio: float) -> float:
    """计算分位值；空列表返回 0。"""
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(int(len(ordered) * ratio), len(ordered) - 1)
    return float(ordered[index])


def _conclusion(run_status: str, stat: ReportStat) -> str:
    """报告结论：只看接口结果与断言结果，不看工具层 ``ok``。"""
    if run_status == "running":
        return "running"
    if run_status in {"failed", "cancelled"}:
        return "failed"
    if stat.request_count == 0:
        return "failed"
    if stat.blocked_count == stat.request_count:
        return "blocked"
    if stat.error_count > 0 or stat.exception_count > 0 or stat.assertion_failed > 0:
        return "failed"
    return "passed"


def _stat_from_calls(calls: list[AgentToolCall], run_status: str) -> ReportStat:
    """从请求清单就地算统计，避免详情页再打一次聚合查询。"""
    total = len(calls)
    success = sum(1 for call in calls if _is_success(call))
    # 没有状态码 = 根本没拿到响应（网络异常 / 参数不合法 / 生产环境被拦截）。
    # 不能看 ok：``send_request`` 返回 {"error": ...} 时工具层仍记为成功。
    exception = sum(1 for call in calls if call.http_status_code is None)
    blocked = sum(1 for call in calls if call.blocked == 1)
    no_response = sum(1 for call in calls if call.http_status_code is None and call.blocked != 1)
    redirect = sum(1 for call in calls if call.http_status_code is not None and 300 <= call.http_status_code <= 399)
    client_error = sum(1 for call in calls if call.http_status_code is not None and 400 <= call.http_status_code <= 499)
    server_error = sum(1 for call in calls if call.http_status_code is not None and 500 <= call.http_status_code <= 599)

    durations = [call.duration_ms for call in calls]
    # 报告里的「响应耗时」优先用 HTTP 层耗时，旧数据没有该列时回退工具耗时
    response_times = [
        call.response_time_ms if call.response_time_ms is not None else call.duration_ms for call in calls
    ]
    endpoint_ids = {call.endpoint_id for call in calls if call.endpoint_id is not None}
    linked = sum(1 for call in calls if call.endpoint_id is not None)
    assertion_total = sum(call.assertion_total for call in calls)
    assertion_passed = sum(call.assertion_passed for call in calls)
    assertion_failed = max(assertion_total - assertion_passed, 0)

    stat = ReportStat(
        request_count=total,
        success_count=success,
        # 非 2xx 但拿到了响应的次数：total - success 里再剔掉「连响应都没有」的
        error_count=max(total - success - exception, 0),
        exception_count=exception,
        success_rate=round(success / total * 100, 2) if total else 0.0,
        avg_duration_ms=round(sum(durations) / total, 2) if total else 0.0,
        min_duration_ms=float(min(durations)) if durations else 0.0,
        max_duration_ms=float(max(durations)) if durations else 0.0,
        p50_duration_ms=_percentile(durations, 0.50),
        p95_duration_ms=_percentile(durations, 0.95),
        avg_response_time_ms=round(sum(response_times) / total, 2) if total else 0.0,
        total_response_bytes=sum(call.response_size_bytes for call in calls),
        passed_request_count=success,
        failed_request_count=max(total - success - exception, 0),
        no_response_count=no_response,
        blocked_count=blocked,
        status_counts={
            "2xx": success,
            "3xx": redirect,
            "4xx": client_error,
            "5xx": server_error,
            "none": exception,
        },
        linked_request_count=linked,
        unlinked_request_count=total - linked,
        endpoint_count=len(endpoint_ids),
        assertion_total=assertion_total,
        assertion_passed=assertion_passed,
        assertion_failed=assertion_failed,
        assertion_pass_rate=round(assertion_passed / assertion_total * 100, 2) if assertion_total else 0.0,
        first_request_at=min((call.created_at for call in calls), default=None),
        last_request_at=max((call.created_at for call in calls), default=None),
    )
    return stat.model_copy(update={"conclusion": _conclusion(run_status, stat)})


def _fill_run_context(run_brief: AgentRunBrief, db: Session, run) -> AgentRunBrief:
    """补入空间/环境名称与生产标记；接口名称不做任何路径匹配。"""
    space = db.get(Space, run.space_id) if run.space_id is not None else None
    environment = db.get(Environment, run.environment_id) if run.environment_id is not None else None
    return run_brief.model_copy(
        update={
            "space_name": space.name if space is not None else "",
            "environment_name": environment.name if environment is not None else "",
            "environment_base_url": environment.base_url if environment is not None else "",
            "is_production": environment.is_production if environment is not None else 0,
        }
    )


@router.get("/", response_model=ReportListResponse)
def list_reports(
    space_id: int | None = Query(default=None, description="按空间 ID 筛选"),
    status: str | None = Query(default=None, description="按执行状态筛选"),
    page: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页数量"),
    db: Session = Depends(get_db),
):
    """查询报告列表：按 ``run_id`` 聚合 send_request，只含有 HTTP 请求的执行。"""
    rows, total = AgentToolCallService(db).list_http_run_stats(space_id, status, page, page_size)

    items = []
    for row in rows:
        request_count = int(row.request_count or 0)
        success_count = int(row.success_count or 0)
        exception_count = int(row.exception_count or 0)
        blocked_count = int(row.blocked_count or 0)
        assertion_total = int(row.assertion_total or 0)
        assertion_passed = int(row.assertion_passed or 0)
        assertion_failed = max(assertion_total - assertion_passed, 0)
        endpoint_count = int(row.endpoint_count or 0)
        linked_count = int(row.linked_request_count or 0)

        stat = ReportStat(
            request_count=request_count,
            success_count=success_count,
            error_count=max(request_count - success_count - exception_count, 0),
            exception_count=exception_count,
            success_rate=round(success_count / request_count * 100, 2) if request_count else 0.0,
            avg_duration_ms=round(float(row.avg_duration_ms or 0.0), 2),
            passed_request_count=success_count,
            failed_request_count=max(request_count - success_count - exception_count, 0),
            no_response_count=max(exception_count - blocked_count, 0),
            blocked_count=blocked_count,
            status_counts={
                "2xx": success_count,
                "3xx": int(row.redirect_count or 0),
                "4xx": int(row.client_error_count or 0),
                "5xx": int(row.server_error_count or 0),
                "none": exception_count,
            },
            linked_request_count=linked_count,
            unlinked_request_count=max(request_count - linked_count, 0),
            endpoint_count=endpoint_count,
            assertion_total=assertion_total,
            assertion_passed=assertion_passed,
            assertion_failed=assertion_failed,
            assertion_pass_rate=round(assertion_passed / assertion_total * 100, 2) if assertion_total else 0.0,
            first_request_at=row.first_request_at,
            last_request_at=row.last_request_at,
        )
        stat = stat.model_copy(update={"conclusion": _conclusion(row.status or "", stat)})

        items.append(
            ReportResponse(
                **stat.model_dump(),
                run_id=row.run_id,
                title=row.title or "",
                status=row.status or "",
                mode=row.mode or "",
                space_id=row.space_id,
                space_name=row.space_name or "",
                environment_name=row.environment_name or "",
                run_created_at=row.run_created_at or "",
            )
        )

    return ReportListResponse(items=items, total=total, page=page, page_size=page_size)


@router.get("/{run_id}", response_model=ReportDetailResponse)
def get_report_detail(run_id: int, db: Session = Depends(get_db)):
    """报告详情：执行摘要 + 统计 + 请求清单（不含请求/响应正文）。"""
    run = AgentRunService(db).get_or_raise(run_id, "执行记录不存在")
    calls = AgentToolCallService(db).list_http_requests(run_id)
    run_brief = _fill_run_context(AgentRunBrief.model_validate(run), db, run)

    return ReportDetailResponse(
        run=run_brief,
        stat=_stat_from_calls(calls, run.status),
        requests=[AgentToolCallResponse.model_validate(call) for call in calls],
    )


@router.get("/{run_id}/requests/{request_id}", response_model=AgentToolCallDetail)
def get_report_request(run_id: int, request_id: int, db: Session = Depends(get_db)):
    """单条请求的完整请求/响应正文（详情页展开某一行时懒加载）。"""
    call = AgentToolCallService(db).get_http_request_or_raise(run_id, request_id)
    return AgentToolCallDetail.model_validate(call)
