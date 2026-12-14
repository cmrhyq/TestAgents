import type { AgentToolCall, AgentToolCallDetail } from "@/lib/types.ts";
import { formatFileSize, formatJson } from "@/lib/format";
import { cn } from "@/lib/utils.ts";

interface AssertionDetail {
  rule?: string;
  passed?: boolean;
  expected?: unknown;
  actual?: unknown;
  operator?: string;
  error?: string;
}

/** 解析断言明细；后端存的是 JSON 数组，解析失败时返回空数组。 */
function parseAssertions(raw: string | null | undefined): AssertionDetail[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AssertionDetail[]) : [];
  } catch {
    return [];
  }
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function JsonBlock({
  label,
  raw,
  destructive,
}: {
  label: string;
  raw: string | null | undefined;
  destructive?: boolean;
}) {
  if (!raw) return null;
  return (
    <div>
      <span
        className={cn("font-medium", destructive ? "text-destructive" : "text-muted-foreground")}
      >
        {label}：
      </span>
      <pre
        className={cn(
          "mt-1 max-h-60 overflow-auto rounded-md border-0 bg-card p-2 text-xs shadow-xs",
          destructive && "border-thin border-destructive/20 bg-destructive/5 text-destructive"
        )}
      >
        {formatJson(raw)}
      </pre>
    </div>
  );
}

/** 判断调用记录是否带有请求与响应正文字段。 */
function hasBody(call: AgentToolCall): call is AgentToolCallDetail {
  return "response_body" in call || "request_body" in call;
}

const HTTP_RESULT_LABELS: Record<string, string> = {
  passed: "通过",
  failed: "失败",
  no_response: "无响应",
  blocked: "已拦截",
};

interface HttpPayloadPanelProps {
  call: AgentToolCall | AgentToolCallDetail;
  /** 请求与响应正文是否已加载；未加载时展示加载入口。 */
  bodyLoaded: boolean;
  loadingBody?: boolean;
  onRequestBody?: () => void;
  /**
   * 是否可交互：页面里正文按需拉取，导出文件是静态 HTML，不能给按钮。
   * 关闭时正文缺失只留一句说明。
   */
  interactive?: boolean;
}

/**
 * 单次工具调用的入参、请求与响应面板。
 *
 * 非 HTTP 工具（如 `query_db`、`read_file`）的 HTTP 字段为空，只展示入参与结果预览。
 */
