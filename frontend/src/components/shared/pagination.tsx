import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { PAGE_SIZE_OPTIONS, buildPageItems, totalPageCount } from "@/lib/pagination.ts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";

/** 分页栏的属性。 */
export interface PaginationProps {
  /** 当前页码，从 1 开始 */
  page: number;
  pageSize: number;
  /** 当前筛选条件下的记录总数 */
  total: number;
  onChange(page: number): void;
  /** 传了才渲染每页条数选择器；不传则固定 pageSize */
  onPageSizeChange?(pageSize: number): void;
  pageSizeOptions?: readonly number[];
  className?: string;
}

const iconButtonClass =
  "inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-card disabled:hover:text-muted-foreground";

const pageButtonClass =
  "inline-flex h-7 min-w-7 items-center justify-center rounded-md border border-border bg-card px-1.5 text-[12px] font-medium tabular-nums text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

/**
 * 分页栏：结果统计、每页条数、首页/上一页/页码/下一页/末页。
 *
 * 纯受控组件，页码越界不回写父级状态，只按有效区间渲染，避免组件间来回同步。
 */
export function Pagination({
  page,
  pageSize,
  total,
  onChange,
  onPageSizeChange,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  className,
}: PaginationProps) {
  const totalPages = totalPageCount(total, pageSize);
  const current = Math.min(Math.max(1, page), totalPages);
  const isFirst = current <= 1;
  const isLast = current >= totalPages;

  // 当前页可见区间：第 1 条到第 N 条，用于读数带上的区间提示
  const rangeStart = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const rangeEnd = Math.min(current * pageSize, total);

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border px-3 py-2",
        className
      )}
    >
      <div className="flex items-center gap-3">
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5 text-[12px] leading-5 text-muted-foreground">
            每页
            <Select
              value={String(pageSize)}
              onValueChange={(value) => {
                onPageSizeChange(Number(value));
              }}
            >
              <SelectTrigger className="h-7 w-[75px] px-2 text-[12px]" aria-label="每页条数">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size} 条
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        )}
        <span className="text-[12px] leading-5 tabular-nums text-muted-foreground">
          第 {rangeStart}-{rangeEnd} 条 · 共 {total} 条
        </span>
      </div>

      {/* 只有一页时页码区没有意义，保留统计与每页条数即可 */}
      {totalPages > 1 && (
        <nav className="flex items-center gap-1.5" aria-label="分页">
          <button
            type="button"
            className={iconButtonClass}
            onClick={() => onChange(1)}
            disabled={isFirst}
            aria-label="首页"
            title="首页"
          >
            <ChevronsLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            className={iconButtonClass}
            onClick={() => onChange(current - 1)}
            disabled={isFirst}
            aria-label="上一页"
            title="上一页"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div className="flex items-center gap-1.5">
            {buildPageItems(current, totalPages).map((item) =>
              typeof item === "number" ? (
                <button
                  key={item}
                  type="button"
                  onClick={() => onChange(item)}
                  aria-current={item === current ? "page" : undefined}
                  aria-label={`第 ${item} 页`}
                  className={cn(
                    pageButtonClass,
                    item === current &&
                      "border-accent bg-accent font-semibold text-accent-foreground"
                  )}
                >
                  {item}
                </button>
              ) : (
                <span
                  key={item}
                  aria-hidden="true"
                  className="inline-flex h-7 w-5 items-center justify-center text-[12px] text-muted-foreground"
                >
                  …
                </span>
              )
            )}
          </div>

          <button
            type="button"
            className={iconButtonClass}
            onClick={() => onChange(current + 1)}
            disabled={isLast}
            aria-label="下一页"
            title="下一页"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            className={iconButtonClass}
            onClick={() => onChange(totalPages)}
            disabled={isLast}
            aria-label="末页"
            title="末页"
          >
            <ChevronsRight className="h-4 w-4" />
          </button>
        </nav>
      )}
    </div>
  );
}
