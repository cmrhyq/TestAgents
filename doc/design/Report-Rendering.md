# 测试报告渲染约定

> 适用：报告详情页、导出 HTML、以及任何将来新增的报告出口（PDF、邮件、分享页）。
> 一句话：**报告只有一棵组件树，出口只允许换外壳。**

## 为什么写这份约定

Issue #15「下载的报告和页面不一致」的根因不是模板漏字段，而是存在两套渲染实现：

| 位置 | 实现 | 后果 |
|---|---|---|
| `pages/report/report-view.tsx` + `components/report/*` | React 组件 | 每加一个字段，这里先改 |
| `lib/export/report-html.ts`（已删除） | 370 行手写 HTML 字符串 + 289 行硬编码 CSS | 忘了同步就少一列；#16 的 `RUN` 列、#22 的标题文案都因此改了两遍 |

现在的做法：`components/report/report-document.tsx` 是唯一实现，导出只是把它渲染成
静态字符串（`renderToStaticMarkup`）后套一层 HTML 外壳。

## 结构

```
components/report/report-document.tsx   <ReportDocument mode="live" | "export" />
  ├ ReportHeading（标题 / 状态 / 结论 / 生产环境 / 元信息行）
  ├ 读数带 ×2（请求数、2xx、失败、异常、成功率、断言 / 覆盖接口、P95、平均响应、响应大小、被拦截）
  ├ 接口分布表
  └ ReportRequestTable（同一份表头、行单元格与展开方式）
       live   → 筛选、搜索，点行现拉正文
       export → 点行就地展开已落盘的正文（内联脚本只切 `hidden`）

lib/report/aggregate.ts                 唯一的聚合与口径映射
  buildEndpointSummaries / CONCLUSION_META / httpStatusMeta / httpResultMeta
lib/export/report-html.tsx              只负责外壳：<!doctype> + 内联 CSS + 页脚
```

## 允许的差异（仅这两处）

| 项 | live | export | 原因 |
|---|---|---|---|
| 时间 | 相对时间（`3 分钟前`） | 绝对时间（`2026-12-13 14:05:12`） | 静态文件里的相对时间会随时间失效 |
| 正文来源 | 点行现拉接口（单条上限 2MB） | 随文件预置，点行就地展开 | 文件没有请求能力 |

除上表之外，**任何字段、任何展开方式在两边不一致都是 bug**，不要在导出侧「顺手简化」。

早期版本把正文单独放在表格下方一排 `<details>`，结果导出的「接口调用」与「请求 / 响应正文」
被拆成两处：一次请求在页面上是一行，在文件里是两处，用户对不上号。现在两边都是
「点这一行 → 下一行就是它的正文」。

## 样式

- 导出复用应用构建产物：`import appCss from "@/index.css?inline"`，内联进 `<style>`。
  没有第二套 CSS，也没有 `@tailwindcss/cli` 之类的额外构建步骤。
- 导出文件不带 `dark` 类，固定命中 `:root` 浅色令牌；`<meta name="color-scheme" content="light">`
  保证系统深色下表单控件不反色。
- 除应用 CSS 外还有两段极小的内联代码，都只管行为、不含视觉样式：
  - `ROW_CSS`：箭头旋转（`transform`）与行的 `cursor`；
  - `ROW_SCRIPT`：事件委托，点击行切换相邻正文行的 `hidden`。18 行，无依赖、无数据请求。
- 打印时由 `PRINT_CSS` 把 `tr[data-report-body][hidden]` 强制展开，纸上才有正文；
  `<noscript>` 里给了同样的展开样式，脚本被禁用时退化为「全部展开」。

## 新增报告出口时

1. 只在 `ReportDocument` 里加字段或子组件；
2. 出口自身只做「数据装配 + 外壳」，不重写报告内容；
3. 需要打印就去调浏览器的打印（或 Electron `printToPDF`），不要引 `@react-pdf/renderer`
   这类会带来第三套样式的库。

## 回归方式

改完报告相关代码，跑一次一致性检查：同一份 fixture 分别以 `live` / `export` 渲染，
归一化后比对可见文本。两份输出的差异应只落在上表两行之内。

比正文时把导出侧的 `tr[data-report-body][hidden]` 去掉 `hidden` 再比，等价于「页面全部展开」。

当前仓库没有前端测试框架（决定不引入 vitest），这项检查按需用 Vite `ssrLoadModule`
跑一次性脚本；导出 HTML 体积 ≈ 内容 + 应用 CSS（约 85KB）。
