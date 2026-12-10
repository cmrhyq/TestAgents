/** 列表分页的页码与每页条数状态，纯状态容器，不含请求逻辑。 */
import { useCallback, useState } from "react";

/** {@link usePagination} 的入参。 */
export interface UsePaginationOptions {
  /** 初始每页条数，默认 10 */
  initialPageSize?: number;
}

/** {@link usePagination} 的返回值。 */
export interface UsePaginationResult {
  /** 请求用的页码，可能越界，交给 clampPage 夹紧后使用 */
  page: number;
  pageSize: number;
  setPage(page: number): void;
  /** 改每页条数并回到第 1 页 */
  setPageSize(pageSize: number): void;
}

const DEFAULT_PAGE_SIZE = 10;

/**
 * 分页状态：页码与每页条数。
 *
 * 越界夹紧不在这里做——夹紧需要响应里的 total，而请求又依赖页码，
 * 由调用方在拿到数据后用 `clampPage()` 折算成实际请求页码，可以避免 effect 反写 state。
 */
export function usePagination({
  initialPageSize = DEFAULT_PAGE_SIZE,
}: UsePaginationOptions = {}): UsePaginationResult {
  const [page, setPageState] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);

  const setPage = useCallback((next: number) => {
    setPageState(Math.max(1, next));
  }, []);

  // 条数变了，原页码指向的位置已无意义，统一回到第 1 页
  const setPageSize = useCallback((next: number) => {
    setPageSizeState(next);
    setPageState(1);
  }, []);

  return { page, pageSize, setPage, setPageSize };
}
