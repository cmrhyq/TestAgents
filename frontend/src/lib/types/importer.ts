import type { Id } from "./common";

/** 条目与空间已有数据的冲突状态。 */
export type ImportConflict = "new" | "exists";

/** 解析过程中的非致命告警。 */
export interface ImportDocWarning {
  code: string;
  message: string;
  target: string;
}

/** 预览中的环境信息。 */
export interface ImportEnvironmentPreview {
  key: string;
  name: string;
  base_url: string;
  description: string;
  variables: Record<string, unknown>;
  is_default: boolean;
  conflict: ImportConflict;
}

/** 文档元信息。 */
export interface ImportDocumentInfo {
  format: string;
  spec_version: string;
  title: string;
  version: string;
}

/** 预览统计。 */
export interface ImportStats {
  endpoints: number;
  environments: number;
  warnings: number;
  endpoint_conflicts: number;
  environment_conflicts: number;
}

/** 预览接口列表中的摘要项。 */
export interface ImportEndpointItem {
  key: string;
  operation_id: string;
  name: string;
  method: string;
  path: string;
  tags: string[];
  summary: string;
  description: string;
  deprecated: boolean;
  conflict: ImportConflict;
}

/** 接口预览分页。 */
export interface ImportEndpointPage {
  items: ImportEndpointItem[];
  total: number;
  conflict_count: number;
  page: number;
  page_size: number;
}

/** 创建预览响应，对应 `POST /spaces/{space_id}/imports/preview`。 */
export interface ImportPreviewResponse {
  import_id: string;
  expires_at: string;
  document: ImportDocumentInfo;
  stats: ImportStats;
  environments: ImportEnvironmentPreview[];
  endpoints: ImportEndpointPage;
  conflict_endpoint_keys: string[];
  warnings: ImportDocWarning[];
}

/** 接口预览列表响应，对应 `GET /spaces/{space_id}/imports/{import_id}/endpoints`。 */
export interface ImportEndpointListResponse {
  items: ImportEndpointItem[];
  total: number;
  conflict_count: number;
  page: number;
  page_size: number;
}

/** 导入提交时的选择器。 */
export interface ImportSelection {
  mode: "include" | "all" | "none";
  keys?: string[];
  exclude_keys?: string[];
}

/** 提交导入请求体。 */
export interface ImportCommitRequest {
  environments: ImportSelection;
  endpoints: ImportSelection & { conflict_policy?: "skip" };
  options?: {
    use_selected_as_default?: boolean;
  };
}

/** 某一类资源的导入计数。 */
export interface ImportCreatedCount {
  created: number;
  skipped: number;
  created_ids: Id[];
}

/** 被跳过的条目。 */
export interface ImportSkippedItem {
  key: string;
  reason: string;
}

/** 提交导入响应。 */
export interface ImportCommitResponse {
  import_id: string;
  environments: ImportCreatedCount;
  endpoints: ImportCreatedCount;
  skipped: ImportSkippedItem[];
}
