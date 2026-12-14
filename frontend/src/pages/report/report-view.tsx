import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";

import { useReportDetail } from "@/hooks/use-reports.ts";
import { Button } from "@/components/ui/button.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { QueryErrorState } from "@/components/shared/query-error-state.tsx";
import { ReportDocument } from "@/components/report/report-document.tsx";
import { DownloadReportButton } from "@/components/report/download-report-button.tsx";
import { cn } from "@/lib/utils";

/**
 * 报告详情页：只负责取数、加载态与页头操作。
 *
 * 正文由 `ReportDocument` 渲染——导出 HTML 用的是同一棵组件树，
 * 页面不再自己拼一套结构，否则两边必然越走越远。
 */
export default function ReportViewPage() {
  const { runId: runIdParam } = useParams<{ runId: string }>();
  const navigate = useNavigate();
  const runId = runIdParam || "";

  const { data, isLoading, isError, isFetching, refetch } = useReportDetail(runId);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-7 w-64" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-[74px] rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-lg" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="flex flex-col gap-4">
        <Button variant="ghost" size="sm" className="self-start" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-3.5 w-3.5" />
          返回
        </Button>
        <QueryErrorState
          message="加载报告详情失败"
          action={
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              重试
            </Button>
          }
        />
      </div>
    );
  }

  // 页头操作里三处都用同一个 run id，单独取一次避免字符串散落
  const runIdForActions = String(data.run.id);

  return (
    <ReportDocument
      detail={data}
      mode="live"
      actions={
        <>
          <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-3.5 w-3.5" />
            返回
          </Button>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
            刷新
          </Button>
          <Button variant="outline" size="sm" onClick={() => navigate(`/runs/${runIdForActions}`)}>
            <ExternalLink className="h-3.5 w-3.5" />
            执行记录
          </Button>
          <DownloadReportButton runId={runIdForActions} />
        </>
      }
    />
  );
}
