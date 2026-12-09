"""v6 迁移：``agent_tool_call`` 报告字段与索引。"""

from sqlalchemy import create_engine, text

from src.data.migration.v6_report_fields import migrate_v6


def _columns(engine) -> dict[str, tuple]:
    """读取 agent_tool_call 表结构。"""
    with engine.connect() as conn:
        return {row[1]: row for row in conn.execute(text("PRAGMA table_info(agent_tool_call)"))}


def test_adds_report_columns_and_indexes(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with engine.begin() as conn:
        # 旧库最小复刻：迁移只做 ALTER，不依赖其他列
        conn.execute(text("CREATE TABLE agent_tool_call (id INTEGER PRIMARY KEY, run_id INTEGER, created_at TEXT)"))

    migrate_v6(engine)
    migrate_v6(engine)  # 幂等

    columns = _columns(engine)
    for name in (
        "endpoint_id",
        "endpoint_name",
        "endpoint_path",
        "endpoint_method",
        "endpoint_operation_id",
        "endpoint_tags",
        "endpoint_version",
        "endpoint_deprecated",
        "request_label",
        "response_time_ms",
        "response_content_type",
        "blocked",
        "assertion_total",
        "assertion_passed",
        "assertions_json",
    ):
        assert name in columns, name

    # 接口快照默认值必须可直接被前端消费
    assert columns["endpoint_tags"][4] == "'[]'"
    assert columns["assertions_json"][4] == "'[]'"
    assert columns["blocked"][4] == "0"

    with engine.connect() as conn:
        indexes = {row[0] for row in conn.execute(text("SELECT name FROM sqlite_master WHERE type='index'"))}
    assert "idx_atc_endpoint" in indexes
    assert "idx_atc_endpoint_run" in indexes

    engine.dispose()
