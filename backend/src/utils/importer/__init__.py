"""文档导入适配器包。

导入 ``OpenAPIAdapter`` 时自动注册；未来新增格式在模块内 ``register_adapter``
并保证比 OpenAPI 适配器更早判断即可。
"""

from src.utils.importer.base import (
    DocumentImportAdapter,
    get_adapters,
    parse_document,
    register_adapter,
)
from src.utils.importer.openapi_adapter import OpenAPIAdapter

if not any(adapter.name == "openapi" for adapter in get_adapters()):
    register_adapter(OpenAPIAdapter())

__all__ = [
    "DocumentImportAdapter",
    "OpenAPIAdapter",
    "parse_document",
    "register_adapter",
    "get_adapters",
]
