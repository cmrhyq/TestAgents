"""执行记录标题的派生规则。

标题在 ``AgentRunRecorder.finish()`` 收尾时一次算出并写回 ``agent_run.title``。
格式固定、不调用模型——每轮执行额外调一次 LLM 只为起个名字，token 成本与失败面
都不划算，而「空间 + 测了什么 + 何时」用结构化事实就能表达：

    {空间名} · {接口摘要} · {MM-DD HH:mm}

约定：

1. 各段独立拼接，空段整段省略，不留「未关联空间」这类占位——占位读起来像真数据。
2. 段间分隔符统一 `` · ``；段内用 ``、`` / ``等``，避免与分隔符混淆。
3. 接口摘要取**首个发起请求的接口**，顺序来源是执行顺序，可解释；不用字典序或哈希序。
4. **结论（通过 / 失败）不进标题**：报告口径按 HTTP 2xx，工具层 ``ok`` 是另一套语义，
   写进标题容易与报告页的结论打架，判定仍旧只由报告接口负责。
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime

#: 段间分隔符
SEPARATOR = " · "


def derive_run_title(
    *,
    space_name: str = "",
    endpoint_names: Sequence[str] | None = None,
    http_count: int = 0,
    started_at: str | None = None,
) -> str:
    """按固定格式派生一次执行的标题。

    Args:
        space_name: 空间名；空串表示未关联空间，该段省略
        endpoint_names: 本次执行涉及的接口标签，按首次出现的顺序（调用方去重）
        http_count: HTTP 请求次数，仅在没有任何接口标签时用于兜底描述
        started_at: 执行开始时间，``local_now()`` 的 ISO 文本

    Returns:
        形如 ``计费平台 · 查询用户余额 等 5 个接口 · 12-13 14:05`` 的标题。
        长度上限由写库方 ``agent_run_recorder`` 统一截断，本函数不做二次裁剪。
    """
    parts = (
        space_name.strip(),
        _subject(endpoint_names or (), http_count),
        _stamp(started_at),
    )
    return SEPARATOR.join(part for part in parts if part)


def _subject(endpoint_names: Sequence[str], http_count: int) -> str:
    """接口摘要段：首个接口名 + 总数后缀；没有接口时退到请求计数。"""
    names = [name.strip() for name in endpoint_names if name and name.strip()]
    if names:
        return names[0] if len(names) == 1 else f"{names[0]} 等 {len(names)} 个接口"
    if http_count > 0:
        return f"未关联接口的 {http_count} 次请求"
    return "无接口请求"


def _stamp(started_at: str | None) -> str:
    """时间戳段：``MM-DD HH:mm``；时间缺失或不可解析时返回空串（整段省略）。"""
    if not started_at:
        return ""
    try:
        started = datetime.fromisoformat(started_at)
    except ValueError:
        return ""
    return f"{started.month:02d}-{started.day:02d} {started:%H:%M}"
