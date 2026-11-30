"""会话标题的生成编排与持久化。

职责：超时、失败降级、并发保护（CAS）与日志；标题生成本身由
``title_generator.TitleStrategy`` 提供。任何失败都保留首条消息的兜底标题。
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager

from sqlalchemy import update
from sqlalchemy.orm import Session

from src.core.config import AppConfig, TitleConfig, get_config
from src.core.llm.llm_service import LLMService, get_llm_service
from src.core.logging import get_logger
from src.data.enum.conversation import TitleSource
from src.data.models.base import local_now
from src.data.models.conversation import Conversation
from src.data.services.title_generator import LLMTitleStrategy, TitleContext, TitleStrategy

logger = get_logger(__name__)

#: 会话上下文工厂；与 LLMService 一致，注入后可在单测中使用临时库
SessionScope = Callable[[], AbstractContextManager[Session]]


def _default_session_scope() -> SessionScope:
    """返回默认会话工厂，惰性取自全局数据库管理器。"""

    @contextmanager
    def _scope() -> Iterator[Session]:
        from src.core.database.database_manager import init_database_from_config

        with init_database_from_config().get_session() as session:
            yield session

    return _scope


class ConversationTitleService:
    """生成并持久化会话标题。

    只允许覆盖 ``title_source='auto'`` 的标题；用户在生成期间手动改名会写入
    ``manual``，CAS 更新随之失败，标题保持用户输入。

    Args:
        llm: LLM 服务；None 时取全局单例
        config: 应用配置；None 时取全局配置
        strategy: 标题策略；None 时按 ``title.strategy`` 构建
        session_scope: 持久化用会话工厂；None 时用全局数据库单例
    """

    def __init__(
        self,
        *,
        llm: LLMService | None = None,
        config: AppConfig | None = None,
        strategy: TitleStrategy | None = None,
        session_scope: SessionScope | None = None,
    ) -> None:
        self._config = (config or get_config()).title
        self._llm = llm or get_llm_service()
        self._config = self._validate_model(self._config)
        self._strategy = strategy or self._build_strategy()
        self._session_scope = session_scope or _default_session_scope()

    @property
    def enabled(self) -> bool:
        """标题生成是否启用。"""
        return self._config.enabled

    def _validate_model(self, config: TitleConfig) -> TitleConfig:
        """校验标题模型是否在 ``model_list`` 中，未知时回退默认模型。"""
        if not config.model:
            return config
        try:
            if config.model in self._llm.get_model_names():
                return config
        except Exception:
            return config
        logger.warning("标题模型不在 model_list 中，回退默认模型", model=config.model)
        return config.model_copy(update={"model": ""})

    async def generate(self, context: TitleContext) -> str | None:
        """生成标题并写回会话。

        超时、模型异常与落库失败都只记日志并返回 None，调用方无需处理异常。

        Args:
            context: 生成标题所需的上下文

        Returns:
            已落库的标题；未启用、生成失败或标题已被用户改写时返回 None
        """
        if not self._config.enabled:
            return None

        logger.info(
            "开始生成会话标题",
            conversation_id=context.conversation_id,
            model=self._config.model or "default",
        )
        try:
            title = await asyncio.wait_for(self._strategy.generate(context), timeout=self._config.timeout_s)
        except asyncio.TimeoutError:
            logger.warning(
                "会话标题生成超时",
                conversation_id=context.conversation_id,
                timeout_s=self._config.timeout_s,
            )
            return None
        except Exception as exc:
            logger.warning("会话标题生成失败", conversation_id=context.conversation_id, error=str(exc))
            return None

        if not title:
            return None
        if not self._persist(context.conversation_id, title):
            return None
        logger.info("会话标题已生成", conversation_id=context.conversation_id, title=title)
        return title

    def _build_strategy(self) -> TitleStrategy:
        """按配置构建标题策略，未知策略回退到 LLM。"""
        if self._config.strategy != LLMTitleStrategy.name:
            logger.warning("未知的标题策略，回退 llm", strategy=self._config.strategy)
        return LLMTitleStrategy(self._llm, self._config)

    def _persist(self, conversation_id: int, title: str) -> bool:
        """CAS 写回标题；只在当前标题仍是 ``auto`` 时生效。

        Args:
            conversation_id: 会话主键
            title: 已清洗的标题

        Returns:
            是否写入成功
        """
        now = local_now()
        try:
            with self._session_scope() as session:
                row = session.execute(
                    update(Conversation)
                    .where(
                        Conversation.id == conversation_id,
                        Conversation.title_source == TitleSource.AUTO.value,
                    )
                    .values(
                        title=title,
                        title_source=TitleSource.LLM.value,
                        title_generated_at=now,
                        updated_at=now,
                    )
                    .returning(Conversation.id)
                ).first()
                session.commit()
        except Exception as exc:
            logger.warning("会话标题落库失败", conversation_id=conversation_id, error=str(exc))
            return False

        if row is None:
            logger.info("会话标题已被用户改写，跳过回填", conversation_id=conversation_id)
            return False
        return True


_title_service: ConversationTitleService | None = None


def get_conversation_title_service(config: AppConfig | None = None) -> ConversationTitleService:
    """返回全局标题服务，首次调用时创建。

    Args:
        config: 应用配置；仅首次创建时生效

    Returns:
        全局唯一的 ``ConversationTitleService``
    """
    global _title_service
    if _title_service is None:
        _title_service = ConversationTitleService(config=config)
    return _title_service


def reset_conversation_title_service() -> None:
    """清除全局标题服务，供测试与热重载使用。"""
    global _title_service
    _title_service = None
