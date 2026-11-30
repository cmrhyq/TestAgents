"""LLM 调用的归因维度。"""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class LLMAttribution:
    """一次 LLM 调用写入 ``llm_log`` 的归因字段。

    ``request_type`` 区分调用来源（``ainvoke`` / ``title`` / …），其余字段把成本挂到
    空间、会话与执行记录上；不需要归因的调用允许缺省。
    """

    request_type: str = "ainvoke"
    space_id: int | str | None = None
    conversation_id: int | None = None
    run_id: int | None = None
