"""文档导入的规范中间模型与接口协议。

导入分两阶段：``preview`` 只解析并生成规范中间表示（IR），不写业务表；
``commit`` 按用户勾选从 IR 中取出条目写入环境与接口表。IR 与具体文件格式解耦，
后续接入 Postman / Apifox 等适配器时无需改动协议与前端。
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

ImportConflict = Literal["new", "exists"]
ImportSelectionMode = Literal["include", "all", "none"]


# ==================== 规范中间表示（IR） ====================


class ImportDocWarning(BaseModel):
    """解析过程中的非致命告警。"""

    code: str = Field(..., description="告警码，如 duplicate_endpoint")
    message: str = Field(..., description="面向用户的告警说明")
    target: str = Field(default="", description="告警关联的条目 key")


class ImportEnvironment(BaseModel):
    """文档中识别出的环境信息。"""

    key: str = Field(..., description="会话内稳定 key")
    name: str = Field(..., description="环境名称")
    base_url: str = Field(..., description="基础地址，不含末尾斜杠")
    description: str = Field(default="", description="环境描述")
    variables: dict[str, Any] = Field(default_factory=dict, description="环境变量")
    is_default: bool = Field(default=False, description="是否文档中的默认环境")
    conflict: ImportConflict = Field(default="new", description="与空间已有数据的冲突状态")


class ImportEndpoint(BaseModel):
    """文档中识别出的接口定义。"""

    key: str = Field(..., description="会话内稳定 key，形如 ep:GET:/users/{id}")
    operation_id: str = Field(default="", description="操作 ID")
    name: str = Field(default="", description="接口名称")
    path: str = Field(..., description="接口路径")
    method: str = Field(..., description="大写的 HTTP 方法")
    tags: list[str] = Field(default_factory=list, description="标签列表")
    summary: str = Field(default="", description="接口摘要")
    description: str = Field(default="", description="接口描述")
    params: list[Any] = Field(default_factory=list, description="请求参数定义")
    headers: list[Any] = Field(default_factory=list, description="请求头定义")
    body: Any = Field(default_factory=dict, description="请求体定义")
    responses: list[Any] = Field(default_factory=list, description="响应定义")
    security: Any = Field(default_factory=list, description="接口级认证方案")
    content_type: str = Field(default="application/json", description="请求体 Content-Type")
    deprecated: bool = Field(default=False, description="是否已废弃")
    conflict: ImportConflict = Field(default="new", description="与空间已有数据的冲突状态")


class ImportDocument(BaseModel):
    """一次解析产出的完整规范文档。"""

    format: str = Field(..., description="来源格式，如 openapi")
    spec_version: str = Field(default="", description="规范版本")
    title: str = Field(default="", description="文档标题")
    version: str = Field(default="", description="文档版本")
    environments: list[ImportEnvironment] = Field(default_factory=list)
    endpoints: list[ImportEndpoint] = Field(default_factory=list)
    warnings: list[ImportDocWarning] = Field(default_factory=list)


# ==================== 预览响应 ====================


class ImportDocumentInfo(BaseModel):
    """文档元信息摘要。"""

    format: str
    spec_version: str = ""
    title: str = ""
    version: str = ""


class ImportStats(BaseModel):
    """预览统计。"""

    endpoints: int = 0
    environments: int = 0
    warnings: int = 0
    endpoint_conflicts: int = 0
    environment_conflicts: int = 0


class ImportEndpointItem(BaseModel):
    """预览列表中的接口摘要，不携带请求体等大字段。"""

    key: str
    operation_id: str = ""
    name: str
    method: str
    path: str
    tags: list[str] = Field(default_factory=list)
    summary: str = ""
    description: str = ""
    deprecated: bool = False
    conflict: ImportConflict = "new"


class ImportEndpointPage(BaseModel):
    """接口预览分页结果。"""

    items: list[ImportEndpointItem] = Field(default_factory=list)
    total: int = 0
    conflict_count: int = 0
    page: int = 1
    page_size: int = 50


class ImportEndpointListResponse(BaseModel):
    """预览接口列表的分页响应。"""

    items: list[ImportEndpointItem] = Field(default_factory=list)
    total: int = 0
    conflict_count: int = 0
    page: int = 1
    page_size: int = 50


class ImportPreviewResponse(BaseModel):
    """创建导入预览的响应。"""

    import_id: str
    expires_at: str
    document: ImportDocumentInfo
    stats: ImportStats
    environments: list[ImportEnvironment] = Field(default_factory=list)
    endpoints: ImportEndpointPage
    # 已存在的接口 key 全集，前端可据此默认取消勾选冲突项（接口列表仍分页返回）
    conflict_endpoint_keys: list[str] = Field(default_factory=list)
    warnings: list[ImportDocWarning] = Field(default_factory=list)


# ==================== 提交请求与响应 ====================


class ImportSelection(BaseModel):
    """条目选择器：include 指定 key，all 全选后排除，none 不选。"""

    mode: ImportSelectionMode = "include"
    keys: list[str] = Field(default_factory=list)
    exclude_keys: list[str] = Field(default_factory=list)


class ImportEndpointSelection(ImportSelection):
    """接口选择器，额外携带冲突策略。"""

    conflict_policy: Literal["skip"] = Field(default="skip", description="已存在接口的处理方式")


class ImportCommitOptions(BaseModel):
    """提交选项。"""

    use_selected_as_default: bool = Field(default=False, description="是否把所选环境设为空间默认环境")


class ImportCommitRequest(BaseModel):
    """提交导入请求。"""

    environments: ImportSelection = Field(default_factory=ImportSelection)
    endpoints: ImportEndpointSelection = Field(default_factory=ImportEndpointSelection)
    options: ImportCommitOptions = Field(default_factory=ImportCommitOptions)


class ImportCreatedCount(BaseModel):
    """某一类资源的导入结果计数。"""

    created: int = 0
    skipped: int = 0
    created_ids: list[int] = Field(default_factory=list)


class ImportSkippedItem(BaseModel):
    """被跳过的条目及原因。"""

    key: str
    reason: str


class ImportCommitResponse(BaseModel):
    """提交导入的响应。"""

    import_id: str
    environments: ImportCreatedCount
    endpoints: ImportCreatedCount
    skipped: list[ImportSkippedItem] = Field(default_factory=list)
