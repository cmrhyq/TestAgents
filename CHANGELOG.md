# Changelog

本文件记录项目所有值得注意的变更，格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added

- **会话标题改为 LLM 生成**：首轮对话并发调用 `config.title` 指定的模型，`final` 后有界
  等待并用 CAS 落库；失败、超时或用户已改名时保留首条消息截断的兜底标题
- `conversation.title_source` / `title_generated_at` 字段与 v5 迁移；`PUT /conversations/{id}`
  改标题时来源置为 `manual`，自动生成不再覆盖
- `LLMService.ainvoke` 支持按模型名调用（`model=`）与归因（`LLMAttribution`），
  标题调用写入 `llm_log.request_type='title'`，成本可按会话归因
- 新增 `data/constant/conversation.py`、`data/enum/conversation.py`、
  `data/services/title_generator.py`、`data/services/conversation_title_service.py`
- `tests/core/llm/test_llm_adapter_contract.py`：只 mock litellm Router、让真实
  `langchain-litellm` 适配器参与，锁定「必须真流式」与「归因必须落到 `llm_log`」两条契约

### Changed

- `ChatStreamService` 首轮启动标题任务，与 ReAct 循环并行；`api/v1/chat.py` 显式注入标题服务

### Removed

- **破坏性变更**：删除 `core/llm/llm_gateway.py` 门面。生产链路只用过 `astream_with_tools`
  一个入口，其余 `chat` / `chat_stream` / `achat_stream` / `invoke_with_tools` /
  `astream_events` / `get_model` 在 `src/` 无调用方，且 `get_model` / `astream_events` 绕过埋点。
  `runner` 改为直连 `LLMService.astream_with_tools`；`src` 包级导出收敛为
  `LLMService` / `get_llm_service` / `reset_llm_service`
- 删除 `tests/core/llm/test_llm_gateway.py` 与 `conftest.py` 中两个未使用的 gateway mock
  fixture；`tests/agent/test_runner_attribution.py` 改为断言 runner 直连 `LLMService`

### Fixed

- **Agent 对话恢复 token 级流式**：`ChatLiteLLMRouter` 未显式开启 `streaming` 时，
  langchain-core 的 `_should_stream` 会回退 `ainvoke`，`astream_with_tools` 只产出一个
  整体分片，SSE 的 `text_delta` 退化为终态分片（首字节延迟等于整段生成时间）
- **流式路径的模型归因与成本**：`langchain-litellm` 会把 `response_metadata` 覆盖成路由组名，
  导致 `llm_log.model_name` 记成 `smart-router`、`routing_tier` 为空、`cost_usd` 为 NULL。
  新增 `src/core/llm/chat_model.py` 的 `MetadataChatLiteLLMRouter`，把 litellm 预路由就地写入
  `metadata` 的 `deployment` / `routing_decision` 回填到 `response_metadata`
- 显式 `stream=False` 时 `langchain-litellm` 仍以 `stream=True` 请求 Router（把异步流当完整
  响应解析）；子类移除默认参数里的 `stream`，让调用意图真正生效

## [1.4.0] - 2026-11-18

### Added

- 接口标签（tags）全链路：
  - 列表展示（超过 2 个折叠为 `+N`，点击即按该标签筛选）
  - 新增与修改（表单标签输入，支持回车添加、本空间已有标签联想、即时校验）
  - 筛选（多选勾选，支持「命中任一」与「需同时满足全部标签」两种模式）
  - `GET /api/v1/endpoints/tags?space_id=`：按空间返回标签聚合（标签名 + 接口数）
- `GET /api/v1/endpoints/` 新增 `tags` / `tags_mode` / `status` 查询参数；关键字搜索覆盖标签
- Agent 的 `get_space_endpoints` 新增 `tag` 参数，可按标签取接口子集；system prompt 注入标签分布

### Changed

- **`tags` 的 API 形态由 JSON 字符串改为字符串数组**，库内仍是 JSON 数组字符串，转换在
  schema 层完成。此前 `EndpointCreate.tags` 是 `str`、`EndpointUpdate.tags` 是 `list[str]`，
  同一字段两种类型，前端无法用同一份逻辑处理
- 批量创建与单条创建统一走同一套序列化，`method` 在批量路径也统一转大写
  （此前批量路径要求调用方预先序列化，改类型后会直接把 list 写进 Text 列）

