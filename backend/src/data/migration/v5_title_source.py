"""v5 迁移：``conversation`` 增加标题来源与生成时间。

背景：标题由「首条消息截断」升级为「LLM 生成 + 兜底」，需要区分标题是否可被自动
覆盖。``title_source`` 取 ``auto`` / ``llm`` / ``manual``：``manual`` 由用户重命名写入，
任何自动流程都不得覆盖。

注意事项：

1. **新库无需迁移**：ORM 与 ``init_sqlite.sql`` 已包含新列，``PRAGMA`` 判重后跳过。
2. **老库只能 ALTER**：``create_all`` 不会修改已存在的表。
3. **幂等**：重复执行不会重复加列。
"""

from __future__ import annotations

from sqlalchemy import Engine, text

from src.core.logging import get_logger

logger = get_logger(__name__)


def migrate_v5(engine: Engine) -> None:
    """为 ``conversation`` 补 ``title_source`` / ``title_generated_at``（幂等）。

    存量行的 ``title_source`` 取默认值 ``auto``，与升级前的“输入截断”语义一致，
    后续可被 LLM 标题覆盖。

    Args:
        engine: 数据库引擎
    """
    with engine.begin() as conn:
        columns = {row[1] for row in conn.execute(text("PRAGMA table_info(conversation)"))}
        added: list[str] = []

        if "title_source" not in columns:
            conn.execute(text("ALTER TABLE conversation ADD COLUMN title_source TEXT NOT NULL DEFAULT 'auto'"))
            added.append("title_source")
        if "title_generated_at" not in columns:
            conn.execute(text("ALTER TABLE conversation ADD COLUMN title_generated_at TEXT"))
            added.append("title_generated_at")

    logger.info("v5 迁移：conversation 标题来源字段", action="migrate_v5", added=added)
