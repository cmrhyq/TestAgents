# 结构化用例模型

> 版本：v0.1（设计稿，对应 Epic #39）
> 状态：规范先行。本文定下表、字段、函数名与行为契约，实现分别落在 #32（数据模型）、
> #33（断言类型化）、#34（确定性执行器）；#37 出数后在第五章回填验证结果，结论有反转就改本文并写明原因。
>
> 关联文档：[架构设计](Architecture.md) · [数据库设计](DatabaseDesign.md) · 对比实验 `doc/benchmarks/testcase-model.md`（#37，待产出）

---

## 一、问题

### 1.1 一条字符串断言切错了

`backend/src/agent/tools/assertion_engine.py` 的 `_parse_rule` 按 `_OPERATORS_BY_LENGTH` 的顺序对规则做子串匹配，`contains` 排在 `==` 前面：

```python
_OPERATORS_BY_LENGTH = [
    ("not_contains", "not_contains"),
    ...
    ("contains", "contains"),
    ...
    ("==", "=="),
    ...
]
...
separator = f" {op_text} "
if separator in rule_str:
    parts = rule_str.split(separator, 1)
    path = parts[0].strip()
    expected = self._parse_expected_value(parts[1].strip())
```

期望值里只要出现 ` contains `，规则就切错了：

```
'$.message == "hello contains world"'
→ path='$.message == "hello'  op='contains'  expected='world"'
```

`_parse_expected_value` 还会猜类型：带引号去掉引号，否则依次试 int、float，都不行就按字符串。比较时 `_equal` 先做 `float(actual) == float(expected)`，所以 `1` 和 `"1"` 判等，`!= "1"` 与 `!= 1` 走同一条路径。这些规则没有写在文档里，换一种期望值写法行为就变。

同一段代码里，断言来源只有响应体 JSONPath、保留名 `status_code` 和 `response_time`（`_resolve_value`），响应头断不了。

### 1.2 聊天式执行留不下可对齐的身份

现在的用例是空间 `testcases/` 下的 markdown，模型用 `write_file` 写；执行靠 `send_request(case_name="...", assertions="...")`。一次执行的证据都在库里：`agent_run` 记录执行，`agent_tool_call` 记录每次工具调用，HTTP 请求响应、`request_label`、`assertion_total/passed`、`assertions_json` 都在（`src/data/models/agent_tool_call.py`）。

问题不在记录，在身份。用例改完之后，旧 run 的 `assertions_json` 还是旧字符串，但没人能说清「这条断言和上次那条是不是同一条」；也没有版本号判断两次 run 跑的是不是同一份用例。跨 run 对比、flaky 判定、CI 门禁都卡在这里。

## 二、结论一览

| # | 取舍 | 备选方案 | 结论 |
|---|---|---|---|
| 1 | 用例存储 | 整份 `content_json` 快照 / 每步每断言拆行 | 快照存 `testcase_version.content_json`，跨用例查询需要时再加派生索引表 |
| 2 | 断言真源 | 类型化结构 / 纯字符串 DSL | 结构为真源，字符串 DSL 只做写作与展示的语法层 |
| 3 | 步骤能力 | 允许内嵌脚本 / 只允许声明式请求、提取与断言 | 无脚本步骤，脚本需求留在 chat 模式 |
| 4 | 执行调度 | v1 串行、依赖失败记 skipped / 并行 DAG | v1 串行 |
| 5 | 用例文件 | DB 真源 + markdown 导出 / 双写 | DB 真源，`testcases/*.md` 单向导出 |
| 6 | 元素标识 | 冻结的 `step_id` / `assertion_id` / 数组下标 | 冻结 id |
| 7 | 产品边界 | 编辑器、参数化、schema 校验 | 都不做，见 3.7 |

## 三、逐条取舍

### 3.1 整份快照，不拆步骤行

`testcase_version` 一行存一份完整 `content_json`，版本不可变，改用例就是插新版本。内容没变时不建新版本：按 `content_hash` 去重。

