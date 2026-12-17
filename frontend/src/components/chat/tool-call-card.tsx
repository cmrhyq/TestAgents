import { useState } from "react";
import { AlertTriangle, Check, ChevronRight, Loader2, Terminal } from "lucide-react";

import { cn } from "@/lib/utils";
import type { ToolCallRecord } from "@/hooks/use-chat.ts";

/**
 * 工具调用卡片：可展开查看入参、结果与错误。
 *
 * 入参与返回内容默认折叠，展开后完整展示，便于核对调用过程。
 */
export function ToolCallCard({ call }: { call: ToolCallRecord }) {
  const [open, setOpen] = useState(false);

  const statusIcon =
    call.status === "running" ? (
      <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
    ) : call.status === "ok" ? (
      <Check className="h-3.5 w-3.5 text-success" />
    ) : (
      <AlertTriangle className="h-3.5 w-3.5 text-destructive" />
    );

  const duration = call.status === "running" ? "" : ` · ${call.durationMs}ms`;

  return (
    <div className="rounded-md border border-border-subtle bg-card">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 rounded-md"
      >
        <ChevronRight
          className={cn(
            "h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-90"
          )}
        />
        <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate font-mono text-[12px] font-medium text-foreground">
          {call.name}
        </span>
        <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">
          {duration}
        </span>
        {statusIcon}
      </button>

      {open && (
        <div className="space-y-2 border-t border-border-subtle px-2.5 py-2">
          <div>
            <div className="mb-1 text-[11px] font-medium text-muted-foreground">参数</div>
            <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-[11px] leading-4 text-foreground">
              {call.args && Object.keys(call.args).length > 0
                ? JSON.stringify(call.args, null, 2)
                : "（无参数）"}
            </pre>
          </div>

          {call.status !== "running" && (
            <div>
              <div className="mb-1 text-[11px] font-medium text-muted-foreground">
                {call.status === "ok" ? "结果" : "错误"}
              </div>
              <pre
                className={cn(
                  "max-h-60 overflow-auto rounded-md p-2 font-mono text-[11px] leading-4 whitespace-pre-wrap break-words",
                  call.status === "ok"
                    ? "bg-muted text-foreground"
                    : "bg-surface-destructive text-destructive"
                )}
              >
                {call.content || "（空）"}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 一组工具调用（按发生顺序）。 */
export function ToolCallList({ calls }: { calls: ToolCallRecord[] }) {
  if (calls.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium text-muted-foreground">工具调用 · {calls.length}</div>
      {calls.map((call) => (
        <ToolCallCard key={call.id} call={call} />
      ))}
    </div>
  );
}
