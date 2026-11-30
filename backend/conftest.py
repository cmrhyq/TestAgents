"""Pytest 全局配置：项目路径、临时库与测试环境标记。

`_env_setup` 为 autouse，逐用例设置 `LLMTESTAGENT_ENV=test` 并重定向报告目录，
避免测试读写真实配置。
"""

from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from src.data.models.base import Base


@pytest.fixture(scope="session")
def project_root() -> Path:
    """项目根目录路径。"""
    return Path(__file__).parent


@pytest.fixture(scope="session")
def input_dir(project_root) -> Path:
    """测试输入文件目录。"""
    return project_root / "input"


@pytest.fixture(scope="session")
def sample_openapi_file(input_dir) -> Path:
    """示例 OpenAPI JSON 文件路径。"""
    return input_dir / "test.json"


@pytest.fixture()
def session_scope(tmp_path):
    """临时 SQLite 库，避免写库类测试污染 ``db/TestAgents.db``。"""
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False)

    @contextmanager
    def _scope() -> Generator[Session, None, None]:
        session = factory()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    yield _scope
    engine.dispose()


@pytest.fixture(autouse=True)
def _env_setup(monkeypatch):
    """将环境标记为 test，并把报告输出目录指向临时目录。"""
    monkeypatch.setenv("LLMTESTAGENT_ENV", "test")