版本号、diff、内容哈希天然是原子的，保存只需一条 insert。`content_hash` 相等就说明两次 run 跑的是同一版用例，回归对齐不必再逐字段比 JSON。拆成 `case_step`、`case_assertion` 行的话，每次保存要改十几行，还要额外保证这些行共享同一个版本号，而省下的查询开销在主路径上一次都用不上。

代价落在跨用例查询上：想回答「谁断言了 `$.code`」，只能扫 `content_json`，O(n)。等这个查询真的成为常态，再从 `content_json` 渲染一张派生索引表（例如 `case_assertion_index(case_id, assertion_id, source, path, op)`），保存时顺手写，丢了能重建，主表不变。

### 3.2 类型化断言为真源，DSL 只是语法层

落库的断言是结构：`source`（`status` / `body` / `header` / `time`）、`path` 或 `name`、`op`、`expected`，`expected` 保留 JSON 类型。字符串只在写入和展示时出现：写入先解析加校验，解析失败按参数校验错误返回给模型改，不静默存；展示由结构序列化回 DSL。

解析改为词法解析，不再对运算符表做子串匹配：按引号、括号、空白分词，期望值里的 `contains`、`!=` 只在引号外且是第一个顶层运算符时才生效。`parse_assertion_dsl()` 和 `format_assertion_dsl()` 取代 `_parse_rule`、`_parse_expected_value`；`parse_rules` 保留，继续处理多行文本和 JSON 数组两种输入，内部改调新解析器。

宽松比较不保留：`"1"` 与 `1` 是否相等要有明确规则并写进测试，`!=` 按同一规则取反。新增 `header` 来源要求 `AssertionEngine.evaluate_all` 接收响应头，`send_request` 侧已有 `response_headers` 可取。

### 3.3 无脚本步骤

用例步骤只有声明式的东西：请求（引用 `endpoint_id`，或字面 method/path）、变量提取、断言。没有执行任意代码的步骤类型。

让模型生成代码来执行，等于同时丢掉三样已有约束。`workspace/manager.py` 的目录边界和 `fs_tools.py` 的路径校验管不住子进程；同一版本重复运行不再保证发出同样的请求；审计时看到的是一段执行前没人读过的代码。这三样正是结构化用例存在的理由。

代价是复杂前置逻辑只能拆成多步请求加提取。确实需要脚本的场景（造数、加解密）不往结构化用例里塞，留在 chat 模式。

### 3.4 v1 串行，失败跳过下游

步骤按序串行执行，每步一次请求。状态五种：`passed`；`failed`（断言失败）；`skipped`（上游失败）；`blocked`（被生产环境闸门拦截）；`error`（网络异常或执行错误）。

依赖写成显式的 `depends_on`，缺省依赖上一步。某步 `failed`、`blocked` 或 `error` 后，所有传递依赖它的步骤记 `skipped`，不再发请求；与它无依赖的后继步骤照常执行。报告里 `skipped` 不算失败。

不并行是因为真实用例的步骤多数是数据依赖（先登录拿 token 再查询），能并行的分支是少数。串行是一层 O(n) 循环，失败传播按依赖表标记，语义容易验证。并行要先建依赖图，处理共享变量竞态（两个并行步骤都写 `token`），再定义部分失败的汇总口径，复杂度全压在正确性上。等 #37 的耗时数据说明瓶颈在步骤串行，再考虑。

### 3.5 DB 真源，markdown 单向导出

用例的真源是 `testcase` 和 `testcase_version`；`testcases/<case_key>.md` 由系统从库渲染，和 `memory/MEMORY.md` 一样单向导出，不双写。

现成先例：`space_memory` 表是真源，`LongTermMemory.sync_markdown()` 在每次写操作后全量重建 `memory/MEMORY.md`，`fs_tools.py` 的 `PROTECTED_FILES` 把 `memory/MEMORY.md` 列为模型不可写的文件。用例照这套走：写路径改为 `save_case` 工具写库并触发镜像重建，`testcases/` 下的文件对写工具只读；模型要改用例就调 `save_case`，不直接写 markdown。镜像函数 `sync_testcase_markdown(space_id)` 只渲染不回读，不存在两个方向对不上的问题。

