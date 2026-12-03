import { useRef, useState } from "react";
import { FileCode2, RefreshCw, Upload, Wrench } from "lucide-react";

import { Button } from "@/components/ui/button.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { PageHeader } from "@/components/layout/page-header.tsx";
import { EmptyState } from "@/components/shared/empty-state.tsx";
import { QueryErrorState } from "@/components/shared/query-error-state.tsx";
import { SpaceSelector } from "@/components/space/space-selector.tsx";
import { useImportSkill, useSkill, useSkills, useToggleSkill } from "@/hooks/use-skills.ts";
import { cn } from "@/lib/utils";

/**
 * 技能管理页：查看、启停与导入技能。
 *
 * 默认展示内置技能；选择空间后额外列出该空间的私有技能，同名时空间级覆盖内置。
 */
export default function SkillsPage() {
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [activeName, setActiveName] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useSkills(spaceId);
  const toggleSkill = useToggleSkill(spaceId);
  const importSkill = useImportSkill(spaceId);
  const { data: detail, isLoading: detailLoading } = useSkill(activeName, spaceId);

  const fileRef = useRef<HTMLInputElement>(null);
  const skills = data?.items ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="技能管理"
        description="技能是可复用的测试方法论：选中后其正文会注入 system prompt，声明的工具会收窄本轮可用工具。"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SpaceSelector
            value={spaceId}
            onChange={(id) => setSpaceId(String(id))}
            placeholder="仅内置技能"
          />
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => fileRef.current?.click()}
            disabled={importSkill.isPending}
          >
            <Upload className="h-3.5 w-3.5" />
            {importSkill.isPending ? "导入中…" : "导入技能包"}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) importSkill.mutate(file);
              event.target.value = "";
            }}
          />
        </div>
      </div>

      {isError ? (
        <QueryErrorState
          message="技能列表加载失败"
          action={
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              重试
            </Button>
          }
        />
      ) : isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-32 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : skills.length === 0 ? (
        <EmptyState
          title="还没有技能"
          description="内置技能应随代码分发在 backend/skills/ 下；也可以导入 zip 包。"
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {skills.map((skill) => {
            const active = activeName === skill.name;
            return (
              <Card
                key={`${skill.scope}:${skill.name}`}
                className={cn(
                  "cursor-pointer transition-colors",
                  active ? "border-accent/60 bg-surface-accent" : "hover:border-border-strong",
                  !skill.enabled && "opacity-60"
                )}
                onClick={() => setActiveName(skill.name)}
              >
                <CardHeader className="gap-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="truncate font-mono text-[13px]">{skill.name}</CardTitle>
                    <Badge variant="info" className="shrink-0">
                      {skill.scope === "builtin" ? "内置" : "空间"}
                    </Badge>
                  </div>
                </CardHeader>

                <CardContent className="space-y-2">
                  <p className="line-clamp-3 text-[12px] leading-5 text-muted-foreground">
                    {skill.description}
                  </p>

                  {skill.allowed_tools.length > 0 && (
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Wrench className="h-3 w-3" strokeWidth={1.75} />限{" "}
                      {skill.allowed_tools.length} 个工具
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <span className="tabular-nums text-[11px] text-muted-foreground">
                      v{skill.version || "—"}
                    </span>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleSkill.mutate({ name: skill.name, enabled: !skill.enabled });
                      }}
                      className={cn(
                        "inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-medium transition-colors",
                        skill.enabled
                          ? "bg-surface-success text-success hover:bg-surface-success/80"
                          : "bg-muted text-muted-foreground hover:bg-hover-strong"
                      )}
                    >
                      {skill.enabled ? "已启用" : "已禁用"}
                    </button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {activeName && (
        <Card>
          <CardHeader className="gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 font-mono text-[13px]">
                <FileCode2 className="h-3.5 w-3.5 text-muted-foreground" />
                {activeName}
                {detail?.when_to_use && (
                  <span className="truncate font-sans text-[12px] font-normal text-muted-foreground">
                    {detail.when_to_use}
                  </span>
                )}
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={() => setActiveName(null)}>
                关闭
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {detailLoading ? (
              <div className="h-24 animate-pulse rounded bg-muted" />
            ) : (
              <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border-subtle bg-muted p-3 font-mono text-[12px] leading-5 text-foreground">
                {detail?.body || "（无正文）"}
              </pre>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
