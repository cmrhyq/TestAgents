"""文本归一化工具，供标题生成与兜底截断复用。"""

from src.data.constant.conversation import (
    TITLE_EMPTY_FALLBACK,
    TITLE_FALLBACK_MAX_CHARS,
    TITLE_PROMPT_PREFIXES,
    TITLE_STRIP_CHARS,
    TITLE_TRAILING_PUNCT,
)


def fallback_title(content: str) -> str:
    """由首条 user 消息生成兜底标题。

    Args:
        content: 消息正文

    Returns:
        合并空白后截断的标题；内容为空时返回占位文案
    """
    normalized = " ".join(content.split()).strip()
    if len(normalized) > TITLE_FALLBACK_MAX_CHARS:
        return normalized[:TITLE_FALLBACK_MAX_CHARS] + "…"
    return normalized or TITLE_EMPTY_FALLBACK


def sanitize_title(raw: str | None, max_chars: int) -> str | None:
    """清洗模型输出的标题。

    依次处理首行、常见前缀、空白、首尾引号/书名号与末尾标点；超长时截断。
    明显跑偏（超过 ``max_chars`` 的三倍）或清洗后为空时返回 ``None``，由调用方回退。

    Args:
        raw: 模型原始输出
        max_chars: 标题长度上限

    Returns:
        清洗后的标题；不可用时返回 None
    """
    if not raw:
        return None

    text = raw.strip().splitlines()[0].strip()
    lowered = text.lower()
    for prefix in TITLE_PROMPT_PREFIXES:
        if lowered.startswith(prefix.lower()):
            text = text[len(prefix) :].strip()
            break

    text = " ".join(text.split()).strip(TITLE_STRIP_CHARS).strip()
    text = text.rstrip(TITLE_TRAILING_PUNCT).strip()
    if not text or len(text) > max_chars * 3:
        return None

    if len(text) > max_chars:
        text = text[:max_chars].rstrip() + "…"
    return text or None