代价在存量数据：旧空间里手写的 markdown 用例要做一次导入，按旧格式尽力解析，解析不了的原样保留，不猜。仓库外单独维护 `testcases/*.md` 的流程也要停。

### 3.6 稳定 id 冻结，不依赖数组下标

`step_id`、`assertion_id` 在元素创建时生成，存进 `content_json`，同一个用例内不回收、不改写。模型保存时可以带上已有 id，缺的由 `save_case` 补。删掉再新建同内容元素，拿到的是新 id。

回归对比要回答「上次失败的那条断言这次怎样了」。下标会随中间插入一条断言整体偏移，对比落到错误的断言上。冻结 id 让对比按 `(version_id, step_id, assertion_id)` 对齐。改版也不影响历史：`case_run.version_id` 指向当时的快照。

### 3.7 被否决的方案

拖拽式用例编辑器 / 低代码平台：作者主要是模型和写 SKILL 的工程师，缺的不是可视化编辑。真做了还要维护前端状态与结构化用例的双向映射。前端需要展示的话，只读视图加历史对比就够。

完整参数化数据驱动（数据集 × 用例）：v1 要的是可回归，不是覆盖率。数据集会把结果变成二维矩阵，跨 run 对齐先得解决「第 3 行数据变了」这类身份问题。重复场景先多写几条用例。

OpenAPI schema 全量校验引擎：相当于在断言引擎里重写一个 JSON Schema 校验器。断言类型留了扩展位，需要时加 `schema` 类断言，先把现有 `op` 做对。

## 四、数据模型落点

### 4.1 表结构

四张表对应 #32 的草案，字段名以此为准：

| 表 | 字段 | 约束与说明 |
|---|---|---|
| `testcase` | `id`、`space_id`、`case_key`、`name`、`scenario`、`status`、`endpoint_id`、`tags`、`current_version_id`、`created_by`、`created_at`、`updated_at` | `UNIQUE(space_id, case_key)`；`space_id` 外键 `space.id ON DELETE CASCADE`；`created_by` 取 `human` / `agent` |
| `testcase_version` | `id`、`case_id`、`version`、`content_json`、`content_hash`、`created_at`、`created_by` | 不可变；`case_id` 外键 `testcase.id ON DELETE CASCADE`；`UNIQUE(case_id, version)` |
| `case_run` | `id`、`case_id`、`version_id`、`run_id`、`environment_id`、`status`、`started_at`、`finished_at` | `run_id` 指向 `agent_run.id`；`version_id` 指向执行当时的版本；`status` 取五种执行状态之一 |
| `case_assertion_result` | `id`、`case_run_id`、`step_id`、`assertion_id`、`tool_call_id`、`passed`、`actual_json`、`expected_json`、`message` | `case_run_id` 外键 `case_run.id ON DELETE CASCADE`；`tool_call_id` 指向 `agent_tool_call.id`，HTTP 明细留在那张表，不复制 |

`content_hash` 取 `content_json` 规范化序列化（键排序、无多余空白）后的 SHA-256；保存时与 `current_version_id` 的哈希相同就直接返回当前版本。索引至少两条：`case_run(case_id, started_at)` 供 #35 按时间查历史，`case_assertion_result(case_run_id)` 供按 run 取明细。

迁移落在新的 `v8_testcase_migration.py`，`EXPECTED_TABLES` 与 `backend/db/init_sqlite.sql` 同步更新。当前 `EXPECTED_TABLES` 有 13 张表（含 v7 的 `import_preview`），迁移文件只到 v6；如果落地前补了 v7 迁移文件，编号顺延，以仓库实际为准。

### 4.2 `content_json` 契约

```json
{
  "steps": [
    {
      "id": "s1",
      "name": "登录",
      "endpoint_id": 1024,
      "method": "POST",
      "path": "/api/auth/login",
      "depends_on": [],
      "extract": [{"var": "token", "source": "body", "path": "$.data.token"}],
      "assertions": [
        {"id": "a1", "source": "status", "op": "==", "expected": 200},
        {"id": "a2", "source": "body", "path": "$.code", "op": "==", "expected": 0},
        {"id": "a3", "source": "header", "name": "Content-Type", "op": "contains", "expected": "application/json"}
      ]
    },
    {
      "id": "s2",
      "name": "查询当前用户",
      "endpoint_id": 1050,
      "depends_on": ["s1"],
      "headers": {"Authorization": "Bearer ${token}"},
      "assertions": [
        {"id": "a4", "source": "body", "path": "$.data.name", "op": "exists"}
      ]
    }
  ]
}
```

