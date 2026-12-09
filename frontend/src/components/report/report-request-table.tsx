import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";

import { useReportRequest } from "@/hooks/use-reports.ts";
import { HttpMethodBadge } from "@/components/shared/http-method-badge.tsx";
import type { AgentToolCall, HttpResult } from "@/lib/types.ts";
import { formatDurationMs, formatFileSize, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils.ts";
import { HttpPayloadPanel } from "./http-payload-panel";

/** 状态码读数：2xx 绿、其余红、没有响应码（网络异常/被拦截）用 warning。 */
function statusMeta(call: AgentToolCall): { label: string; className: string } {
  const code = call.http_status_code;
  if (code === null || code === undefined) {
    return { label: "无响应", className: "text-warning" };
  }
  if (code >= 200 && code < 300) {
    return { label: String(code), className: "text-success" };
  }
  return { label: String(code), className: "text-destructive" };
}

const RESULT_META: Record<HttpResult, { label: string; className: string }> = {
  passed: { label: "通过", className: "text-success" },
  failed: { label: "失败", className: "text-destructive" },
  no_response: { label: "无响应", className: "text-warning" },
  blocked: { label: "已拦截", className: "text-warning" },
};

function RequestRow({ runId, call }: { runId: string | number; call: AgentToolCall }) {
  const [expanded, setExpanded] = useState(false);

  // 只有展开才拉正文：单条响应体上限 2MB，一轮几十次调用全量拉会把页面撑爆
  const { data: detail, isLoading, isError, refetch } = useReportRequest(runId, call.id, expanded);

  const status = statusMeta(call);
  const result = RESULT_META[call.http_result] ?? RESULT_META.failed;
  const duration = call.response_time_ms ?? call.duration_ms;

  return (
    <>
      <tr
        className="cursor-pointer border-b border-border-subtle transition-colors hover:bg-muted/40"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <td className="w-10 px-4 py-3">
          <span className="inline-flex items-center text-muted-foreground">
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </span>
        </td>
        <td className="w-12 px-4 py-3">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">{call.seq}</span>
        </td>
        <td className="min-w-[16rem] max-w-[28rem] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {call.http_method ? (
              <HttpMethodBadge method={call.http_method} />
            ) : (
              <span className="text-xs text-muted-foreground">—</span>
            )}
            <div className="min-w-0">
              <span
                className="block truncate text-[13px] font-medium text-foreground"
                title={call.endpoint_name || call.http_url || ""}
              >
                {call.endpoint_name || "未关联接口"}
              </span>
              <span
                className="block truncate font-mono text-[11px] text-muted-foreground"
                title={call.endpoint_path || call.http_url || ""}
              >
                {call.endpoint_path || call.http_url || "—"}
              </span>
            </div>
          </div>
        </td>
        <td className="max-w-[12rem] px-4 py-3">
          <span
            className="block truncate text-xs text-muted-foreground"
            title={call.request_label || ""}
          >
            {call.request_label || "—"}
          </span>
        </td>
        <td className="px-4 py-3">
          <span className={cn("font-mono text-xs font-semibold tabular-nums", status.className)}>
            {status.label}
          </span>
        </td>
        <td className="px-4 py-3">
          <span className={cn("text-xs font-medium", result.className)}>{result.label}</span>
        </td>
        <td className="px-4 py-3">
          {call.assertion_total > 0 ? (
            <span
              className={cn(
                "font-mono text-xs tabular-nums",
                call.assertion_failed > 0 ? "text-destructive" : "text-success"
              )}
            >
              {call.assertion_passed}/{call.assertion_total}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </td>
        <td className="px-4 py-3">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {formatDurationMs(duration)}
          </span>
        </td>
        <td className="px-4 py-3">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {call.response_size_bytes > 0 ? formatFileSize(call.response_size_bytes) : "—"}
          </span>
        </td>
        <td className="whitespace-nowrap px-4 py-3">
          <span className="text-xs text-muted-foreground">
            {call.created_at ? formatRelativeTime(call.created_at) : "—"}
          </span>
        </td>
        <td className="max-w-[14rem] px-4 py-3">
          {call.error_type ? (
            <span className="block truncate text-xs text-destructive" title={call.error_message}>
              {call.error_type}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </td>
      </tr>

      {expanded && (
        <tr className="border-b border-border-subtle bg-muted/30">
          <td colSpan={11} className="px-4 py-4">
            {isLoading && (
              <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                正在加载请求 / 响应正文…
              </div>
            )}

            {!isLoading && isError && (
              <div className="flex items-center gap-3 py-4 text-xs text-destructive">
                正文加载失败
                <button
                  type="button"
                  className="font-medium text-accent hover:underline"
                  onClick={(event) => {
                    // 表格行整体可点，重试按钮不要把行收起
                    event.stopPropagation();
                    refetch();
                  }}
                >
                  重试
                </button>
              </div>
            )}

            {!isLoading && !isError && detail && (
              <HttpPayloadPanel call={detail} bodyLoaded loadingBody={false} />
            )}
          </td>
        </tr>
      )}
    </>
  );
}

interface ReportRequestTableProps {
  runId: string | number;
  requests: AgentToolCall[];
  emptyText?: string;
}

/** 报告详情里的接口清单：一行一次 send_request，点开才拉正文。 */
export function ReportRequestTable({
  runId,
  requests,
  emptyText = "这次执行没有发出任何 HTTP 请求",
}: ReportRequestTableProps) {
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [keyword, setKeyword] = useState("");

  const visible = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    return requests.filter((call) => {
      if (onlyFailed && call.http_result === "passed") return false;
      if (!text) return true;
      return [call.endpoint_name, call.endpoint_path, call.request_label, call.http_url]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(text));
    });
  }, [requests, onlyFailed, keyword]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 rounded border-border"
            checked={onlyFailed}
            onChange={(event) => setOnlyFailed(event.target.checked)}
          />
          只看失败 / 异常
        </label>
        <input
          type="search"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="按接口名称、路径或用例筛选"
          className="h-7 w-[16rem] rounded-[3px] border border-border bg-card px-2 text-[12px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-accent"
        />
        {(onlyFailed || keyword) && (
          <span className="text-[12px] text-muted-foreground">
            显示 {visible.length} / {requests.length} 条
          </span>
        )}
      </div>

      <div className="w-full overflow-hidden rounded-xl border border-border bg-card shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/50">
              <tr>
                <th className="w-10 px-4 py-2.5" />
                <th className="w-12 px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  #
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  接口
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  用例
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  状态
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  结果
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  断言
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  耗时
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  响应大小
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  时间
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  错误
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((call) => (
                <RequestRow key={String(call.id)} runId={runId} call={call} />
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-muted-foreground">
                    {requests.length === 0 ? emptyText : "没有符合筛选条件的请求"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
