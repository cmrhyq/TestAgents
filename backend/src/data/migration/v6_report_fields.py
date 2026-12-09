"""v6 迁移：``agent_tool_call`` 增加接口快照、HTTP 结果与断言字段。

背景：测试报告需要展示「接口名称」等接口身份信息。接口归属必须在
``send_request`` 执行时通过显式 ``endpoint_id`` 确定并快照落库，报告页不再按
URL 反查或路径匹配——接口改名/删除后历史报告仍应保持执行当时的归属。

注意事项：

1. **新库无需迁移**：ORM 与 ``init_sqlite.sql`` 已包含新列，``PRAGMA`` 判重后跳过。
2. **老库只能 ALTER**：``create_all`` 不会修改已存在的表。
3. **幂等**：重复执行不会重复加列。
4. **不回填**：不做任何路径匹配回填；旧行接口字段保持空值，由前端显示「未关联接口」。
"""

from __future__ import annotations

from sqlalchemy import Engine, text

from src.core.logging import get_logger

logger = get_logger(__name__)

#: 新增列定义：列名 -> ALTER TABLE 片段。顺序与模型字段保持一致。
_COLUMNS: dict[str, str] = {
    "response_time_ms": "response_time_ms INTEGER DEFAULT NULL",
    "response_content_type": "response_content_type TEXT NOT NULL DEFAULT ''",
    "blocked": "blocked INTEGER NOT NULL DEFAULT 0",
    "endpoint_id": "endpoint_id INTEGER DEFAULT NULL",
    "endpoint_name": "endpoint_name TEXT NOT NULL DEFAULT ''",
    "endpoint_path": "endpoint_path TEXT NOT NULL DEFAULT ''",
    "endpoint_method": "endpoint_method TEXT NOT NULL DEFAULT ''",
    "endpoint_operation_id": "endpoint_operation_id TEXT NOT NULL DEFAULT ''",
    "endpoint_tags": "endpoint_tags TEXT NOT NULL DEFAULT '[]'",
    "endpoint_version": "endpoint_version INTEGER NOT NULL DEFAULT 0",
    "endpoint_deprecated": "endpoint_deprecated INTEGER NOT NULL DEFAULT 0",
    "request_label": "request_label TEXT NOT NULL DEFAULT ''",
    "assertion_total": "assertion_total INTEGER NOT NULL DEFAULT 0",
    "assertion_passed": "assertion_passed INTEGER NOT NULL DEFAULT 0",
    "assertions_json": "assertions_json TEXT NOT NULL DEFAULT '[]'",
}


def migrate_v6(engine: Engine) -> None:
    """为 ``agent_tool_call`` 补齐报告字段与索引（幂等）。

    Args:
        engine: 数据库引擎
    """
    with engine.begin() as conn:
        columns = {row[1] for row in conn.execute(text("PRAGMA table_info(agent_tool_call)"))}
        added: list[str] = []

        for name, ddl in _COLUMNS.items():
            if name not in columns:
                conn.execute(text(f"ALTER TABLE agent_tool_call ADD COLUMN {ddl}"))
                added.append(name)

        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_atc_endpoint ON agent_tool_call(endpoint_id, created_at)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS idx_atc_endpoint_run ON agent_tool_call(endpoint_id, run_id)"))

    logger.info("v6 迁移：agent_tool_call 报告字段", action="migrate_v6", added=added)
