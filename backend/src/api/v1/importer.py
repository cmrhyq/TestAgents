"""两阶段导入路由：预览、接口清单、提交与取消。"""

from fastapi import APIRouter, Depends, File, Query, UploadFile
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from src.api.deps import get_db
from src.data.schemas.importer import (
    ImportCommitRequest,
    ImportCommitResponse,
    ImportEndpointListResponse,
    ImportPreviewResponse,
)
from src.data.services import ImportService
from src.data.services.import_service import (
    DEFAULT_PAGE_SIZE,
    MAX_FILE_SIZE,
    MAX_PAGE_SIZE,
)

router = APIRouter(prefix="/spaces", tags=["导入管理"])


def _get_service(db: Session) -> ImportService:
    """构造请求级导入服务。"""
    return ImportService(db)


@router.post("/{space_id}/imports/preview", response_model=ImportPreviewResponse)
async def create_import_preview(
    space_id: int,
    file: UploadFile = File(..., description="OpenAPI 文档文件（JSON/YAML）"),
    page_size: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE, description="接口预览每页条数"),
    db: Session = Depends(get_db),
):
    """上传文档并生成导入预览，不写业务表。

    只读取上限 + 1 字节，超限文件不会完整载入内存；解析与冲突检测放入线程池，
    避免阻塞事件循环。

    Args:
        space_id: 目标空间 ID
        file: OpenAPI 文档文件
        page_size: 首屏接口列表每页条数
        db: 请求级数据库会话

    Returns:
        预览会话 ID、文档摘要、环境列表与接口首屏

    Raises:
        NotFoundError: 空间不存在
        ValidationError: 文件为空、超限、格式不支持或解析失败
    """
    content = await file.read(MAX_FILE_SIZE + 1)
    service = _get_service(db)
    return await run_in_threadpool(
        service.preview,
        space_id,
        file.filename or "",
        content,
        page=1,
        page_size=page_size,
    )


@router.get(
    "/{space_id}/imports/{import_id}/endpoints",
    response_model=ImportEndpointListResponse,
)
def list_import_endpoints(
    space_id: int,
    import_id: str,
    page: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE, description="每页条数"),
    keyword: str | None = Query(default=None, description="关键字，匹配名称、路径、摘要或 operationId"),
    method: str | None = Query(default=None, description="HTTP 方法筛选"),
    tag: str | None = Query(default=None, description="标签精确筛选"),
    conflict: str | None = Query(default=None, pattern="^(new|exists)$", description="冲突状态筛选"),
    db: Session = Depends(get_db),
):
    """分页查询预览中的接口摘要，供识别弹窗筛选与翻页。

    Args:
        space_id: 空间 ID
        import_id: 预览会话 ID
        page: 页码
        page_size: 每页条数
        keyword: 关键字过滤
        method: 方法过滤
        tag: 标签过滤
        conflict: 冲突状态过滤
        db: 请求级数据库会话

    Returns:
        过滤后的接口分页

    Raises:
        NotFoundError: 预览不存在或不属于该空间
        ConflictError: 预览已提交、已取消或已过期
    """
    return _get_service(db).list_endpoints(
        space_id,
        import_id,
        page=page,
        page_size=page_size,
        keyword=keyword,
        method=method,
        tag=tag,
        conflict=conflict,
    )


@router.post(
    "/{space_id}/imports/{import_id}/commit",
    response_model=ImportCommitResponse,
)
def commit_import(
    space_id: int,
    import_id: str,
    body: ImportCommitRequest,
    db: Session = Depends(get_db),
):
    """按用户勾选把预览中的环境与接口写入空间。

    Args:
        space_id: 空间 ID
        import_id: 预览会话 ID
        body: 选择器、冲突策略与默认环境选项
        db: 请求级数据库会话

    Returns:
        新增与跳过的条目统计

    Raises:
        NotFoundError: 预览不存在或不属于该空间
        ConflictError: 预览已提交、正在处理或已过期
        ValidationError: 待写入数据校验失败
    """
    return _get_service(db).commit(space_id, import_id, body)


@router.delete("/{space_id}/imports/{import_id}", status_code=204)
def cancel_import(space_id: int, import_id: str, db: Session = Depends(get_db)):
    """取消未提交的预览会话。

    Args:
        space_id: 空间 ID
        import_id: 预览会话 ID
        db: 请求级数据库会话

    Raises:
        NotFoundError: 预览不存在
        ConflictError: 预览已提交或已失效
    """
    _get_service(db).cancel_preview(space_id, import_id)
