/**
 * 报告的聚合与口径映射：应用内页面和导出 HTML 共用这一份实现。
 *
 * 同一份报告有两种产物（页面 / 独立文件），统计口径与文案映射只能定义一次，
 * 否则两处会各自漂移——「导出的报告和页面不一致」正是这么来的。
 */
import type { AgentToolCall, HttpResult, ReportConclusion } from "@/lib/types";

/** 报告视图的两种渲染目标：应用内页面、可独立打开的静态文件。 */
export type ReportViewMode = "live" | "export";

/** 语义色调；具体 class 或颜色由使用方映射，聚合层不关心外观。 */
export type Tone = "ok" | "err" | "warn" | "neutral";

/** 接口分布表的一行：一次执行里同一接口的汇总。 */
export interface EndpointSummary {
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

/**
 * 按执行时写入的接口快照聚合；不做任何 URL / 路径匹配。
 *
 * 未关联接口统一归为一行，不按 URL 反推接口身份——快照缺失就是缺失。
 */
export function buildEndpointSummaries(requests: AgentToolCall[]): EndpointSummary[] {
  const map = new Map<string, EndpointSummary>();

  for (const call of requests) {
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

type BadgeVariant = "success" | "destructive" | "warning" | "info";

/** 结论徽章：文案与配色只此一份。 */
export const CONCLUSION_META: Record<ReportConclusion, { label: string; variant: BadgeVariant }> = {
  passed: { label: "通过", variant: "success" },
  failed: { label: "失败", variant: "destructive" },
  blocked: { label: "已拦截", variant: "warning" },
  running: { label: "运行中", variant: "info" },
};

/** 结论映射；后端新增取值时按「失败」兜底，与统计口径的保守方向一致。 */
export function conclusionMeta(conclusion: ReportConclusion | string): {
  label: string;
  variant: BadgeVariant;
} {
  return CONCLUSION_META[conclusion as ReportConclusion] ?? CONCLUSION_META.failed;
}

/**
 * HTTP 状态码读数：2xx 判成功。
 *
 * 报告口径只看状态码，不看工具层 `ok`——`send_request` 拿到 500 仍记 `ok=1`。
 */
export function httpStatusMeta(code: number | null | undefined): { label: string; tone: Tone } {
  if (code === null || code === undefined) return { label: "无响应", tone: "warn" };
  if (code >= 200 && code < 300) return { label: String(code), tone: "ok" };
  return { label: String(code), tone: "err" };
}

const HTTP_RESULT_META: Record<HttpResult, { label: string; tone: Tone }> = {
  passed: { label: "通过", tone: "ok" },
  failed: { label: "失败", tone: "err" },
  no_response: { label: "无响应", tone: "warn" },
  blocked: { label: "已拦截", tone: "warn" },
};

/** 单条请求的接口层结果；未知取值原样展示，便于发现后端新增枚举。 */
export function httpResultMeta(result: HttpResult | string | null | undefined): {
  label: string;
  tone: Tone;
} {
  return (
    HTTP_RESULT_META[result as HttpResult] ?? {
      label: result ? String(result) : "失败",
      tone: "err",
    }
  );
}
