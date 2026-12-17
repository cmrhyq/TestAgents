"""会话标题：清洗、Prompt、CAS 落库与失败降级。"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest
from langchain_core.messages import AIMessage

from src.core.config import AppConfig, TitleConfig
from src.data.constant.conversation import TITLE_FALLBACK_MAX_CHARS
from src.data.enum.conversation import TitleSource
from src.data.models.conversation import Conversation
from src.data.services.conversation_service import ConversationService
from src.data.services.conversation_title_service import ConversationTitleService
from src.data.services.title_generator import LLMTitleStrategy, TitleContext
from src.utils.text import fallback_title, sanitize_title


class _FakeLLM:
    """记录入参的假 LLM 服务，只实现标题策略用到的 ``ainvoke``。"""

    def __init__(self, content: str) -> None:
        self.content = content
        self.messages = None
        self.kwargs = None

    async def ainvoke(self, messages, **kwargs):
        self.messages = messages
        self.kwargs = kwargs
        return AIMessage(content=self.content)


def _context(**overrides) -> TitleContext:
    """构造标题上下文。"""
    payload = {
        "conversation_id": 101,
        "instruction": "帮我测一下用户登录接口",
        "space_name": "测试空间",
        "mode": "agent",
    }
    payload.update(overrides)
    return TitleContext(**payload)


def _insert_conversation(
    session_scope,
    *,
    conversation_id: int = 101,
    title: str = "兜底标题",
    source: str = TitleSource.AUTO.value,
) -> None:
    """写入一条会话，供 CAS 用例使用。"""
    with session_scope() as session:
        session.add(Conversation(id=conversation_id, title=title, title_source=source))
        session.commit()


def _service(session_scope, strategy, *, config: TitleConfig | None = None) -> ConversationTitleService:
    """构造注入了假策略与临时库的标题服务。"""
    return ConversationTitleService(
        llm=MagicMock(),
        config=AppConfig(title=config or TitleConfig()),
        strategy=strategy,
        session_scope=session_scope,
    )


class TestSanitize:
    """模型输出清洗。"""

    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("标题：用户登录接口测试。", "用户登录接口测试"),
            ("“用户登录”", "用户登录"),
            ("  a\nb  ", "a"),
            ("Title: Login Test", "Login Test"),
            ("", None),
            (None, None),
        ],
    )
    def test_sanitize_cases(self, raw, expected):
        assert sanitize_title(raw, 24) == expected

    def test_truncates_long_title(self):
        assert sanitize_title("长" * 25, 10) == "长" * 10 + "…"

    def test_rejects_rambling_output(self):
        assert sanitize_title("长" * 100, 10) is None


class TestFallback:
    """输入截断兜底。"""

    def test_truncates_long_input(self):
        title = fallback_title("长" * (TITLE_FALLBACK_MAX_CHARS + 50))

        assert len(title) == TITLE_FALLBACK_MAX_CHARS + 1
        assert title.endswith("…")

    def test_empty_input_uses_placeholder(self):
        assert fallback_title("   ") == "新对话"


class TestLLMStrategy:
    """Prompt 组装与归因透传。"""

    async def test_passes_attribution_and_cleans_output(self):
        llm = _FakeLLM("用户登录接口测试")
        strategy = LLMTitleStrategy(llm, TitleConfig(model="deepseek-v4-flash", max_chars=24))

        title = await strategy.generate(_context(space_id=1, run_id=9))

        assert title == "用户登录接口测试"
        assert llm.kwargs["model"] == "deepseek-v4-flash"
        attribution = llm.kwargs["attribution"]
        assert attribution.request_type == "title"
        assert attribution.conversation_id == 101
        assert attribution.space_id == 1
        assert attribution.run_id == 9
        assert "标题" in llm.messages[0].content
        assert "帮我测一下用户登录接口" in llm.messages[1].content


class TestConversationTitleService:
    """生成编排：落库、CAS 与失败降级。"""

    async def test_persists_llm_title(self, session_scope):
        _insert_conversation(session_scope)
        strategy = MagicMock()
        strategy.generate = AsyncMock(return_value="用户登录测试")

        title = await _service(session_scope, strategy).generate(_context())

        assert title == "用户登录测试"
        with session_scope() as session:
            conversation = session.get(Conversation, 101)
            assert conversation.title == "用户登录测试"
            assert conversation.title_source == TitleSource.LLM.value
            assert conversation.title_generated_at

    async def test_does_not_override_manual_title(self, session_scope):
        _insert_conversation(session_scope, title="手动标题", source=TitleSource.MANUAL.value)
        strategy = MagicMock()
        strategy.generate = AsyncMock(return_value="模型标题")

        assert await _service(session_scope, strategy).generate(_context()) is None

        with session_scope() as session:
            conversation = session.get(Conversation, 101)
            assert conversation.title == "手动标题"
            assert conversation.title_source == TitleSource.MANUAL.value

    async def test_disabled_skips_strategy(self, session_scope):
        _insert_conversation(session_scope)
        strategy = MagicMock()
        strategy.generate = AsyncMock(return_value="模型标题")

        assert await _service(session_scope, strategy, config=TitleConfig(enabled=False)).generate(_context()) is None
        strategy.generate.assert_not_called()

    async def test_timeout_keeps_fallback(self, session_scope):
        _insert_conversation(session_scope)

        async def slow(_context):
            await asyncio.sleep(0.05)
            return "迟到标题"

        strategy = MagicMock()
        strategy.generate = slow

        assert await _service(session_scope, strategy, config=TitleConfig(timeout_s=0.01)).generate(_context()) is None
        with session_scope() as session:
            assert session.get(Conversation, 101).title == "兜底标题"

    async def test_strategy_error_keeps_fallback(self, session_scope):
        _insert_conversation(session_scope)
        strategy = MagicMock()
        strategy.generate = AsyncMock(side_effect=RuntimeError("boom"))

        assert await _service(session_scope, strategy).generate(_context()) is None
        with session_scope() as session:
            assert session.get(Conversation, 101).title == "兜底标题"


class TestRenameProtection:
    """用户改名后的语义。"""

    def test_rename_marks_manual(self, session_scope):
        _insert_conversation(session_scope)

        with session_scope() as session:
            ConversationService(session).update_conversation(101, {"title": "手动改名"})
            session.commit()

        with session_scope() as session:
            conversation = session.get(Conversation, 101)
            assert conversation.title == "手动改名"
            assert conversation.title_source == TitleSource.MANUAL.value

    def test_empty_manual_title_is_not_filled(self, session_scope):
        _insert_conversation(session_scope, title="", source=TitleSource.MANUAL.value)

        with session_scope() as session:
            ConversationService(session).append_message(101, role="user", content="你好")
            session.commit()

        with session_scope() as session:
            assert session.get(Conversation, 101).title == ""
