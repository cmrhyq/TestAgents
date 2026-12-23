import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { toast } from "sonner";

import api from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import type {
  ImportCommitRequest,
  ImportCommitResponse,
  ImportConflict,
  ImportEndpointListResponse,
  ImportPreviewResponse,
} from "@/lib/types";

/** 从 axios 错误中优先取出后端 detail 文案。 */
function getErrorMessage(error: Error, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const detail = (error.response?.data as { detail?: string } | undefined)?.detail;
    if (detail) return detail;
  }
  return error.message || fallback;
}

/**
 * 上传文档生成导入预览。
 *
 * 只解析不写库，因此成功时不失效任何业务查询；space_id 以字符串传递避免雪花 ID
 * 超过 JS 安全整数范围丢精度。
 */
export function usePreviewOpenAPI(spaceId: string | number) {
  return useMutation<ImportPreviewResponse, Error, FormData>({
    mutationFn: async (formData) => {
      const { data } = await api.post<ImportPreviewResponse>(
        `/spaces/${spaceId}/imports/preview`,
        formData,
        { headers: { "Content-Type": "multipart/form-data" } }
      );
      return data;
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, "文档解析失败"));
    },
  });
}

export interface ImportEndpointQueryParams {
  page?: number;
  page_size?: number;
  keyword?: string;
  method?: string;
  tag?: string;
  conflict?: ImportConflict;
}

/** 分页查询预览中的接口摘要，带服务端筛选。 */
export function useImportPreviewEndpoints(
  spaceId: string | number,
  importId: string | null,
  params: ImportEndpointQueryParams,
  enabled = true
) {
  return useQuery<ImportEndpointListResponse>({
    queryKey: queryKeys.imports.endpoints(importId ?? "", params),
    queryFn: async () => {
      const { data } = await api.get<ImportEndpointListResponse>(
        `/spaces/${spaceId}/imports/${importId}/endpoints`,
        { params }
      );
      return data;
    },
    enabled: Boolean(importId) && enabled,
    // 预览会话有 TTL，且筛选条件变化频繁，不保留过期缓存
    staleTime: 0,
  });
}

/** 按用户选择提交导入，成功后刷新接口、环境与空间相关缓存。 */
export function useCommitImport(spaceId: string | number) {
  const queryClient = useQueryClient();

  return useMutation<
    ImportCommitResponse,
    Error,
    { importId: string; payload: ImportCommitRequest }
  >({
    mutationFn: async ({ importId, payload }) => {
      const { data } = await api.post<ImportCommitResponse>(
        `/spaces/${spaceId}/imports/${importId}/commit`,
        payload
      );
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.endpoints.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.environments.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.spaces.all });
      toast.success(
        `导入完成：新增 ${data.endpoints.created} 个接口、${data.environments.created} 个环境` +
          (data.endpoints.skipped + data.environments.skipped > 0
            ? `，跳过 ${data.endpoints.skipped + data.environments.skipped} 个已存在项`
            : "")
      );
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, "导入失败"));
    },
  });
}
