"""OpenAPI / Swagger 文档适配器。

复用 ``OpenAPIParser`` 完成 JSON/YAML、2.0/3.x 与 ``$ref`` 解析，再归一化为
与格式无关的 ``ImportDocument``。解析阶段对重复项、非法标签与不支持的方法
给出 warn 并跳过，避免单个脏数据拖垮整批导入。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import yaml

from src.data.constant.endpoint import TAG_FORBIDDEN_CHARS, TAG_MAX_COUNT, TAG_MAX_LENGTH
from src.data.enum.workflow import HttpMethod
from src.data.schemas.importer import (
    ImportDocument,
    ImportDocWarning,
    ImportEndpoint,
    ImportEnvironment,
)
from src.utils.importer.base import DocumentImportAdapter
from src.utils.parser import OpenAPIParser

_ALLOWED_SUFFIXES = (".json", ".yaml", ".yml")
_VALID_METHODS = {method.value for method in HttpMethod}


def _load_raw(filename: str, content: bytes) -> dict[str, Any]:
    """按后缀安全加载文档为字典。

    YAML 使用 ``safe_load``，避免构造任意 Python 对象。
    """
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise ValueError("文件编码必须为 UTF-8") from e

    suffix = Path(filename).suffix.lower()
    if suffix == ".json":
        raw = json.loads(text)
    else:
        raw = yaml.safe_load(text)

    if not isinstance(raw, dict):
        raise ValueError("文档根节点必须是对象")
    if "openapi" not in raw and "swagger" not in raw:
        raise ValueError("无法识别 OpenAPI 版本，文档缺少 'openapi' 或 'swagger' 字段")
    return raw


def _normalize_tags(raw_tags: Any) -> list[str]:
    """过滤非法或超限标签，保留首次出现的写法。"""
    if not isinstance(raw_tags, list):
        return []
    result: list[str] = []
    seen: set[str] = set()
    for raw_tag in raw_tags:
        if not isinstance(raw_tag, str):
            continue
        tag = raw_tag.strip()
        if not tag or len(tag) > TAG_MAX_LENGTH:
            continue
        if any(char in tag for char in TAG_FORBIDDEN_CHARS):
            continue
        key = tag.lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(tag)
        if len(result) >= TAG_MAX_COUNT:
            break
    return result


class OpenAPIAdapter(DocumentImportAdapter):
    """OpenAPI 2.0 / 3.x（JSON/YAML）适配器。"""

    name = "openapi"

    def detect(self, filename: str, content: bytes) -> bool:
        """按扩展名识别；后续格式适配器应注册在它之前。"""
        return Path(filename).suffix.lower() in _ALLOWED_SUFFIXES

    def parse(self, filename: str, content: bytes) -> ImportDocument:
        """解析文档并转换为规范中间表示。"""
        raw = _load_raw(filename, content)
        try:
            parser = OpenAPIParser(raw)
        except ValueError as e:
            raise ValueError(str(e)) from e

        warnings: list[ImportDocWarning] = []
        environments = self._build_environments(parser, warnings)
        endpoints = self._build_endpoints(parser, warnings)

        return ImportDocument(
            format=self.name,
            spec_version=parser.openapi_version,
            title=parser.title,
            version=parser.version,
            environments=environments,
            endpoints=endpoints,
            warnings=warnings,
        )

    @staticmethod
    def _build_environments(parser: OpenAPIParser, warnings: list[ImportDocWarning]) -> list[ImportEnvironment]:
        """把 ``servers`` 转为环境条目，重复名称自动加序号避免覆盖。"""
        result: list[ImportEnvironment] = []
        used_names: set[str] = set()
        default_assigned = False

        for server in parser.servers:
            if not isinstance(server, dict):
                continue
            url = str(server.get("url", "")).strip()
            if not url:
                continue

            base_name = str(server.get("description") or f"默认环境名称_{url}").strip()
            name = base_name
            index = 2
            while name in used_names:
                name = f"{base_name}_{index}"
                index += 1
            if name != base_name:
                warnings.append(
                    ImportDocWarning(
                        code="duplicate_environment",
                        message=f"环境名称重复，已重命名为 {name}",
                        target=f"env:{base_name}",
                    )
                )
            used_names.add(name)

            is_default = url == parser.base_url and not default_assigned
            if is_default:
                default_assigned = True

            variables = server.get("variables", {})
            if not isinstance(variables, dict):
                variables = {}

            result.append(
                ImportEnvironment(
                    key=f"env:{name}",
                    name=name,
                    base_url=url,
                    description=str(server.get("description", "")),
                    variables=variables,
                    is_default=is_default,
                )
            )
        return result

    @staticmethod
    def _build_endpoints(parser: OpenAPIParser, warnings: list[ImportDocWarning]) -> list[ImportEndpoint]:
        """把解析出的接口转为规范条目，同文件内按 method + path 去重。"""
        result: list[ImportEndpoint] = []
        seen_keys: set[str] = set()

        for ep in parser.endpoints:
            method = str(ep.get("method", "")).upper()
            path = str(ep.get("path", ""))
            if method not in _VALID_METHODS:
                warnings.append(
                    ImportDocWarning(
                        code="unsupported_method",
                        message=f"不支持的 HTTP 方法 {method or '(空)'}，已跳过 {path}",
                        target=f"ep:{method}:{path}",
                    )
                )
                continue
            if not path:
                continue

            key = f"ep:{method}:{path}"
            if key in seen_keys:
                warnings.append(
                    ImportDocWarning(
                        code="duplicate_endpoint",
                        message=f"接口 {method} {path} 在文件中重复，已跳过后者",
                        target=key,
                    )
                )
                continue
            seen_keys.add(key)

            parameters = ep.get("parameters", [])
            if not isinstance(parameters, list):
                parameters = []
            header_params = [p for p in parameters if isinstance(p, dict) and p.get("in") == "header"]

            request_body = ep.get("request_body") or {}
            content_type = "application/json"
            if isinstance(request_body, dict):
                content = request_body.get("content")
                if isinstance(content, dict) and content:
                    content_type = str(next(iter(content.keys())))
            else:
                request_body = {}

            operation_id = str(ep.get("operation_id") or "")
            summary = str(ep.get("summary") or "")
            name = summary or operation_id or f"{method} {path}"

            result.append(
                ImportEndpoint(
                    key=key,
                    operation_id=operation_id,
                    name=name,
                    path=path,
                    method=method,
                    tags=_normalize_tags(ep.get("tags", [])),
                    summary=summary,
                    description=str(ep.get("description") or ""),
                    params=parameters,
                    headers=header_params,
                    body=request_body,
                    responses=ep.get("responses", []) if isinstance(ep.get("responses"), list) else [],
                    security=ep.get("security", []) if ep.get("security") is not None else [],
                    content_type=content_type,
                    deprecated=bool(ep.get("deprecated", False)),
                )
            )
        return result
