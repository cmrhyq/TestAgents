"""字符串枚举基类：为 Python 3.10 补齐 ``enum.StrEnum`` 语义。

本项目 ``requires-python = ">=3.10"``，而 ``StrEnum`` 自 3.11 才提供；
直接用会在 3.10 解释器上 ImportError。此处的兼容实现保持两项关键行为：
成员是 ``str`` 子类、``str(member)`` 返回成员值。
"""

from enum import Enum


class StrEnum(str, Enum):
    """与 ``enum.StrEnum`` 行为一致的 3.10 兼容基类。"""

    def __str__(self) -> str:
        return str(self.value)
