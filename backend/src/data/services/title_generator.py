"""会话标题生成策略。

``LLMTitleStrategy`` 只负责从上下文生成干净标题，不碰数据库；
超时、失败降级与持久化由 ``ConversationTitleService`` 负责。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from langchain_core.messages import BaseMessage, HumanMessage, SystemMessage

from src.agent.prompt.agent import AGENT_TITLE_PROMPT, AGENT_TITLE_USER_PROMPT
from src.core.config import TitleConfig
from src.core.llm.attribution import LLMAttribution
from src.core.llm.llm_service import LLMService
from src.data.constant.conversation import (
    TITLE_MAX_TOKENS,
    TITLE_PROMPT_INSTRUCTION_MAX_CHARS,
    TITLE_TEMPERATURE,
)
from src.utils.text import sanitize_title


@dataclass(frozen=True, slots=True)
class TitleContext:
    """生成标题所需的上下文。

    只携带首条指令与少量归属信息，不包含工具结果或历史消息，控制 token 成本。
    """

    conversation_id: int
    instruction: str
    space_name: str = ""
    mode: str = "agent"
    space_id: int | str | None = None
    run_id: int | None = None


class TitleStrategy(Protocol):
    """标题生成策略协议。

    新增策略（如基于空间名、基于技能）只需实现本协议，编排层无需改动。
    """

    name: str

    async def generate(self, context: TitleContext) -> str | None:
        """根据上下文生成标题。

        Args:
            context: 生成标题所需的上下文

        Returns:
            标题文本；无法生成时返回 None
        """
        ...


class LLMTitleStrategy:
    """调用 LLM 生成标题，并清洗为单行短标题。"""

    name = "llm"

    def __init__(self, llm: LLMService, config: TitleConfig) -> None:
        """绑定 LLM 服务与标题配置。

        Args:
            llm: 统一 LLM 服务
            config: 标题配置，读取模型、长度与超时
        """
        self._llm = llm
        self._config = config

    async def generate(self, context: TitleContext) -> str | None:
        """调用 LLM 生成标题。

        异常不在此吞掉：由编排层统一记录并回退，避免两处各记一份日志。

        Args:
            context: 生成标题所需的上下文

        Returns:
            清洗后的标题；模型输出不可用时返回 None
        """
        response = await self._llm.ainvoke(
            _build_messages(context, self._config.max_chars),
            model=self._config.model or None,
            attribution=LLMAttribution(
                request_type="title",
                space_id=context.space_id,
                conversation_id=context.conversation_id,
                run_id=context.run_id,
            ),
            temperature=TITLE_TEMPERATURE,
            max_tokens=TITLE_MAX_TOKENS,
        )
        return sanitize_title(_message_text(response), self._config.max_chars)


def _build_messages(context: TitleContext, max_chars: int) -> list[BaseMessage]:
    """组装标题生成的 system / user 消息。"""
    instruction = " ".join(context.instruction.split())[:TITLE_PROMPT_INSTRUCTION_MAX_CHARS]
    return [
        SystemMessage(content=AGENT_TITLE_PROMPT.format(max_chars=max_chars)),
        HumanMessage(
            content=AGENT_TITLE_USER_PROMPT.format(
                space_name=context.space_name or "未指定",
                mode=context.mode,
                instruction=instruction,
            )
        ),
    ]


def _message_text(message: BaseMessage) -> str:
    """把模型响应的 content 归一化为纯文本。

    推理模型可能把 content 返回为 block 列表，这里只取可读文本，忽略 thinking。
    """
    content = message.content
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict) and isinstance(part.get("text"), str):
                parts.append(part["text"])
        return "".join(parts)
    return str(content or "")
