/**
 * 测试报告的独立 HTML 序列化。
 *
 * 不再手写模板：直接渲染 `ReportDocument`——页面与导出共用同一棵组件树。
 * 样式复用应用构建产物里的 CSS（`?inline`），避免两套样式各自漂移；
 * 导出的文件不带 `dark` 类，因此固定落浅色令牌，打印不会变黑底。
 */
import { renderToStaticMarkup } from "react-dom/server";

import appCss from "@/index.css?inline";
import { ReportDocument } from "@/components/report/report-document.tsx";
import { formatDateTime, formatRunTitle } from "@/lib/format";
import type { ReportDetail, ReportRequestEntry } from "@/lib/types";

/** 一份导出的输入：报告详情、逐条正文、导出时间。 */
export interface ReportExportInput {
  detail: ReportDetail;
  entries: ReportRequestEntry[];
  exportedAt: Date;
}

/**
 * 打印行为，不含任何视觉样式：颜色与排版一律来自组件 class。
 *
 * 折叠的正文行打印时必须展开，否则纸上只剩清单、没有请求与响应。
 */
const PRINT_CSS = `
@media print {
  @page { margin: 14mm; }
  tr[data-report-body][hidden] { display: table-row !important; }
  tr { break-inside: avoid; }
}`;

/**
 * 展开行为，同样不含视觉样式：箭头旋转只是一个 transform。
 *
 * 页面里箭头靠换图标，导出文件没有 React，用同一朝向的箭头转 90°，
 * 与页面看到的展开态一致。
 */
const ROW_CSS = `
[data-report-row] { cursor: pointer; }
[data-report-row] [data-report-chevron] svg { transition: transform 120ms ease; }
[data-report-row][aria-expanded="true"] [data-report-chevron] svg { transform: rotate(90deg); }
`;

/**
 * 点击一行就地展开请求 / 响应正文——与页面完全同构。
 *
 * 静态文件没有接口，但正文已随文件写入；这里只切换相邻行的 `hidden`，
 * 不拉任何数据。事件委托，一个监听覆盖所有行。
 */
const ROW_SCRIPT = `
(function () {
  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var row = target.closest("tr[data-report-row]");
    if (!row) return;
    var body = row.nextElementSibling;
    if (!body || !body.hasAttribute("data-report-body")) return;
    var open = body.hasAttribute("hidden");
    if (open) body.removeAttribute("hidden");
    else body.setAttribute("hidden", "");
    row.setAttribute("aria-expanded", open ? "true" : "false");
  });
})();
`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 把报告详情与正文渲染成一份自包含 HTML。
 *
 * Args:
 *   input: 执行详情、逐条请求与正文、导出时间。
 *
 * Returns:
 *  完整 HTML 文档字符串，可直接写入 Blob 下载。
 */
export function buildReportHtml({ detail, entries, exportedAt }: ReportExportInput): string {
  const title = `${formatRunTitle(detail.run.title)} · 测试报告`;

  const body = renderToStaticMarkup(
    <div className="mx-auto max-w-[1100px] px-6 py-8">
      <ReportDocument mode="export" detail={detail} entries={entries} />
      <footer className="mt-8 border-t border-border pt-3 text-[11px] text-muted-foreground">
        导出时间 {formatDateTime(exportedAt)} · TestAgents
      </footer>
    </div>
  );

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(title)}</title>
<style>${appCss}${ROW_CSS}${PRINT_CSS}</style>
<noscript><style>tr[data-report-body][hidden] { display: table-row; }</style></noscript>
</head>
<body>
${body}
<script>${ROW_SCRIPT}</script>
</body>
</html>`;
}
