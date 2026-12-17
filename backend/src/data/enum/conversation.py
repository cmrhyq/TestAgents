from src.data.enum.base import StrEnum


class TitleSource(StrEnum):
    """会话标题来源。

    ``AUTO`` 是首条 user 消息的截断兜底，可被 LLM 生成结果覆盖；
    ``MANUAL`` 表示用户手改，任何自动流程都不得覆盖。
    """

    AUTO = "auto"
    LLM = "llm"
    MANUAL = "manual"
