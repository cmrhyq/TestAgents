import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";

import { useReportDetail } from "@/hooks/use-reports.ts";
import { Button } from "@/components/ui/button.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { StatusBadge } from "@/components/shared/status-badge.tsx";
import { QueryErrorState } from "@/components/shared/query-error-state.tsx";
import { PassRateBar } from "@/components/shared/pass-rate-bar.tsx";
import { ReportRequestTable } from "@/components/report/report-request-table.tsx";
import { DownloadReportButton } from "@/components/report/download-report-button.tsx";
import { Readout, ReadoutBand } from "@/components/shared/readout.tsx";
import { PageHeader } from "@/components/layout/page-header.tsx";
import {
  formatDurationMs,
  formatFileSize,
  formatModeLabel,
  formatRelativeTime,
  formatRunTitle,
} from "@/lib/format";
import type { AgentToolCall, ReportConclusion } from "@/lib/types";
import { cn } from "@/lib/utils";

const CONCLUSION_META: Record<
  ReportConclusion,
  { label: string; variant: "success" | "destructive" | "warning" | "info" }
> = {
  passed: { label: "通过", variant: "success" },
  failed: { label: "失败", variant: "destructive" },
  blocked: { label: "已拦截", variant: "warning" },
  running: { label: "运行中", variant: "info" },
};

function ConclusionBadge({ conclusion }: { conclusion: ReportConclusion }) {
  const meta = CONCLUSION_META[conclusion] ?? CONCLUSION_META.failed;
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}

interface EndpointSummary {
  key: string;
  name: string;
  path: string;
  method: string;
  requestCount: number;
  passedCount: number;
  failedCount: number;
  assertionTotal: number;
  assertionPassed: number;
  totalDuration: number;
}

/** 按执行时写入的接口快照聚合；不做任何 URL/路径匹配。 */
function buildEndpointSummaries(requests: AgentToolCall[]): EndpointSummary[] {
  const map = new Map<string, EndpointSummary>();

  for (const call of requests) {
    // 未关联接口统一归为一行，不按 URL 反推接口身份
    const key = call.endpoint_id === null ? "unlinked" : String(call.endpoint_id);
    const current =
      map.get(key) ??
      ({
        key,
        name: call.endpoint_name || "未关联接口",
        path: call.endpoint_path || (call.endpoint_id === null ? "未关联接口定义" : "—"),
        method: call.endpoint_method || call.http_method || "—",
        requestCount: 0,
        passedCount: 0,
        failedCount: 0,
        assertionTotal: 0,
        assertionPassed: 0,
        totalDuration: 0,
      } as EndpointSummary);

    current.requestCount += 1;
    if (call.http_result === "passed") current.passedCount += 1;
    if (call.http_result === "failed" || call.http_result === "no_response") {
      current.failedCount += 1;
    }
    current.assertionTotal += call.assertion_total;
    current.assertionPassed += call.assertion_passed;
    current.totalDuration += call.response_time_ms ?? call.duration_ms;
    map.set(key, current);
  }

  return Array.from(map.values()).sort((a, b) => b.requestCount - a.requestCount);
}

export default function ReportViewPage() {
  const { runId: runIdParam } = useParams<{ runId: string }>();
  const navigate = useNavigate();
  const runId = runIdParam || "";

  const { data, isLoading, isError, isFetching, refetch } = useReportDetail(runId);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-7 w-64" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-[74px] rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-lg" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="flex flex-col gap-4">
        <Button variant="ghost" size="sm" className="self-start" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-3.5 w-3.5" />
          返回
        </Button>
        <QueryErrorState
          message="加载报告详情失败"
          action={
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              重试
            </Button>
          }
        />
      </div>
    );
  }

  const { run, stat, requests } = data;
  const endpointSummaries = buildEndpointSummaries(requests);
  const assertionTone =
    stat.assertion_failed > 0 ? "danger" : stat.assertion_total > 0 ? "success" : "default";

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={formatRunTitle(run.title)}
        meta={
          <>
            <StatusBadge status={run.status} />
            <ConclusionBadge conclusion={stat.conclusion} />
            {run.is_production === 1 && <Badge variant="warning">生产环境</Badge>}
          </>
        }
        description={
          <span className="tabular-nums">
            {run.space_name || "未关联空间"} · {run.environment_name || "未指定环境"} ·{" "}
            {run.llm_provider || "—"} / {run.llm_model || "—"} · 模式 {formatModeLabel(run.mode)} ·
            最近请求{" "}
            {stat.last_request_at ? formatRelativeTime(stat.last_request_at) : "—"}
          </span>
        }
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>
              <ArrowLeft className="h-3.5 w-3.5" />
              返回
            </Button>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
              刷新
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate(`/runs/${String(run.id)}`)}>
              <ExternalLink className="h-3.5 w-3.5" />
              执行记录
            </Button>
            <DownloadReportButton runId={String(run.id)} />
          </>
        }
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

        <ReportRequestTable runId={String(run.id)} requests={requests} />
      </div>
    </div>
  );
}
