from pydantic import BaseModel, Field, computed_field

from src.data.schemas.common import PaginatedResponse


class AgentToolCallResponse(BaseModel):
    """工具调用留痕响应体，不含请求与响应正文，供列表使用。"""

    id: int = Field(..., description="留痕 ID")
    run_id: int = Field(..., description="所属执行记录 ID")
    step_index: int = Field(default=0, description="ReAct 轮次，从 0 开始")
    seq: int = Field(default=0, description="本轮内的调用序号")
    call_id: str = Field(default="", description="模型给出的 tool_call_id")
    tool_name: str = Field(default="", description="工具名")
    tool_type: str = Field(default="other", description="工具分类：http/db/fs/exec/memory/knowledge/skill/search/other")
    ok: int = Field(
        default=0,
        description="工具执行标志：1-正常返回，0-异常/参数错误；接口成败看 http_result",
    )
    error_type: str = Field(default="", description="错误类型：异常类名或 RequestError/BlockedRequest")
    error_message: str = Field(default="", description="错误信息")
    result_preview: str = Field(default="", description="结果预览，前 4000 字")
    result_chars: int = Field(default=0, description="结果总字符数，截断前")
    duration_ms: int = Field(default=0, description="耗时，毫秒")
    http_method: str | None = Field(default=None, description="HTTP 方法")
    http_url: str | None = Field(default=None, description="请求 URL")
    http_status_code: int | None = Field(default=None, description="响应状态码")
    response_body_truncated: int = Field(default=0, description="响应体是否被截断：1-是，0-否")
    response_size_bytes: int = Field(default=0, description="响应体原始大小，字节")
    response_time_ms: int | None = Field(default=None, description="HTTP 层耗时，毫秒")
    response_content_type: str = Field(default="", description="响应 Content-Type")
    blocked: int = Field(default=0, description="是否被生产环境闸门拦截：1-是，0-否")

    # ── 接口身份快照（执行时写入，不按路径反查）──
    endpoint_id: int | None = Field(default=None, description="接口 ID；空表示未关联接口")
    endpoint_name: str = Field(default="", description="执行当时的接口名称")
    endpoint_path: str = Field(default="", description="接口模板路径")
    endpoint_method: str = Field(default="", description="接口定义里的 HTTP 方法")
    endpoint_operation_id: str = Field(default="", description="OpenAPI operationId")
    endpoint_tags: str = Field(default="[]", description="接口标签 JSON 数组")
    endpoint_version: int = Field(default=0, description="执行当时的接口版本")
    endpoint_deprecated: int = Field(default=0, description="执行时接口是否已废弃：1-是，0-否")

    # ── 用例与断言 ──
    request_label: str = Field(default="", description="用例/步骤名称")
    assertion_total: int = Field(default=0, description="断言总数")
    assertion_passed: int = Field(default=0, description="断言通过数")
    assertions_json: str = Field(default="[]", description="断言逐条明细 JSON 数组")
    created_at: str = Field(default="", description="创建时间")

    model_config = {"from_attributes": True}

    @computed_field  # type: ignore[prop-decorator]
    @property
    def http_result(self) -> str:
        """接口层结果，与工具层 ``ok`` 解耦。"""
        if self.blocked == 1:
            return "blocked"
        if self.http_status_code is None:
            return "no_response"
        if 200 <= self.http_status_code < 300:
            return "passed"
        return "failed"

    @computed_field  # type: ignore[prop-decorator]
    @property
    def assertion_result(self) -> str:
        """断言结果：未设置 / 全部通过 / 存在失败。"""
        if self.assertion_total <= 0:
            return "not_set"
        return "passed" if self.assertion_passed >= self.assertion_total else "failed"

    @computed_field  # type: ignore[prop-decorator]
    @property
    def assertion_failed(self) -> int:
        """失败断言数。"""
        return max(self.assertion_total - self.assertion_passed, 0)


class AgentToolCallDetail(AgentToolCallResponse):
    """工具调用留痕详情，包含完整请求与响应正文。"""

    args_json: str = Field(default="{}", description="工具入参，JSON 对象字符串")
    request_headers: str | None = Field(default=None, description="请求头，敏感值已脱敏")
    request_params: str | None = Field(default=None, description="查询参数")
    request_body: str | None = Field(default=None, description="请求体")
    response_headers: str | None = Field(default=None, description="响应头")
    response_body: str | None = Field(default=None, description="响应体，超过 2MB 时截断")


class AgentToolCallListResponse(PaginatedResponse[AgentToolCallResponse]):
    """工具调用留痕列表响应，默认不含正文。"""


class AgentToolCallDetailListResponse(PaginatedResponse[AgentToolCallDetail]):
    """工具调用留痕列表响应，``include_body=true`` 时使用，含正文。"""
