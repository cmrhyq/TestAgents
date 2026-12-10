import type { ReactNode } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

import { useCreateMemory, useUpdateMemory } from "@/hooks/use-memories";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { MEMORY_CATEGORY_LABELS, type MemoryCategory, type SpaceMemory } from "@/lib/types";

interface MemoriesFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spaceId: string | number;
  /** 有值时进入编辑模式，否则为新建。 */
  memory?: SpaceMemory | null;
}

interface MemoriesFormContentProps {
  spaceId: string | number;
  memory?: SpaceMemory | null;
  onClose: () => void;
}

const MEMORY_CATEGORIES = Object.keys(MEMORY_CATEGORY_LABELS) as MemoryCategory[];

const memorySchema = z.object({
  title: z.string().trim().min(1, "请输入要点标题").max(200, "标题不能超过 200 字"),
  content: z.string(),
  category: z.enum(["fact", "decision", "preference", "issue", "glossary"]),
});

type MemoryFormValues = z.infer<typeof memorySchema>;

interface FormFieldProps {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}

/** 统一字段容器：标签、错误与说明共用一套间距。 */
function FormField({ id, label, required, error, hint, children, className }: FormFieldProps) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="flex items-baseline gap-1 text-sm font-medium">
        {label}
        {required && (
          <span className="text-destructive" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[11px] text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function MemoriesFormContent({ spaceId, memory, onClose }: MemoriesFormContentProps) {
  const isEdit = !!memory;
  const createMemory = useCreateMemory(spaceId);
  const updateMemory = useUpdateMemory(spaceId);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<MemoryFormValues>({
    resolver: zodResolver(memorySchema),
    defaultValues: {
      title: memory?.title ?? "",
      content: memory?.content ?? "",
      category: (memory?.category as MemoryCategory) ?? "fact",
    },
  });

  const category = watch("category");
  const isPending = createMemory.isPending || updateMemory.isPending;
  const hasErrors = Object.keys(errors).length > 0;

  const onSubmit = handleSubmit((values) => {
    const payload = {
      title: values.title.trim(),
      content: values.content.trim(),
      category: values.category,
    };

    if (isEdit && memory) {
      updateMemory.mutate(
        { id: memory.id, payload },
        {
          onSuccess: () => onClose(),
        }
      );
      return;
    }

    createMemory.mutate(payload, {
      onSuccess: () => onClose(),
    });
  });

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <FormField
          id="memory-title"
          label="要点标题"
          required
          error={errors.title?.message}
          hint="标题会作为注入 prompt 时的要点行，一条记忆只写一个结论"
        >
          <Input
            id="memory-title"
            placeholder="例如：鉴权方式"
            aria-invalid={!!errors.title}
            {...register("title")}
          />
        </FormField>

        <FormField id="memory-category" label="分类" error={errors.category?.message}>
          <Select
            value={category}
            onValueChange={(value) =>
              setValue("category", value as MemoryCategory, { shouldValidate: true })
            }
          >
            <SelectTrigger id="memory-category">
              <SelectValue placeholder="选择分类" />
            </SelectTrigger>
            <SelectContent>
              {MEMORY_CATEGORIES.map((value) => (
                <SelectItem key={value} value={value}>
                  {MEMORY_CATEGORY_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        <FormField
          id="memory-content"
          label="内容"
          error={errors.content?.message}
          hint="内容会原样注入 prompt，写清结论即可，不必复述对话过程"
        >
          <Textarea
            id="memory-content"
            rows={6}
            placeholder="例如：登录接口使用 Bearer Token，token 从 /api/v1/login 获取"
            aria-invalid={!!errors.content}
            {...register("content")}
          />
        </FormField>
      </div>

      <DialogFooter className="shrink-0 items-center gap-2 border-t border-border px-6 py-3 sm:space-x-0">
        {hasErrors && <p className="mr-auto text-xs text-destructive">请检查未完成的字段</p>}
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="submit" disabled={isPending}>
          {isPending ? "保存中…" : isEdit ? "更新" : "创建"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 记忆表单弹窗：新建与编辑复用，字段与空间记忆 tab 的新增表单一致。 */
export function MemoriesFormDialog({
  open,
  onOpenChange,
  spaceId,
  memory,
}: MemoriesFormDialogProps) {
  const isEdit = !!memory;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 border-b border-border px-6 py-4">
          <DialogTitle>{isEdit ? "编辑记忆" : "新增记忆"}</DialogTitle>
          <DialogDescription>
            {isEdit ? "更新记忆的标题、分类与内容。" : "添加一条会注入 system prompt 的长期记忆。"}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <MemoriesFormContent
            key={memory?.id ?? "new"}
            spaceId={spaceId}
            memory={memory}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
