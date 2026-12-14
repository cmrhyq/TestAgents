import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";

import { useReportRequest } from "@/hooks/use-reports.ts";
import { HttpMethodBadge } from "@/components/shared/http-method-badge.tsx";
import type { AgentToolCall, ReportRequestEntry } from "@/lib/types.ts";
import { formatDateTime, formatDurationMs, formatFileSize, formatRelativeTime } from "@/lib/format";
import {
  httpResultMeta,
  httpStatusMeta,
  type ReportViewMode,
  type Tone,
} from "@/lib/report/aggregate";
import { cn } from "@/lib/utils.ts";
import { HttpPayloadPanel } from "./http-payload-panel";

const TONE_TEXT: Record<Tone, string> = {
  ok: "text-success",
  err: "text-destructive",
  warn: "text-warning",
  neutral: "text-muted-foreground",
};

/** 列数：展开箭头 + 序号、接口、用例、状态、结果、断言、耗时、响应大小、时间、错误。 */
const COLUMN_COUNT = 11;

/**
 * 一行请求的 10 个数据单元格（展开箭头列由调用方补）。
 *
 * 页面与导出共用：导出处若另写一套行，字段迟早又会对不上。
 * 唯一按模式分支的是「时间」——静态文件里的相对时间会随时间失效。
 */
function RequestCells({ call, mode }: { call: AgentToolCall; mode: ReportViewMode }) {
  const status = httpStatusMeta(call.http_status_code);
  const result = httpResultMeta(call.http_result);
  const duration = call.response_time_ms ?? call.duration_ms;

  return (
    <>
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
        <span
          className={cn("font-mono text-xs font-semibold tabular-nums", TONE_TEXT[status.tone])}
        >
          {status.label}
        </span>
      </td>
      <td className="px-4 py-3">
        <span className={cn("text-xs font-medium", TONE_TEXT[result.tone])}>{result.label}</span>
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
          {call.created_at
            ? mode === "export"
              ? formatDateTime(call.created_at)
              : formatRelativeTime(call.created_at)
            : "—"}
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
    </>
  );
}

/** 表头：静态导出复用同一份列定义。 */
function RequestTableHead() {
  return (
    <thead className="border-b border-border bg-muted/50">
      <tr>
        <th className="w-10 px-4 py-2.5" />
        <th className="w-12 px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">#</th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">接口</th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">用例</th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">状态</th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">结果</th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">断言</th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">耗时</th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
          响应大小
        </th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">时间</th>
        <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">错误</th>
      </tr>
    </thead>
  );
}

/** 页面里的一行：点击才拉正文——单条响应体上限 2MB，全量拉会把页面撑爆。 */
function RequestRow({ runId, call }: { runId: string | number; call: AgentToolCall }) {
  const [expanded, setExpanded] = useState(false);

  const { data: detail, isLoading, isError, refetch } = useReportRequest(runId, call.id, expanded);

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
        <RequestCells call={call} mode="live" />
      </tr>

      {expanded && (
        <tr className="border-b border-border-subtle bg-muted/30">
          <td colSpan={COLUMN_COUNT} className="px-4 py-4">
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

/**
 * 导出文件里的清单：同样的列与行，但不可交互。
 *
 * 页面靠点击现拉正文，静态文件没有请求能力：正文随文件一起落盘，
 * 放在表格下方用 `<details>` 收起——表格当索引，正文按需展开。
 */
function StaticRequestTable({
  requests,
  entries,
  emptyText,
}: {
  requests: AgentToolCall[];
  entries: ReportRequestEntry[];
  emptyText: string;
}) {
  const entryByCallId = useMemo(() => {
    const map = new Map<string, ReportRequestEntry>();
    for (const entry of entries) map.set(String(entry.call.id), entry);
    return map;
  }, [entries]);

  return (
    <div className="flex flex-col gap-4">
      <div className="w-full overflow-hidden rounded-xl border border-border bg-card shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <RequestTableHead />
            <tbody>
              {requests.map((call) => (
                <tr key={String(call.id)} className="border-b border-border-subtle last:border-b-0">
                  <td className="w-10 px-4 py-3" />
                  <RequestCells call={call} mode="export" />
                </tr>
              ))}
              {requests.length === 0 && (
                <tr>
                  <td
                    colSpan={COLUMN_COUNT}
                    className="px-4 py-12 text-center text-muted-foreground"
                  >
                    {emptyText}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {requests.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold leading-5 text-foreground">请求与响应正文</h3>
          {requests.map((call) => {
            const detail = entryByCallId.get(String(call.id))?.detail ?? null;
            const status = httpStatusMeta(call.http_status_code);
            return (
              <details
                key={String(call.id)}
                className="overflow-hidden rounded-md border border-border bg-card"
              >
                <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  <span className="font-mono tabular-nums">#{call.seq}</span>
                  <span className="font-medium text-foreground">
                    {call.endpoint_name || "未关联接口"}
                  </span>
                  <span className="font-mono">
                    {call.http_method || "—"} {call.endpoint_path || call.http_url || "—"}
                  </span>
                  <span className={TONE_TEXT[status.tone]}>{status.label}</span>
                  <span className="tabular-nums">
                    {formatDurationMs(call.response_time_ms ?? call.duration_ms)}
                  </span>
                </summary>
                <div className="px-3 py-3">
                  <HttpPayloadPanel
                    call={detail ?? call}
                    bodyLoaded={detail !== null}
                    interactive={false}
                  />
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface ReportRequestTableProps {
  runId: string | number;
  requests: AgentToolCall[];
  /** 渲染目标；`export` 为静态文件，正文由 `entries` 提供 */
  mode?: ReportViewMode;
  /** 导出模式的正文条目，与 `requests` 同序、同集合 */
  entries?: ReportRequestEntry[];
  emptyText?: string;
}

/** 报告详情里的接口清单：一行一次 send_request。 */
export function ReportRequestTable({
  runId,
  requests,
  mode = "live",
  entries = [],
  emptyText = "这次执行没有发出任何 HTTP 请求",
}: ReportRequestTableProps) {
  // 静态分支先返回：hook 不能出现在条件之后，所以另拆一个组件
  if (mode === "export") {
    return <StaticRequestTable requests={requests} entries={entries} emptyText={emptyText} />;
  }

  return <LiveRequestTable runId={runId} requests={requests} emptyText={emptyText} />;
}

/** 页面内的清单：筛选、搜索、点行拉正文。 */
function LiveRequestTable({
  runId,
  requests,
  emptyText,
}: {
  runId: string | number;
  requests: AgentToolCall[];
  emptyText: string;
}) {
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
            <RequestTableHead />
            <tbody>
              {visible.map((call) => (
                <RequestRow key={String(call.id)} runId={runId} call={call} />
              ))}
              {visible.length === 0 && (
                <tr>
                  <td
                    colSpan={COLUMN_COUNT}
                    className="px-4 py-12 text-center text-muted-foreground"
                  >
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
