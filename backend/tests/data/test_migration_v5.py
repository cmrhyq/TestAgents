"""v5 迁移：``conversation`` 标题来源字段。"""

from sqlalchemy import create_engine, text

from src.data.migration.v5_title_source import migrate_v5


def _columns(engine) -> dict[str, tuple]:
    """读取 conversation 表结构。"""
    with engine.connect() as conn:
        return {row[1]: row for row in conn.execute(text("PRAGMA table_info(conversation)"))}


def test_adds_columns_and_keeps_existing_rows(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE conversation (id INTEGER PRIMARY KEY, title TEXT NOT NULL DEFAULT '')"))
        conn.execute(text("INSERT INTO conversation (id, title) VALUES (1, '旧标题')"))

    migrate_v5(engine)
    migrate_v5(engine)  # 幂等

    columns = _columns(engine)
    assert columns["title_source"][2] == "TEXT"
    assert columns["title_source"][3] == 1  # NOT NULL
    assert columns["title_source"][4] == "'auto'"
    assert columns["title_generated_at"][3] == 0  # 可空

    with engine.connect() as conn:
        row = conn.execute(text("SELECT title, title_source FROM conversation WHERE id = 1")).one()
    assert row == ("旧标题", "auto")
    engine.dispose()
