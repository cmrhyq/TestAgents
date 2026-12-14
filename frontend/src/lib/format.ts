const rtf = new Intl.RelativeTimeFormat("zh-CN", { numeric: "auto" });

const RELATIVE_UNITS: { unit: Intl.RelativeTimeFormatUnit; ms: number }[] = [
  { unit: "year", ms: 365 * 24 * 60 * 60 * 1000 },
  { unit: "month", ms: 30 * 24 * 60 * 60 * 1000 },
  { unit: "week", ms: 7 * 24 * 60 * 60 * 1000 },
  { unit: "day", ms: 24 * 60 * 60 * 1000 },
  { unit: "hour", ms: 60 * 60 * 1000 },
  { unit: "minute", ms: 60 * 1000 },
  { unit: "second", ms: 1000 },
];

/** 把 ISO 时间格式化为中文相对时间；非法时间返回空串。 */
export function formatRelativeTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const diffMs = date.getTime() - Date.now();
  const absDiffMs = Math.abs(diffMs);

  for (const { unit, ms } of RELATIVE_UNITS) {
    if (absDiffMs >= ms || unit === "second") {
      return rtf.format(Math.round(diffMs / ms), unit);
    }
  }

  return rtf.format(0, "second");
}

/** 格式化为 YYYY-MM-DD（本地日期，补零），空值或非法时间返回 `--`。 */
export function formatIsoDate(value: string | null | undefined): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * 格式化为本地时间 `YYYY-MM-DD HH:mm:ss`；空值或非法时间返回 `--`。
 *
 * 导出文件必须用绝对时间：静态报告里的「3 分钟前」会随时间失效。
 */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "--";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  const pad = (n: number) => String(n).padStart(2, "0");
  const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const hms = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${ymd} ${hms}`;
}

/**
 * 执行 / 报告的展示标题。
 *
 * 标题由后端在收尾时生成（空间 · 测了什么 · 时间），前端不做二次拼接；
 * 缺失时给中性占位，**绝不回退到内部 ID**——ID 是后端逻辑的一环，不是展示字段。
 */
export function formatRunTitle(title: string | null | undefined): string {
  return (title ?? "").trim() || "未命名执行";
}

/**
 * 工作模式的中文标签，对话页模式选择器与报告/执行记录页共用同一份。
 *
 * 同一概念只能有一套文案：选择器上叫「执行」，报告里就不能显示 `agent`。
 */
export const MODE_LABELS: Record<string, string> = {
  agent: "执行",
  ask: "问答",
  plan: "计划",
};

/** 触发来源的中文标签；未知取值原样返回，便于发现后端新增来源时漏映射。 */
const TRIGGER_LABELS: Record<string, string> = {
  chat: "对话",
  manual: "手动",
  scheduled: "定时",
  ci: "CI",
};

/** 把 `mode` 原始枚举转成中文标签；空值给占位，未知取值原样返回。 */
export function formatModeLabel(mode: string | null | undefined): string {
  const raw = (mode ?? "").trim();
  if (!raw) return "—";
  return MODE_LABELS[raw] ?? raw;
}

/** 把 `trigger_type` 原始枚举转成中文标签；空值给占位，未知取值原样返回。 */
export function formatTriggerType(triggerType: string | null | undefined): string {
  const raw = (triggerType ?? "").trim();
  if (!raw) return "—";
  return TRIGGER_LABELS[raw] ?? raw;
}

/** 把字节数格式化为带单位的字符串（B / KB / MB）。 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 美化 JSON 字符串；解析失败时原样返回，空输入返回空串。 */
export function formatJson(raw: string | null | undefined): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/** 格式化为本地日期字符串；空值或非法时间返回 `--`。 */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "--";
  }
  return date.toLocaleDateString();
}

/**
 * 把毫秒耗时格式化为可读字符串，按毫秒、秒、分秒三级切换。
 *
 * 入参为后端的 `duration_ms` 字段，单位固定为毫秒；空值或非正数返回 `--`。
 */
export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms <= 0) return "--";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m${seconds}s`;
}

/** 成本格式化：小于 1 美元保留 4 位小数，否则保留 2 位。 */
export function formatCost(usd: number | null | undefined): string {
  if (!usd || usd <= 0) return "$0";
  return usd < 1 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

/** 把 token 数格式化为带 k 单位的字符串，千级以下原样返回。 */
export function formatTokens(tokens: number | null | undefined): string {
  if (!tokens || tokens <= 0) return "0";
  if (tokens < 1000) return String(tokens);
  return `${(tokens / 1000).toFixed(1)}k`;
}