### Fixed

- 接口列表的标签列恒为空：渲染时三元条件写反（`row.tags ? "" : row.tags`）
- 删除从未被路由使用的 `EndpointQuery`：它的 `tags` 字段与实际查询参数长期不一致

## [1.3.0] - 2026-11-04

### Changed

- 文档体系重整：以当前代码为准重新审计 8 份设计文档，删除 3 份已完成使命的历史文档
  （重构目标态设计、重构实施计划、模式差距分析）与 `doc/images/` 下的 PlantUML / SVG 图示副本，
  图改为文档内嵌 Mermaid，避免图与正文脱节。详见[设计变更日志](doc/CHANGELOG.md)
- 依赖精简：移除 18 个零引用依赖（`langchain` 元包、`langchain-community` / `-aws` / `-openai` /
  `-anthropic` / `-deepseek`、`langgraph` 全家桶、`alembic`、`openpyxl`、`xlsxwriter`、`matplotlib`、
  `jinja2`、`jsonpath-ng`、`asyncio-throttle`、`aiohttp`、`python-dateutil`、`pydantic-settings`、
  `langsmith`）；`httpx` 移入 test extras；补上漏声明的 `chromadb`。`uv.lock` 由 152 个发行版降至 131 个
- 常量按子系统拆分到 `data/constant/`（`agent` / `memory` / `skills` / `workspace`），不再集中单文件

### Removed

- `langsmith` 配置段：依赖已移除，该段不再被任何代码读取

## [1.2.0] - 2026-10-21

### Added

- 空间工作目录沙箱：每个空间一个真实目录，文件工具被限制在其内
- 技能子系统：`SKILL.md` 文件夹规范，内置 + 空间级两级发现，zip 导入带 zip-slip 防护
- 记忆子系统：跨会话记忆（DB 为真源 + `MEMORY.md` 镜像）、知识库（切片 + 可选向量检索）
- 执行记录：`agent_run` 与 `agent_tool_call` 两张表，一轮对话的完整工具轨迹可回放
- `GET /api/v1/usage/stats`：按空间 / 会话 / 时间窗口聚合 token 与成本

### Changed

- **Agent 编排由 LangGraph 工作流改为手写 ReAct 循环**（`src/agent/runner.py`），
  删除 `src/workflow.py`、`src/graph/**` 与 `src/prompts/**`
- 模式由提示词约束改为工具白名单硬约束：`agent`（执行，17 个工具）/ `ask` / `plan`（各 12 个只读工具）
- SSE 协议统一为六事件：`start` / `text_delta` / `tool_call` / `tool_result` / `final` / `error`
- LLM 调用统一走 `LLMGateway.astream_with_tools()`，`get_model()` 标记弃用（不产生埋点）
- 测试报告改为按 `run_id` 实时聚合 `send_request` 调用，不再产出文件

### Removed

- `test_run` / `test_case` / `test_result` / `test_summary` / `report` 五张表（迁移 `v3` / `v4`）
- 旧 Prompt 模板体系、意图分类节点、`workflow` 执行接口

## [1.1.0] - 2026-06-15

### Added

- 新增前端项目（React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui）
- 新增前端 CI 工作流（`.github/workflows/frontend.yml`）
- 新增前端 pre-commit hooks（ESLint、Prettier、TypeScript 类型检查）
- 新增前端文档（`frontend/README.md`）

### Changed

- 项目重构为 Monorepo 结构：`backend/` + `frontend/`
- 后端代码全部迁移至 `backend/` 目录
- 移除 CLI 入口（`main.py`），仅保留 FastAPI API 服务
- CI 工作流拆分为 `backend.yml` + `frontend.yml`，按路径触发
- `.pre-commit-config.yaml` 更新为统管前后端 lint
- 中英文 README 更新为 Monorepo 结构说明
- CORS 配置改为通过环境变量控制

## [1.0.0] - 2026-05-28

### Added
- 新增 pytest 测试框架配置（pytest-cov、pytest-asyncio、pytest-mock、pytest-xdist、pytest-timeout）
- 新增 `conftest.py` 全局 fixtures（project_root、mock_llm_client、mock_chat_model 等）
- 新增 `pyproject.toml` 统一管理项目元数据、依赖和工具配置
- 新增中英文 README 文档
- 集成 LangSmith 观测和追踪
- 集成 ChromaDB 向量数据库依赖

