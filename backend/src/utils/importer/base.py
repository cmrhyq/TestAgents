"""文档导入适配器的抽象与注册表。

适配器只负责把某种外部文档格式转换为 ``ImportDocument``；预览、冲突检测、
持久化与提交由 ``ImportService`` 统一编排。
"""

from __future__ import annotations

from typing import Protocol

from src.core.errors import ValidationError
from src.data.schemas.importer import ImportDocument


class DocumentImportAdapter(Protocol):
    """文档格式适配器协议。"""

    name: str

    def detect(self, filename: str, content: bytes) -> bool:
        """判断该适配器是否支持此文件。"""
        ...

    def parse(self, filename: str, content: bytes) -> ImportDocument:
        """把文件内容解析为规范中间表示。"""
        ...


_ADAPTERS: list[DocumentImportAdapter] = []


def register_adapter(adapter: DocumentImportAdapter) -> None:
    """注册适配器；越靠前优先级越高。"""
    _ADAPTERS.append(adapter)


def parse_document(filename: str, content: bytes) -> ImportDocument:
    """按注册顺序探测格式并解析文档。

    Args:
        filename: 原始文件名，用于后缀判断与告警
        content: 文件字节内容

    Returns:
        解析后的规范文档

    Raises:
        ValidationError: 没有适配器支持该文件，或解析失败
    """
    if not filename:
        raise ValidationError("文件名不能为空")

    for adapter in _ADAPTERS:
        if adapter.detect(filename, content):
            try:
                return adapter.parse(filename, content)
            except ValidationError:
                raise
            except ValueError as e:
                raise ValidationError(f"解析失败: {e}") from e
    raise ValidationError("仅支持 JSON/YAML 格式的 OpenAPI 文档")


def get_adapters() -> list[DocumentImportAdapter]:
    """返回已注册的适配器列表，供测试与扩展检查。"""
    return list(_ADAPTERS)
