import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge.tsx";
import { PageHeader } from "@/components/layout/page-header.tsx";
import { PassRateBar } from "@/components/shared/pass-rate-bar.tsx";
import { Readout, ReadoutBand } from "@/components/shared/readout.tsx";
import { StatusBadge } from "@/components/shared/status-badge.tsx";
import {
  formatDateTime,
  formatDurationMs,
  formatFileSize,
  formatModeLabel,
  formatRelativeTime,
  formatRunTitle,
} from "@/lib/format";
import {
  buildEndpointSummaries,
  conclusionMeta,
  type ReportViewMode,
} from "@/lib/report/aggregate";
import type { ReportDetail, ReportRequestEntry } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ReportRequestTable } from "./report-request-table.tsx";

interface ReportDocumentProps {
  detail: ReportDetail;
  /** `live` 页面内、`export` 独立 HTML；两者渲染同一棵树 */
  mode: ReportViewMode;
  /** 导出模式必传：与 `detail.requests` 同集合的正文条目 */
  entries?: ReportRequestEntry[];
  /** 仅页面使用：返回 / 刷新 / 执行记录 / 下载 */
  actions?: ReactNode;
}

/**
 * 一份测试报告的唯一渲染实现。
 *
 * 页面与导出 HTML 共用这棵组件树：两套手写模板必然漂移，
 * 「下载的报告和页面不一致」就是那么来的。差异只保留三处——
 * 相对时间 vs 绝对时间、能否现拉正文、有没有操作按钮。
 */
export function ReportDocument({ detail, mode, entries, actions }: ReportDocumentProps) {
  const { run, stat, requests } = detail;
  const endpointSummaries = buildEndpointSummaries(requests);
  const conclusion = conclusionMeta(stat.conclusion);
  const assertionTone =
    stat.assertion_failed > 0 ? "danger" : stat.assertion_total > 0 ? "success" : "default";

  // 静态文件里的相对时间会随时间失效，导出必须落绝对时间
  const lastRequestAt = stat.last_request_at
    ? mode === "export"
      ? formatDateTime(stat.last_request_at)
      : formatRelativeTime(stat.last_request_at)
    : "—";

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={formatRunTitle(run.title)}
        meta={
          <>
            <StatusBadge status={run.status} />
            <Badge variant={conclusion.variant}>{conclusion.label}</Badge>
            {run.is_production === 1 && <Badge variant="warning">生产环境</Badge>}
          </>
        }
        description={
          <span className="tabular-nums">
            {run.space_name || "未关联空间"} · {run.environment_name || "未指定环境"} ·{" "}
            {run.llm_provider || "—"} / {run.llm_model || "—"} · 模式 {formatModeLabel(run.mode)} ·
            最近请求 {lastRequestAt}
          </span>
        }
        actions={actions}
      />

      {/* 汇总读数带：成功口径是 HTTP 2xx，断言通过率单独计算 */}
      <ReadoutBand>
        <Readout label="请求数" value={String(stat.request_count)} tone="accent" />
        <Readout label="2xx 成功" value={String(stat.success_count)} tone="success" dot />
        <Readout
          label="失败（非 2xx）"
          value={String(stat.failed_request_count)}
          tone="danger"
          dot
        />
        <Readout label="异常（无响应）" value={String(stat.no_response_count)} tone="warning" dot />
        <div className="flex flex-col justify-center gap-1.5 px-4 py-3">
          <span className="text-[12px] leading-4 text-muted-foreground">成功率（2xx）</span>
          <PassRateBar passed={stat.success_count} total={stat.request_count} />
        </div>
        <Readout
          label={stat.assertion_total > 0 ? "断言通过率" : "断言"}
          value={stat.assertion_total > 0 ? `${stat.assertion_pass_rate.toFixed(1)}%` : "未设置"}
          tone={assertionTone}
        />
      </ReadoutBand>

      <ReadoutBand>
        <Readout label="覆盖接口" value={String(stat.endpoint_count)} tone="accent" />
        <Readout
          label="已关联 / 未关联"
          value={`${stat.linked_request_count} / ${stat.unlinked_request_count}`}
        />
        <Readout label="P95 耗时" value={formatDurationMs(stat.p95_duration_ms)} />
        <Readout
          label="平均响应"
          value={formatDurationMs(stat.avg_response_time_ms || stat.avg_duration_ms)}
        />
        <Readout label="响应总大小" value={formatFileSize(stat.total_response_bytes)} />
        <Readout
          label="被拦截"
          value={String(stat.blocked_count)}
          tone={stat.blocked_count > 0 ? "warning" : "default"}
        />
      </ReadoutBand>

      {endpointSummaries.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-[14px] font-semibold leading-5 text-foreground">
            接口分布
            <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
              {endpointSummaries.length} 个接口
            </span>
          </h2>
          <div className="w-full overflow-hidden rounded-xl border border-border bg-card shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border bg-muted/50">
                  <tr>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                      接口
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">
                      请求
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">
                      通过
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">
                      失败
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">
                      断言
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">
                      平均耗时
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {endpointSummaries.map((item) => (
                    <tr key={item.key} className="border-b border-border-subtle last:border-b-0">
                      <td className="max-w-[34rem] px-4 py-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-muted-foreground">
                            {item.method}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-foreground" title={item.name}>
                              {item.name}
                            </div>
                            <div
                              className="truncate font-mono text-[11px] text-muted-foreground"
                              title={item.path}
                            >
                              {item.path}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {item.requestCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-success">
                        {item.passedCount}
                      </td>
                      <td
                        className={cn(
                          "px-4 py-3 text-right font-mono text-xs tabular-nums",
                          item.failedCount > 0 ? "text-destructive" : "text-muted-foreground"
                        )}
                      >
                        {item.failedCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {item.assertionTotal > 0
                          ? `${item.assertionPassed}/${item.assertionTotal}`
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {formatDurationMs(item.totalDuration / item.requestCount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h2 className="text-[14px] font-semibold leading-5 text-foreground">
          接口调用
          <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
            {requests.length} 条
          </span>
        </h2>

        <ReportRequestTable
          runId={String(run.id)}
          requests={requests}
          mode={mode}
          entries={entries}
        />
      </div>
    </div>
  );
}
