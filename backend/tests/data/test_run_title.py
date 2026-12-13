"""`derive_run_title` 的格式契约（F1：空间 · 接口摘要 · MM-DD HH:mm）。

本模块是纯函数，不碰数据库；写库与截断由 `agent_run_recorder` 负责，故这里只断言拼接规则。
"""

from __future__ import annotations

import pytest

from src.data.services.run_title import derive_run_title


def _title(**kwargs) -> str:
    """以默认时空上下文派生标题，个案只覆盖差异部分。"""
    defaults = {
        "space_name": "计费平台",
        "endpoint_names": ["查询用户余额"],
        "http_count": 1,
        "started_at": "2026-12-13T14:05:09.123",
    }
    return derive_run_title(**{**defaults, **kwargs})


class TestSubject:
    """接口摘要段：首个接口 + 总数，无接口时退到请求计数。"""

    def test_single_endpoint_shows_name_only(self):
        assert _title() == "计费平台 · 查询用户余额 · 12-13 14:05"

    def test_multiple_endpoints_use_first_and_total(self):
        assert (
            _title(endpoint_names=["查询用户余额", "创建订单", "退款"])
            == "计费平台 · 查询用户余额 等 3 个接口 · 12-13 14:05"
        )

    def test_blank_names_are_ignored(self):
        assert _title(endpoint_names=["", "  ", "创建订单"]) == "计费平台 · 创建订单 · 12-13 14:05"

    def test_no_http_calls_says_so(self):
        assert _title(endpoint_names=[], http_count=0) == "计费平台 · 无接口请求 · 12-13 14:05"

    def test_http_without_endpoint_identity_uses_count(self):
        assert _title(endpoint_names=[], http_count=4) == "计费平台 · 未关联接口的 4 次请求 · 12-13 14:05"


class TestSegments:
    """各段独立拼接：空段整段省略，不留占位符。"""

    def test_missing_space_name_omits_first_segment(self):
        assert _title(space_name="") == "查询用户余额 · 12-13 14:05"

    def test_whitespace_space_name_is_omitted(self):
        assert _title(space_name="   ") == "查询用户余额 · 12-13 14:05"

    def test_missing_time_omits_last_segment(self):
        assert _title(started_at=None) == "计费平台 · 查询用户余额"

    def test_unparsable_time_omits_last_segment(self):
        assert _title(started_at="not-a-time") == "计费平台 · 查询用户余额"

    def test_single_digit_month_and_day_are_padded(self):
        assert _title(started_at="2026-01-02T03:04:05").endswith("01-02 03:04")


@pytest.mark.parametrize(
    "conclusion_free",
    [
        # 结论（通过 / 失败）不得出现在标题里：报告口径按 HTTP 2xx，与工具层 ok 不同源
        {"endpoint_names": ["A", "B"], "http_count": 2},
        {"endpoint_names": [], "http_count": 0},
    ],
)
def test_title_never_contains_conclusion_words(conclusion_free):
    title = _title(**conclusion_free)
    assert "通过" not in title
    assert "失败" not in title