export function HttpPayloadPanel({
  call,
  bodyLoaded,
  loadingBody = false,
  onRequestBody,
  interactive = true,
}: HttpPayloadPanelProps) {
  const detail = bodyLoaded && hasBody(call) ? call : null;
  const assertions = parseAssertions(detail?.assertions_json ?? call.assertions_json);
  const hasEndpoint = Boolean(call.endpoint_id || call.endpoint_name);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 font-mono text-[11px] text-muted-foreground">
        <span>
          第 {call.step_index} 轮 / 第 {call.seq} 次
        </span>
        <span>结果 {call.result_chars} 字符</span>
        {detail && detail.response_size_bytes > 0 && (
          <span>响应体 {formatFileSize(detail.response_size_bytes)}</span>
        )}
        {detail?.response_content_type && <span>{detail.response_content_type}</span>}
        {detail?.response_body_truncated === 1 && (
          <span className="text-warning">响应体超 2MB 已截断入库</span>
        )}
      </div>

      {hasEndpoint && (
        <div className="rounded-[3px] border border-border bg-card px-3 py-2 text-xs">
          <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-medium text-foreground">
              {call.endpoint_name || "未命名接口"}
            </span>
            <span className="font-mono text-muted-foreground">
              {call.endpoint_method || call.http_method || ""} {call.endpoint_path || ""}
            </span>
            {call.endpoint_version > 0 && (
              <span className="text-muted-foreground">v{call.endpoint_version}</span>
            )}
            {call.endpoint_deprecated === 1 && <span className="text-warning">接口已废弃</span>}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            {call.endpoint_operation_id && <span>operationId: {call.endpoint_operation_id}</span>}
            {call.endpoint_tags && call.endpoint_tags !== "[]" && (
              <span>标签: {formatJson(call.endpoint_tags).replace(/\s+/g, " ")}</span>
            )}
            <span className="text-muted-foreground/80">
              接口名称取自执行当时，后续改名不影响这条记录
            </span>
          </div>
        </div>
      )}

      {!bodyLoaded &&
        (interactive ? (
          <div className="flex items-center gap-3 rounded-[3px] border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <span>请求 / 响应正文未加载（单条最大 2MB，默认不拉取）。</span>
            <button
              type="button"
              className="font-medium text-accent hover:underline disabled:opacity-50"
              onClick={onRequestBody}
              disabled={loadingBody}
            >
              {loadingBody ? "加载中…" : "加载正文"}
            </button>
          </div>
        ) : (
          <p className="rounded-[3px] border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-warning">
            正文获取失败，本条只保留清单信息与结果预览。
          </p>
        ))}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">请求</h4>
          <div className="space-y-2 text-sm">
            <div>
              <span className="font-medium text-muted-foreground">目标： </span>
              <code className="break-all rounded bg-muted px-1 py-0.5 text-xs">
                {call.http_method ? `${call.http_method} ` : ""}
                {call.http_url ?? "—"}
              </code>
            </div>
            <JsonBlock label="工具入参" raw={detail?.args_json} />
            <JsonBlock label="请求头" raw={detail?.request_headers} />
            <JsonBlock label="查询参数" raw={detail?.request_params} />
            <JsonBlock label="请求体" raw={detail?.request_body} />
          </div>
        </div>

        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">响应</h4>
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                <span className="font-medium text-muted-foreground">工具执行： </span>
                <span
                  className={cn(
                    "font-mono font-semibold",
                    call.ok === 1 ? "text-success" : "text-destructive"
                  )}
                >
                  {call.ok === 1 ? "成功" : "失败"}
                </span>
              </span>
              <span>
                <span className="font-medium text-muted-foreground">接口结果： </span>
                <span
                  className={cn(
                    "font-mono font-semibold",
                    call.http_result === "passed"
                      ? "text-success"
                      : call.http_result === "failed"
                        ? "text-destructive"
                        : "text-warning"
                  )}
                >
                  {HTTP_RESULT_LABELS[call.http_result] ?? call.http_result}
                </span>
              </span>
              {call.http_status_code !== null && (
                <span className="font-mono text-xs text-muted-foreground">
                  HTTP {call.http_status_code}
                </span>
              )}
            </div>
            <JsonBlock label="响应头" raw={detail?.response_headers} />
            <JsonBlock label="响应体" raw={detail?.response_body} />
            {!detail && <JsonBlock label="结果预览" raw={call.result_preview} />}
            {call.error_type && (
              <JsonBlock label={`错误 (${call.error_type})`} raw={call.error_message} destructive />
            )}
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-semibold text-foreground">
          断言
          {call.assertion_total > 0 && (
            <span
              className={cn(
                "ml-1.5 text-xs font-normal",
                call.assertion_failed > 0 ? "text-destructive" : "text-success"
              )}
            >
              {call.assertion_passed}/{call.assertion_total} 通过
            </span>
          )}
        </h4>
        {assertions.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {call.assertion_total > 0 ? "断言明细未落库" : "本次请求未设置断言"}
          </p>
        ) : (
          <div className="overflow-hidden rounded-md border border-border">
            <table className="w-full text-xs">
              <thead className="border-b border-border bg-muted/50">
                <tr>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">规则</th>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">期望</th>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">实际</th>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">结果</th>
                </tr>
              </thead>
              <tbody>
                {assertions.map((item, index) => (
                  <tr
                    key={`${item.rule ?? "rule"}-${index}`}
                    className="border-b border-border-subtle last:border-b-0"
                  >
                    <td className="max-w-[22rem] px-3 py-2 font-mono">
                      {item.rule || "—"}
                      {item.error ? (
                        <span className="ml-1 text-destructive">({item.error})</span>
                      ) : null}
                    </td>
                    <td className="max-w-[14rem] px-3 py-2 font-mono text-muted-foreground">
                      <span className="block max-h-24 overflow-auto whitespace-pre-wrap break-all">
                        {stringifyValue(item.expected)}
                      </span>
                    </td>
                    <td className="max-w-[14rem] px-3 py-2 font-mono text-muted-foreground">
                      <span className="block max-h-24 overflow-auto whitespace-pre-wrap break-all">
                        {stringifyValue(item.actual)}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={cn(
                          "font-medium",
                          item.passed ? "text-success" : "text-destructive"
                        )}
                      >
                        {item.passed ? "通过" : "失败"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