`${var}` 可以出现在请求的 path 参数、查询参数、请求头、请求体和断言的 `path` / `name` / `expected` 里，变量来自前面步骤的 `extract`。引用未定义变量，或者引用排在当前步骤之后的步骤，保存时按参数校验错误拒绝。`op` 沿用现有集合：`==`、`!=`、`>`、`<`、`>=`、`<=`、`contains`、`not_contains`、`matches`、`exists`、`not_exists`。

### 4.3 执行、工具与落库

工具入口是 `list_cases`、`get_case`、`save_case`、`run_case`。`save_case` 和 `run_case` 写库、发请求，加入 `modes.py` 的 `SIDE_EFFECT_TOOL_NAMES`，`ask` 和 `plan` 模式下不进模型工具列表，沿用 `filter_tools` 现有机制。

执行器走与 `send_request` 相同的请求路径与保护：`is_production` 环境直接拦截并记 `blocked`，URL 必须与环境域名同域，拦截结果写 `agent_tool_call.blocked = 1`。每步发一次请求写一条 `agent_tool_call`，用例层结果写 `case_run` 和 `case_assertion_result`，`tool_call_id` 指回前者。结构化断言由 `AssertionEngine` 评估，逐条写入 `case_assertion_result`，同时保持 `agent_tool_call` 上的 `assertion_total`、`assertion_passed`、`assertions_json` 字段更新，报告侧 `api/v1/report.py` 的聚合逻辑不用改，口径不变：HTTP 成功率按 2xx，断言通过率独立。

执行壳复用 `agent_run`。CLI 入口 `testagents run --space <id> --env <id> --case <key>|--all --junit-xml out.xml` 写 `trigger_type = ci`，手工调用写 `manual`（`agent_run.trigger_type` 的检查约束已允许 `chat`、`manual`、`scheduled`、`ci`）。执行阶段不调用 LLM。JUnit 导出映射：`passed` 记通过，`failed`、`blocked`、`error` 记失败（`error` 用 `<error>` 区分），`skipped` 记跳过，失败用例返回非零退出码。

## 五、验证方式与反转条件

| 结论 | 怎么验 | 什么情况下推翻 |
|---|---|---|
| 3.1 快照 + 哈希去重 | #32 单测：同内容重复保存不建新版本；改一条断言建新版本；旧 `case_run` 仍指向旧 `version_id` | 跨用例查询成为常态、扫 JSON 的成本可见 → 加派生索引表，主表不动 |
| 3.2 类型化断言 | #33 单测：反例回归、每种 `source` × `op`、类型保持、旧 `assertions_json` 兼容 | 出现新的断言来源 → 扩 `source`；DSL 没法表达某种期望值 → 允许直接写 JSON 形式的断言，真源不变 |
| 3.4 串行执行 | #34 端到端两步用例（登录拿 token → 查询）、`skipped` 语义、同版本两次运行请求与断言完全一致 | #37 数据显示耗时主要卡在串行且可并行步骤占多数 → 再设计 DAG |
| 3.5 DB 真源 | 镜像重建单测；旧 markdown 用例导入用例 | 外部流程必须直接编辑 markdown → 只提供显式导入命令，不做反向同步 |
| 3.6 冻结 id | #32 单测：插入、删除元素后已有 id 不变 | 无 |
| 整体价值 | #37：缺陷检出率（按缺陷清单）、flaky 翻转率、token 成本、耗时、同版本请求一致性；原始数据落 `doc/benchmarks/testcase-model.md` | 结构化路径检出率显著低于 chat，或 flaky 不比 chat 低 → 照实写入本文，按数据重审模型（例如断言类型不够），不删不利数据 |

回填规则：实现落地后核对一遍文中的表、字段、函数名；#37 出数后回填本章结论，出现反转就在对应小节写明日期与依据。
