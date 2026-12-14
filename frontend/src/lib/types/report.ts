import type { Id, PaginatedResponse } from "./common";
import type { AgentRunBrief, AgentToolCall, AgentToolCallDetail } from "./agent-run";

/**
 * 一次执行里 HTTP 请求的统计读数。
 *
 * 成功率按 **HTTP 2xx** 算，不是按工具层的 `ok`：`send_request` 对 4xx/5xx
 * 不抛异常，`ok=1` 只代表「请求发出去了」。为了不把 500 显示成成功，
 * 失败拆成两类：`error_count`（拿到响应但非 2xx）与
 * `exception_count`（网络异常/参数错误/被拦截，连响应都没有）。
 */
export type HttpResult = "passed" | "failed" | "no_response" | "blocked";
export type AssertionResult = "not_set" | "passed" | "failed";
export type ReportConclusion = "passed" | "failed" | "blocked" | "running";

export interface ReportStat {
  request_count: number;
  /** HTTP 2xx 次数 */
  success_count: number;
  /** 拿到响应但非 2xx 的次数 */
  error_count: number;
  /** 未拿到响应的次数（含被拦截） */
  exception_count: number;
  /** 2xx 占比（0-100） */
  success_rate: number;
  avg_duration_ms: number;
  min_duration_ms: number;
  max_duration_ms: number;
  p50_duration_ms: number;
  p95_duration_ms: number;
  /** HTTP 层平均耗时（毫秒） */
  avg_response_time_ms: number;
  total_response_bytes: number;

  passed_request_count: number;
  failed_request_count: number;
  no_response_count: number;
  blocked_count: number;
  /** 状态码分类计数：2xx / 3xx / 4xx / 5xx / none */
  status_counts: Record<string, number>;

  linked_request_count: number;
  unlinked_request_count: number;
  endpoint_count: number;

  assertion_total: number;
  assertion_passed: number;
  assertion_failed: number;
  assertion_pass_rate: number;
  conclusion: ReportConclusion;

  first_request_at: string | null;
  last_request_at: string | null;
}

/** 报告列表项：一个 run_id 一行（只含发过 send_request 的执行）。 */
export interface Report extends ReportStat {
  run_id: Id;
  title: string;
  status: string;
  mode: string;
  space_id: Id | null;
  space_name: string;
  environment_name: string;
  run_created_at: string;
}

export type ReportListResponse = PaginatedResponse<Report>;

/**
 * 报告详情：执行摘要 + 统计 + 请求清单（不含正文）。
 *
 * 正文按需拉：`GET /reports/{run_id}/requests/{request_id}`。
 * 单条响应体上限 2MB，一轮 ReAct 几十次调用，整页拉回来就是几十 MB。
 */
export interface ReportDetail {
  run: AgentRunBrief;
  stat: ReportStat;
  requests: AgentToolCall[];
}

/**
 * 一条请求及其正文，导出 HTML 时按 `requests` 同序装配。
 *
 * `detail` 为 null 表示正文拉取失败：文件里标注缺失，不影响其余条目。
 */
export interface ReportRequestEntry {
  call: AgentToolCall;
  detail: AgentToolCallDetail | null;
}