### Changed
- 数据访问层全面重构为 Repository Pattern
- 报告生成节点改为输出 HTML 格式报告
- 雪花 ID 生成器改造，ORM 和数据库表的 id 字段迁移为雪花 ID

### Fixed
- 修复列表查询类接口返回数据 id 相同的问题
- 修复 `generate_report_node.py` 缺少 `TestRun` 导入的问题

## [0.9.0] - 2026-05-20

### Added
- 新增 RESTful API 入口（FastAPI），支持通过 HTTP 接口调用测试流程
- 新增 start、end、error 节点及相关路由跳转逻辑
- 新增 flow test（业务流程测试）与 single test（单接口测试）双模式
- parse_input 节点支持判断 test mode 自动路由

### Changed
- 日志系统统一改为 structlog + f-string 格式化
- Prompt 管理模块优化，分离 builder / formatter / loader 三层架构

### Fixed
- 修复新增 environment 到数据库时的报错问题

## [0.8.0] - 2026-05-11

### Added
- 新增 LLM 接口选择节点（select_endpoints_node），支持 Tool Calling 自动挑选接口
- 新增 `build_graph()` 顶层函数，使用 START/END 常量和 `tools_condition` 条件边
- 新增文件系统与命令执行 Tool（fs_tools、db_tools）
- 新增测试用例生成、测试执行、测试报告生成节点

### Changed
- 删除手动 tool calling 循环，改为 LangGraph 内建 ToolNode + tools_condition 自动循环
- LLM Client 重构：删除 4 个重复子类，改为工厂函数 `create_chat_model()` 直接返回 BaseChatModel
- 所有节点改为纯函数，返回部分状态更新字典
- State 重构：删除废弃 GraphState，新增 TestGraphState（TypedDict）和 AgentState（MessagesState）
- TestWorkflow 类精简为配置持有 + `run()` 入口

### Fixed
- 修复 LLM 使用工具查询接口时遗忘 SystemMessage 的问题
- 修复 LLM 返回非标准 JSON 的解析问题
- 修复获取数据库 session 的方式

## [0.7.0] - 2026-05-06

### Added
- 新增单元测试用例
- 新增 input 示例文件（OpenAPI 格式测试数据）
- 新增携带工具调用 LLM 的方法
- 新增 workflow 相关编排内容

### Changed
- 代码拆分优化，模块职责更清晰
- 数据库表结构调整

### Fixed
- 修复批量查重失败的问题

## [0.6.0] - 2026-04-29

### Added
- OpenAPI 文档解析存储实现
- 新增 Schema、Service 层代码
- 新增数据库连接管理器
- 新增数据库操作层 Entity、Repository 代码
- 新增从配置中初始化数据库并返回 session

### Fixed
- 使用 TYPE_CHECKING + `from __future__ import annotations` 解决 SQLAlchemy 循环引用问题

## [0.5.0] - 2026-04-22

### Added
- 新增 OpenAPI 文档解析器（openapi_parser）
- 新增 API 文档存储器（api_doc_storage）
- 新增 OpenAPI 格式测试数据

## [0.4.0] - 2026-04-10

### Added
- 新增 HTTP Request 工具模块
- 新增全局数据缓存器（data_cache）
- 新增 Prompt 配置和分层管理（prompts 模块）

### Changed
- 流程新增 params、domain 字段
- api_url 字段重命名为 url

### Fixed
- 修复发送请求时占位符未替换的问题
- 修复接口依赖关系字段逻辑

## [0.3.0] - 2026-04-03

### Added
- 新增数据库模块（SQLite + SQLAlchemy ORM）
- 新增数据库 Schema 文件和 ER 图
- 新增系统流程图文档

## [0.2.0] - 2026-03-26

### Added
- 新增 prompts 目录分层模块
- 新增 structlog 日志框架
- 新增 CONTRIBUTING.md 贡献指南

### Changed
- 调整代码结构，模块化重组

## [0.1.0] - 2026-03-24

### Added
- 项目初始化
- 基础配置管理（YAML + 环境变量）
- LLM Client 基础架构
- LangChain + LangGraph 核心依赖集成
