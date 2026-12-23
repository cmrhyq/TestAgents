import { useState } from "react";
import { AlertTriangle, FolderInput, Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { DataTable } from "@/components/shared/data-table.tsx";
import type { Column } from "@/components/shared/data-table.tsx";
import { HttpMethodBadge } from "@/components/shared/http-method-badge.tsx";
import { useCommitImport, useImportPreviewEndpoints } from "@/hooks/use-imports.ts";
import { useDebouncedValue } from "@/hooks/use-debounced-value.ts";
import type {
  ImportCommitRequest,
  ImportEndpointItem,
  ImportPreviewResponse,
} from "@/lib/types.ts";

const PAGE_SIZE = 20;
const HTTP_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"] as const;

/** `ImportPreviewDialog` 的属性。 */
export interface ImportPreviewDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  spaceId: string | number;
  fileName: string;
  preview: ImportPreviewResponse | null;
}

/** 导入识别弹窗：展示识别出的环境与接口，勾选后提交导入。 */
export function ImportPreviewDialog({
  open,
  onOpenChange,
  spaceId,
  fileName,
  preview,
}: ImportPreviewDialogProps) {
  const importId = preview?.import_id ?? null;

  // 选择态：接口用「全选 + 排除」或「显式勾选」两种模式，支持跨分页保持。
  // 父组件按 import_id 设置 key，新预览会重建组件，因此初始值直接由 props 推导。
  const [selectedEnvKeys, setSelectedEnvKeys] = useState<Set<string>>(
    () =>
      new Set(
        (preview?.environments ?? []).filter((env) => env.conflict === "new").map((env) => env.key)
      )
  );
  const [endpointMode, setEndpointMode] = useState<"all" | "include">("all");
  const [selectedEndpointKeys, setSelectedEndpointKeys] = useState<Set<string>>(new Set());
  const [excludedEndpointKeys, setExcludedEndpointKeys] = useState<Set<string>>(
    () => new Set(preview?.conflict_endpoint_keys ?? [])
  );
  const [useSelectedAsDefault, setUseSelectedAsDefault] = useState(false);

  // 列表筛选；筛选变化时在事件处理里回到第 1 页，避免额外 effect
  const [keyword, setKeyword] = useState("");
  const [method, setMethod] = useState("all");
  const [conflict, setConflict] = useState("all");
  const [page, setPage] = useState(1);
  const debouncedKeyword = useDebouncedValue(keyword, 300);

  const { data, isLoading, isError, refetch } = useImportPreviewEndpoints(
    spaceId,
    importId,
    {
      page,
      page_size: PAGE_SIZE,
      keyword: debouncedKeyword.trim() || undefined,
      method: method === "all" ? undefined : method,
      conflict: conflict === "all" ? undefined : (conflict as "new" | "exists"),
    },
    open && Boolean(importId)
  );

  const commitImport = useCommitImport(spaceId);

  const totalEndpoints = preview?.stats.endpoints ?? 0;
  const selectedEndpointCount =
    endpointMode === "all" ? totalEndpoints - excludedEndpointKeys.size : selectedEndpointKeys.size;
  const canSubmit = Boolean(preview) && (selectedEndpointCount > 0 || selectedEnvKeys.size > 0);

  const isEndpointSelected = (key: string) =>
    endpointMode === "all" ? !excludedEndpointKeys.has(key) : selectedEndpointKeys.has(key);

  const toggleEndpoint = (key: string) => {
    if (endpointMode === "all") {
      setExcludedEndpointKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    } else {
      setSelectedEndpointKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    }
  };

  const selectAllEndpoints = () => {
    setEndpointMode("all");
    setExcludedEndpointKeys(new Set(preview?.conflict_endpoint_keys ?? []));
  };

  const clearAllEndpoints = () => {
    setEndpointMode("include");
    setSelectedEndpointKeys(new Set());
    setExcludedEndpointKeys(new Set());
  };

  const toggleEnv = (key: string) => {
    setSelectedEnvKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const columns: Column<ImportEndpointItem>[] = [
    {
      key: "__select",
      header: "选",
      className: "w-10",
      render: (_, row) => (
        <input
          type="checkbox"
          checked={isEndpointSelected(row.key)}
          disabled={row.conflict === "exists"}
          onChange={() => toggleEndpoint(row.key)}
          aria-label={`选择 ${row.method} ${row.path}`}
          className="h-4 w-4 accent-primary disabled:cursor-not-allowed disabled:opacity-40"
        />
      ),
    },
    {
      key: "method",
      header: "方法",
      className: "w-20",
      render: (_, row) => <HttpMethodBadge method={row.method} />,
    },
    {
      key: "path",
      header: "路径",
      render: (_, row) => <span className="font-mono text-xs text-foreground">{row.path}</span>,
    },
    {
      key: "name",
      header: "名称 / 摘要",
      render: (_, row) => (
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-foreground">{row.name}</div>
          {row.summary && row.summary !== row.name && (
            <div className="truncate text-[11px] text-muted-foreground">{row.summary}</div>
          )}
        </div>
      ),
    },
    {
      key: "tags",
      header: "标签",
      className: "w-40",
      render: (_, row) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.tags.length > 0 ? row.tags.slice(0, 2).join(", ") : "—"}
        </span>
      ),
    },
    {
      key: "conflict",
      header: "状态",
      className: "w-24",
      render: (_, row) =>
        row.conflict === "exists" ? (
          <Badge variant="warning" className="whitespace-nowrap">
            已存在
          </Badge>
        ) : (
          <Badge variant="success" className="whitespace-nowrap">
            新增
          </Badge>
        ),
    },
  ];

  if (!preview) return null;

  const handleSubmit = () => {
    const endpointSelection: ImportCommitRequest["endpoints"] =
      endpointMode === "all"
        ? {
            mode: "all",
            keys: [],
            exclude_keys: [...excludedEndpointKeys],
            conflict_policy: "skip",
          }
        : {
            mode: "include",
            keys: [...selectedEndpointKeys],
            exclude_keys: [],
            conflict_policy: "skip",
          };

    const envSelection: ImportCommitRequest["environments"] =
      selectedEnvKeys.size === 0
        ? { mode: "none" }
        : selectedEnvKeys.size === preview.environments.length
          ? { mode: "all" }
          : { mode: "include", keys: [...selectedEnvKeys] };

    commitImport.mutate(
      {
        importId: preview.import_id,
        payload: {
          environments: envSelection,
          endpoints: endpointSelection,
          options: { use_selected_as_default: useSelectedAsDefault },
        },
      },
      {
        onSuccess: () => {
          onOpenChange(false);
        },
      }
    );
  };

  const doc = preview.document;
  const stats = preview.stats;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[86vh] max-w-5xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle className="flex items-center gap-2">
            <FolderInput className="h-4 w-4 text-accent" />
            识别导入内容
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-xs">{fileName}</span>
            {doc.title && <span>{doc.title}</span>}
            {doc.version && <span className="font-mono text-[11px]">v{doc.version}</span>}
            {doc.spec_version && (
              <Badge variant="outline" className="font-mono text-[10px]">
                OpenAPI {doc.spec_version}
              </Badge>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* 统计概览 */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <SummaryCell label="识别接口" value={stats.endpoints} />
            <SummaryCell label="识别环境" value={stats.environments} />
            <SummaryCell label="已存在接口" value={stats.endpoint_conflicts} tone="warning" />
            <SummaryCell label="已选择接口" value={selectedEndpointCount} tone="accent" />
          </div>

          {/* 非致命告警 */}
          {preview.warnings.length > 0 && (
            <details className="rounded-lg border border-warning/40 bg-surface-warning/40 px-3 py-2 text-xs">
              <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-warning">
                <AlertTriangle className="h-3.5 w-3.5" />
                解析告警 {preview.warnings.length} 条
              </summary>
              <ul className="mt-2 space-y-1 pl-5 text-[11px] text-muted-foreground">
                {preview.warnings.map((warning, index) => (
                  <li key={`${warning.code}-${index}`} className="list-disc">
                    {warning.message}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {/* 环境信息 */}
          <section className="space-y-2">
            <div className="flex items-baseline justify-between">
              <h3 className="text-[13px] font-semibold text-foreground">环境信息</h3>
              <span className="font-mono text-[11px] text-muted-foreground">
                已选 {selectedEnvKeys.size} / {preview.environments.length}
              </span>
            </div>
            {preview.environments.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                未从文档中识别到环境信息（servers）。
              </p>
            ) : (
              <div className="divide-y divide-border-subtle rounded-lg border border-border">
                {preview.environments.map((env) => {
                  const exists = env.conflict === "exists";
                  return (
                    <label
                      key={env.key}
                      className={`flex items-center gap-3 px-3 py-2.5 ${
                        exists
                          ? "cursor-not-allowed opacity-60"
                          : "cursor-pointer hover:bg-hover/50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedEnvKeys.has(env.key)}
                        disabled={exists}
                        onChange={() => toggleEnv(env.key)}
                        className="h-4 w-4 accent-primary disabled:cursor-not-allowed"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-medium text-foreground">
                            {env.name}
                          </span>
                          {env.is_default && (
                            <Badge variant="outline" className="text-[10px]">
                              默认
                            </Badge>
                          )}
                          {exists && (
                            <Badge variant="warning" className="text-[10px]">
                              已存在，将跳过
                            </Badge>
                          )}
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {env.base_url}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
            {preview.environments.length > 0 && (
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={useSelectedAsDefault}
                  onChange={(e) => setUseSelectedAsDefault(e.target.checked)}
                  disabled={selectedEnvKeys.size === 0}
                  className="h-3.5 w-3.5 accent-primary disabled:cursor-not-allowed"
                />
                将所选环境设为空间默认环境（会取消原默认环境）
              </label>
            )}
          </section>

          {/* 接口列表 */}
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h3 className="text-[13px] font-semibold text-foreground">接口清单</h3>
                <span className="font-mono text-[11px] text-muted-foreground">
                  已选 {selectedEndpointCount} / {totalEndpoints}
                  {stats.endpoint_conflicts > 0
                    ? `，其中已存在 ${stats.endpoint_conflicts} 个`
                    : ""}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={selectAllEndpoints}
                >
                  全选新增
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={clearAllEndpoints}
                >
                  清空
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                placeholder="搜索名称、路径或摘要…"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value);
                  setPage(1);
                }}
                className="h-8 max-w-xs flex-1 text-xs"
              />
              <Select
                value={method}
                onValueChange={(value) => {
                  setMethod(value);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-28 text-xs">
                  <SelectValue placeholder="方法" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部方法</SelectItem>
                  {HTTP_METHODS.map((item) => (
                    <SelectItem key={item} value={item}>
                      {item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={conflict}
                onValueChange={(value) => {
                  setConflict(value);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-28 text-xs">
                  <SelectValue placeholder="状态" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部状态</SelectItem>
                  <SelectItem value="new">仅新增</SelectItem>
                  <SelectItem value="exists">仅已存在</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <DataTable
              columns={columns}
              data={data?.items ?? []}
              loading={isLoading}
              error={isError}
              errorText="预览接口加载失败"
              onRetry={() => refetch()}
              emptyText="没有匹配的接口"
              ariaLabel="识别到的接口列表"
              pagination={{
                page,
                pageSize: PAGE_SIZE,
                total: data?.total ?? 0,
                onChange: setPage,
              }}
            />
          </section>
        </div>

        <DialogFooter className="border-t border-border px-5 py-3">
          <div className="mr-auto text-[11px] text-muted-foreground">
            将导入 {selectedEndpointCount} 个接口、{selectedEnvKeys.size} 个环境；已存在项自动跳过
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={commitImport.isPending}
          >
            取消
          </Button>
          <Button size="sm" onClick={handleSubmit} disabled={!canSubmit || commitImport.isPending}>
            {commitImport.isPending ? (
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
            ) : (
              <FolderInput className="mr-2 h-3.5 w-3.5" />
            )}
            导入所选
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 顶部统计格子。 */
function SummaryCell({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "warning" | "accent";
}) {
  const valueClass =
    tone === "warning" ? "text-warning" : tone === "accent" ? "text-accent" : "text-foreground";
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2">
      <div className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${valueClass}`}>
        {value}
      </div>
    </div>
  );
}
