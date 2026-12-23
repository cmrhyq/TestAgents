"""两阶段文档导入服务：预览（解析 + 冲突检测 + 暂存）与提交（按选择写库）。

解析结果（IR）落到本地文件，数据库只存会话元数据与状态，避免把大 JSON 塞进
SQLite。提交时在同一事务内完成状态抢占与写入，失败由会话回滚恢复。
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from src.core.errors import ConflictError, NotFoundError, ValidationError
from src.core.logging import get_logger
from src.data.enum.workflow import DataStatus
from src.data.models import Environment, ImportPreview, Space
from src.data.repositories import EndpointRepository, EnvironmentRepository
from src.data.schemas.endpoint import EndpointCreate
from src.data.schemas.environment import EnvironmentCreate
from src.data.schemas.importer import (
    ImportCommitRequest,
    ImportCommitResponse,
    ImportCreatedCount,
    ImportDocument,
    ImportDocumentInfo,
    ImportEndpoint,
    ImportEndpointItem,
    ImportEndpointListResponse,
    ImportEndpointPage,
    ImportPreviewResponse,
    ImportSelection,
    ImportSkippedItem,
    ImportStats,
)
from src.data.services.endpoint_service import EndpointService
from src.data.services.environment_service import EnvironmentService
from src.utils.importer import parse_document

logger = get_logger(__name__)

# 单文件大小上限：读取时即限流，避免超大文件占满内存
MAX_FILE_SIZE = 10 * 1024 * 1024
# 单文档接口数上限，防止单次解析/写入占用过多内存与事务时间
MAX_ENDPOINTS = 5000
# 预览会话有效期
PREVIEW_TTL_MINUTES = 30
# 预览列表默认分页
DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 100

_DEFAULT_PREVIEW_DIR = Path("uploads/import_previews")


def _now() -> datetime:
    """当前本地时间。"""
    return datetime.now()


def _fmt(dt: datetime) -> str:
    """格式化为与模型时间列一致的毫秒精度字符串。"""
    return dt.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]


class ImportService:
    """文档导入业务编排。"""

    def __init__(self, session: Session, preview_dir: str | Path | None = None) -> None:
        """绑定数据库会话与预览文件目录。

        Args:
            session: 请求级或测试注入的数据库会话
            preview_dir: 预览 IR 文件目录；默认 ``uploads/import_previews``
        """
        self._session = session
        self._preview_dir = Path(preview_dir) if preview_dir is not None else _DEFAULT_PREVIEW_DIR

    # ==================== 预览 ====================

    def preview(
        self,
        space_id: int,
        filename: str,
        content: bytes,
        page: int = 1,
        page_size: int = DEFAULT_PAGE_SIZE,
    ) -> ImportPreviewResponse:
        """解析文档、检测冲突并创建预览会话，不写业务表。

        Args:
            space_id: 目标空间主键
            filename: 原始文件名
            content: 文件字节内容
            page: 接口预览页码
            page_size: 每页条数

        Returns:
            预览响应，含首个接口分页与全部环境

        Raises:
            NotFoundError: 空间不存在
            ValidationError: 文件为空、超限、格式不支持或解析失败
        """
        self._get_space_or_raise(space_id)
        if not filename:
            raise ValidationError("文件名不能为空")
        if not content:
            raise ValidationError("文件内容不能为空")
        if len(content) > MAX_FILE_SIZE:
            raise ValidationError(f"文件大小超过上限 {MAX_FILE_SIZE // (1024 * 1024)}MB")

        doc = parse_document(filename, content)
        if len(doc.endpoints) > MAX_ENDPOINTS:
            raise ValidationError(f"接口数量 {len(doc.endpoints)} 超过上限 {MAX_ENDPOINTS}")

        self._cleanup_expired()
        self._apply_conflicts(space_id, doc)

        token = uuid.uuid4().hex
        self._preview_dir.mkdir(parents=True, exist_ok=True)
        payload_path = self._preview_dir / f"{token}.json"
        payload_path.write_text(doc.model_dump_json(), encoding="utf-8")

        now = _now()
        expires_at = _fmt(now + timedelta(minutes=PREVIEW_TTL_MINUTES))
        stats = ImportStats(
            endpoints=len(doc.endpoints),
            environments=len(doc.environments),
            warnings=len(doc.warnings),
            endpoint_conflicts=sum(1 for ep in doc.endpoints if ep.conflict == "exists"),
            environment_conflicts=sum(1 for env in doc.environments if env.conflict == "exists"),
        )
        summary = {
            "document": ImportDocumentInfo(
                format=doc.format,
                spec_version=doc.spec_version,
                title=doc.title,
                version=doc.version,
            ).model_dump(),
            "stats": stats.model_dump(),
        }
        record = ImportPreview(
            token=token,
            space_id=space_id,
            filename=Path(filename).name,
            status="pending",
            summary_json=json.dumps(summary, ensure_ascii=False),
            payload_path=str(payload_path),
            expires_at=expires_at,
            created_at=_fmt(now),
            updated_at=_fmt(now),
        )
        self._session.add(record)
        self._session.flush()

        logger.info(
            "创建导入预览",
            action="import_preview",
            import_id=token,
            space_id=space_id,
            endpoint_count=len(doc.endpoints),
            environment_count=len(doc.environments),
        )
        return ImportPreviewResponse(
            import_id=token,
            expires_at=expires_at,
            document=ImportDocumentInfo(
                format=doc.format,
                spec_version=doc.spec_version,
                title=doc.title,
                version=doc.version,
            ),
            stats=stats,
            environments=doc.environments,
            endpoints=self._build_endpoint_page(doc, page, page_size),
            conflict_endpoint_keys=[ep.key for ep in doc.endpoints if ep.conflict == "exists"],
            warnings=doc.warnings,
        )

    def list_endpoints(
        self,
        space_id: int,
        import_id: str,
        page: int = 1,
        page_size: int = DEFAULT_PAGE_SIZE,
        keyword: str | None = None,
        method: str | None = None,
        tag: str | None = None,
        conflict: str | None = None,
    ) -> ImportEndpointListResponse:
        """按条件分页查询预览中的接口摘要。

        Args:
            space_id: 空间主键
            import_id: 预览 token
            page: 页码
            page_size: 每页条数
            keyword: 名称/路径/摘要/operationId 模糊搜索
            method: HTTP 方法精确筛选
            tag: 标签精确筛选
            conflict: ``new`` / ``exists`` 冲突筛选

        Returns:
            过滤后的接口分页
        """
        record = self._get_pending_preview(space_id, import_id)
        doc = self._load_document(record)

        items = list(doc.endpoints)
        if keyword:
            kw = keyword.casefold()
            items = [
                ep
                for ep in items
                if kw in ep.name.casefold()
                or kw in ep.path.casefold()
                or kw in ep.summary.casefold()
                or kw in ep.description.casefold()
                or kw in ep.operation_id.casefold()
            ]
        if method:
            normalized = method.upper()
            items = [ep for ep in items if ep.method == normalized]
        if tag:
            items = [ep for ep in items if tag in ep.tags]
        if conflict in ("new", "exists"):
            items = [ep for ep in items if ep.conflict == conflict]

        page = max(page, 1)
        page_size = min(max(page_size, 1), MAX_PAGE_SIZE)
        total = len(items)
        start = (page - 1) * page_size
        page_items = items[start : start + page_size]

        return ImportEndpointListResponse(
            items=[self._to_item(ep) for ep in page_items],
            total=total,
            conflict_count=sum(1 for ep in doc.endpoints if ep.conflict == "exists"),
            page=page,
            page_size=page_size,
        )

    # ==================== 提交 ====================

    def commit(self, space_id: int, import_id: str, request: ImportCommitRequest) -> ImportCommitResponse:
        """按用户选择将预览中的环境与接口写入业务表。

        整个写库过程共享调用方会话事务；预览状态先原子抢占为 ``committing``，
        成功后置为 ``committed``，异常由会话回滚并恢复为 ``pending``。

        Args:
            space_id: 空间主键
            import_id: 预览 token
            request: 选择器与选项

        Returns:
            实际新增与跳过的条目统计

        Raises:
            NotFoundError: 预览不存在或不属于该空间
            ConflictError: 预览已提交、已取消或已过期
            ValidationError: 选择项或写入数据校验失败
        """
        record = self._get_pending_preview(space_id, import_id)
        doc = self._load_document(record)

        claimed = self._session.execute(
            update(ImportPreview)
            .where(
                ImportPreview.id == record.id,
                ImportPreview.status == "pending",
            )
            .values(status="committing", updated_at=_fmt(_now()))
            .execution_options(synchronize_session=False)
        )
        if getattr(claimed, "rowcount", 0) != 1:
            raise ConflictError("导入预览正在处理或已失效，请勿重复提交")

        try:
            skipped: list[ImportSkippedItem] = []
            env_result = self._commit_environments(space_id, doc, request, skipped)
            endpoint_result = self._commit_endpoints(space_id, doc, request, skipped)

            record.status = "committed"
            record.updated_at = _fmt(_now())
            self._session.flush()
        except Exception:
            # 回滚由会话负责；同步恢复内存中的状态，避免调用方复用同一会话时看到脏状态
            self._session.execute(
                update(ImportPreview)
                .where(ImportPreview.id == record.id)
                .values(status="pending")
                .execution_options(synchronize_session=False)
            )
            raise

        logger.info(
            "提交导入完成",
            action="import_commit",
            import_id=import_id,
            space_id=space_id,
            env_created=env_result.created,
            endpoint_created=endpoint_result.created,
            skipped=len(skipped),
        )
        return ImportCommitResponse(
            import_id=import_id,
            environments=env_result,
            endpoints=endpoint_result,
            skipped=skipped,
        )

    def cancel_preview(self, space_id: int, import_id: str) -> None:
        """取消未提交的预览会话（文件由过期清理回收）。

        Args:
            space_id: 空间主键
            import_id: 预览 token

        Raises:
            NotFoundError: 预览不存在
            ConflictError: 预览已提交或已取消
        """
        record = self._get_preview_or_raise(space_id, import_id)
        if record.status != "pending":
            raise ConflictError("导入预览已提交或已失效")
        record.status = "cancelled"
        record.updated_at = _fmt(_now())
        self._session.flush()

    # ==================== 内部：提交子步骤 ====================

    def _commit_environments(
        self,
        space_id: int,
        doc: ImportDocument,
        request: ImportCommitRequest,
        skipped: list[ImportSkippedItem],
    ) -> ImportCreatedCount:
        """写入选中的环境，并按选项处理默认环境。"""
        selected_keys = self._resolve_keys(doc.environments, request.environments)
        selected = [env for env in doc.environments if env.key in selected_keys]
        if not selected:
            return ImportCreatedCount()

        existing_names = self._existing_env_names(space_id, {env.name for env in selected})
        candidates = []
        for env in selected:
            if env.name in existing_names:
                skipped.append(ImportSkippedItem(key=env.key, reason="already_exists"))
            else:
                candidates.append(env)
        if not candidates:
            return ImportCreatedCount(skipped=len(selected))

        existing_count = (
            self._session.scalar(select(func.count()).select_from(Environment).where(Environment.space_id == space_id))
            or 0
        )
        default_key: str | None = None
        if request.options.use_selected_as_default or existing_count == 0:
            default_key = next((env.key for env in candidates if env.is_default), candidates[0].key)

        if default_key is not None:
            self._session.execute(
                update(Environment)
                .where(Environment.space_id == space_id, Environment.is_default == 1)
                .values(is_default=0)
                .execution_options(synchronize_session=False)
            )

        payload = [
            EnvironmentCreate(
                space_id=space_id,
                name=env.name,
                base_url=env.base_url,
                description=env.description,
                variables=json.dumps(env.variables, ensure_ascii=False),
                is_default=1 if env.key == default_key else 0,
                status=DataStatus.ENABLE.value,
            )
            for env in candidates
        ]
        created = EnvironmentService(self._session).create_env(payload)
        created_ids = [env.id for env in created]
        created_names = {env.name for env in created}
        for env in candidates:
            if env.name not in created_names:
                skipped.append(ImportSkippedItem(key=env.key, reason="already_exists"))
        return ImportCreatedCount(
            created=len(created_ids),
            skipped=len(selected) - len(created_ids),
            created_ids=created_ids,
        )

    def _commit_endpoints(
        self,
        space_id: int,
        doc: ImportDocument,
        request: ImportCommitRequest,
        skipped: list[ImportSkippedItem],
    ) -> ImportCreatedCount:
        """写入选中的接口；已存在的条目跳过并在结果中说明。"""
        selected_keys = self._resolve_keys(doc.endpoints, request.endpoints)
        selected = [ep for ep in doc.endpoints if ep.key in selected_keys]
        if not selected:
            return ImportCreatedCount()

        existing = self._existing_endpoint_keys(space_id, selected)
        candidates = []
        for ep in selected:
            if (ep.method, ep.path) in existing:
                skipped.append(ImportSkippedItem(key=ep.key, reason="already_exists"))
            else:
                candidates.append(ep)
        if not candidates:
            return ImportCreatedCount(skipped=len(selected))

        payload = [
            EndpointCreate(
                space_id=space_id,
                operation_id=ep.operation_id,
                name=ep.name,
                path=ep.path,
                method=ep.method,
                tags=ep.tags,
                summary=ep.summary,
                description=ep.description,
                params=json.dumps(ep.params, ensure_ascii=False),
                headers=json.dumps(ep.headers, ensure_ascii=False),
                body=json.dumps(ep.body, ensure_ascii=False),
                responses=json.dumps(ep.responses, ensure_ascii=False),
                security=json.dumps(ep.security, ensure_ascii=False),
                content_type=ep.content_type,
                deprecated=1 if ep.deprecated else 0,
                status=DataStatus.ENABLE.value,
            )
            for ep in candidates
        ]
        created = EndpointService(self._session).create_endpoint(payload)
        created_ids = [endpoint.id for endpoint in created]
        created_keys = {(endpoint.method, endpoint.path) for endpoint in created}
        for ep in candidates:
            if (ep.method, ep.path) not in created_keys:
                skipped.append(ImportSkippedItem(key=ep.key, reason="already_exists"))
        return ImportCreatedCount(
            created=len(created_ids),
            skipped=len(selected) - len(created_ids),
            created_ids=created_ids,
        )

    @staticmethod
    def _resolve_keys(items: list[Any], selection: ImportSelection) -> set[str]:
        """按选择器语义解析最终选中的 key 集合。

        ``all`` 以全量为基础扣减 ``exclude_keys``，使前端跨分页全选时无需回传
        全部 key；``include`` 只取明确指定的 key。

        Args:
            items: 带 ``key`` 属性的条目列表
            selection: 选择器

        Returns:
            选中的 key 集合
        """
        if selection.mode == "none":
            return set()
        exclude = set(selection.exclude_keys)
        if selection.mode == "all":
            return {item.key for item in items if item.key not in exclude}
        return {key for key in selection.keys if key not in exclude}

    # ==================== 内部：预览读取与冲突 ====================

    def _get_space_or_raise(self, space_id: int) -> Space:
        space = self._session.get(Space, space_id)
        if space is None:
            raise NotFoundError("空间不存在")
        return space

    def _get_preview_or_raise(self, space_id: int, import_id: str) -> ImportPreview:
        stmt = select(ImportPreview).where(
            ImportPreview.token == import_id,
            ImportPreview.space_id == space_id,
        )
        record = self._session.scalar(stmt)
        if record is None:
            raise NotFoundError("导入预览不存在")
        return record

    def _get_pending_preview(self, space_id: int, import_id: str) -> ImportPreview:
        record = self._get_preview_or_raise(space_id, import_id)
        if record.status != "pending":
            raise ConflictError("导入预览已提交或已失效，请重新上传")
        if record.expires_at < _fmt(_now()):
            raise ConflictError("导入预览已过期，请重新上传")
        return record

    def _load_document(self, record: ImportPreview) -> ImportDocument:
        path = Path(record.payload_path)
        if not path.is_file():
            raise ConflictError("导入预览数据已失效，请重新上传")
        try:
            return ImportDocument.model_validate_json(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            raise ConflictError("导入预览数据损坏，请重新上传") from e

    def _cleanup_expired(self) -> None:
        """惰性清理过期会话及其 IR 文件。"""
        now = _fmt(_now())
        rows = list(self._session.scalars(select(ImportPreview).where(ImportPreview.expires_at < now)).all())
        for row in rows:
            self._unlink_payload(row.payload_path)
            self._session.delete(row)
        if rows:
            self._session.flush()

    @staticmethod
    def _unlink_payload(path: str) -> None:
        try:
            Path(path).unlink(missing_ok=True)
        except OSError:
            logger.warning("清理导入预览文件失败", action="import_cleanup", path=path)

    def _apply_conflicts(self, space_id: int, doc: ImportDocument) -> None:
        """标注每个条目在空间内是否已存在（批量 SQL，不逐条查询）。"""
        existing_endpoint_keys = self._existing_endpoint_keys(space_id, doc.endpoints)
        for ep in doc.endpoints:
            ep.conflict = "exists" if (ep.method, ep.path) in existing_endpoint_keys else "new"

        existing_env_names = self._existing_env_names(space_id, {env.name for env in doc.environments})
        for env in doc.environments:
            env.conflict = "exists" if env.name in existing_env_names else "new"

    def _existing_endpoint_keys(self, space_id: int, endpoints: list[ImportEndpoint]) -> set[tuple[str, str]]:
        if not endpoints:
            return set()
        paths = {ep.path for ep in endpoints}
        methods = {ep.method for ep in endpoints}
        existing = EndpointRepository(self._session).bulk_query({space_id}, paths, methods)
        wanted = {(ep.method, ep.path) for ep in endpoints}
        return {(ep.method, ep.path) for ep in existing if (ep.method, ep.path) in wanted}

    def _existing_env_names(self, space_id: int, names: set[str]) -> set[str]:
        if not names:
            return set()
        existing = EnvironmentRepository(self._session).bulk_query({space_id}, names)
        return {env.name for env in existing if env.name in names}

    def _build_endpoint_page(self, doc: ImportDocument, page: int, page_size: int) -> ImportEndpointPage:
        page = max(page, 1)
        page_size = min(max(page_size, 1), MAX_PAGE_SIZE)
        start = (page - 1) * page_size
        items = doc.endpoints[start : start + page_size]
        return ImportEndpointPage(
            items=[self._to_item(ep) for ep in items],
            total=len(doc.endpoints),
            conflict_count=sum(1 for ep in doc.endpoints if ep.conflict == "exists"),
            page=page,
            page_size=page_size,
        )

    @staticmethod
    def _to_item(ep: ImportEndpoint) -> ImportEndpointItem:
        return ImportEndpointItem(
            key=ep.key,
            operation_id=ep.operation_id,
            name=ep.name,
            method=ep.method,
            path=ep.path,
            tags=ep.tags,
            summary=ep.summary,
            description=ep.description,
            deprecated=ep.deprecated,
            conflict=ep.conflict,
        )
