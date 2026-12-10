import { useState } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { EmptyState } from "@/components/shared/empty-state.tsx";
import { QueryErrorState } from "@/components/shared/query-error-state.tsx";
import { MemoriesFormDialog } from "@/components/endpoint/memories-form-dialog.tsx";
import { useDeleteMemory, useMemories } from "@/hooks/use-memories.ts";
import { MEMORY_CATEGORY_LABELS, type MemoryCategory, type SpaceMemory } from "@/lib/types";

const CATEGORIES = Object.entries(MEMORY_CATEGORY_LABELS) as [MemoryCategory, string][];

/**
 * 记忆 tab：按空间隔离的跨会话记忆。
 *
 * 记忆会注入 system prompt，因此每条需独立成立；标题必填，作为注入时的要点行。
 */
export function MemoriesTab({ spaceId }: { spaceId: string }) {
  const [category, setCategory] = useState<string | undefined>(undefined);
  const { data, isLoading, isError, refetch } = useMemories(spaceId, category);
  const deleteMemory = useDeleteMemory(spaceId);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingMemory, setEditingMemory] = useState<SpaceMemory | null>(null);

  const memories = data?.items ?? [];

  const openCreate = () => {
    setEditingMemory(null);
    setDialogOpen(true);
  };

  const openEdit = (memory: SpaceMemory) => {
    setEditingMemory(memory);
    setDialogOpen(true);
  };

  const handleDialogOpenChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open) setEditingMemory(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCategory(undefined)}
            className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
              category === undefined
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            全部
          </button>
          {CATEGORIES.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setCategory(value)}
              className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                category === value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-muted-foreground hover:bg-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            新增记忆
          </Button>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
        </div>
      </div>

      {isError ? (
        <QueryErrorState
          message="记忆加载失败"
          action={
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              重试
            </Button>
          }
        />
      ) : isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-[3px] bg-muted" />
          ))}
        </div>
      ) : memories.length === 0 ? (
        <EmptyState
          title="还没有记忆"
          description="Agent 在执行过程中会自己记录结论，你也可以手动补充。"
          action={
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" />
              新增记忆
            </Button>
          }
        />
      ) : (
        <ul className="space-y-2">
          {memories.map((memory) => (
            <li
              key={memory.id}
              className="group rounded-[3px] border border-border px-3 py-2.5 transition-colors hover:border-primary/40"
            >
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{memory.title}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {memory.category_label}
                    </Badge>
                    {memory.tags.map((tag) => (
                      <span key={tag} className="font-mono text-[10px] text-muted-foreground/70">
                        #{tag}
                      </span>
                    ))}
                  </div>
                  {memory.content && (
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
                      {memory.content}
                    </p>
                  )}
                  <span className="mt-1 block font-mono text-[10px] text-muted-foreground/60">
                    {memory.updated_at.slice(0, 16).replace("T", " ")}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <button
                    type="button"
                    onClick={() => openEdit(memory)}
                    className="rounded-sm px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    aria-label="删除记忆"
                    onClick={() => deleteMemory.mutate(memory.id)}
                    className="rounded-sm p-1 text-muted-foreground transition-colors hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <MemoriesFormDialog
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        spaceId={spaceId}
        memory={editingMemory}
      />
    </div>
  );
}
