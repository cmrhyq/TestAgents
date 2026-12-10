/** 分页相关的纯计算：页码序列与越界夹紧。与渲染无关，单独成文件便于复用与测试。 */

/** 页码区最多占用的格数（含首尾页码与省略号占位）。 */
export const MAX_PAGE_BUTTONS = 7;

/** 每页条数选项；后端各列表接口的 page_size 上限为 100。 */
export const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

/** 页码序列元素：数字为可点击页码，字符串为省略号占位。 */
export type PageItem = number | "ellipsis-start" | "ellipsis-end";

/**
 * 计算页码序列：首尾恒可见，当前页居中滑动，超出窗口的两侧折叠为省略号。
 *
 * 省略号本身占一格，所以任何情况下总格数都不超过 {@link MAX_PAGE_BUTTONS}，
 * 避免页数变多时按钮区宽度跳动。
 */
export function buildPageItems(current: number, totalPages: number): PageItem[] {
  if (totalPages <= MAX_PAGE_BUTTONS) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  // 首尾各占一格，中间留 5 格：当前页两侧各 1 格 + 2 个省略号占位
  const headEnd = MAX_PAGE_BUTTONS - 2;
  if (current <= headEnd - 2) {
    return [1, 2, 3, 4, 5, "ellipsis-end", totalPages];
  }
  if (current > totalPages - (headEnd - 2)) {
    return [
      1,
      "ellipsis-start",
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }
  return [1, "ellipsis-start", current - 1, current, current + 1, "ellipsis-end", totalPages];
}

/** 总页数：至少 1 页，空列表也占一页，避免页码出现 0。 */
export function totalPageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/**
 * 把页码夹进 `[1, totalPages]`。
 *
 * 列表删除末页最后一条、筛选后结果变少时，页码会越界；先夹紧再用于查询，
 * 就不会出现「表格空白但计数还在」的空页。调用方传入的总数需要是「上一次已知值」
 * （react-query 的 keepPreviousData 已保证换页期间不丢），否则换页瞬间会被夹回第 1 页。
 */
export function clampPage(page: number, total: number, pageSize: number): number {
  const totalPages = totalPageCount(total, pageSize);
  return Math.min(Math.max(1, page), totalPages);
}
