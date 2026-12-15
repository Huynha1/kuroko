import { useState } from "react";
import { Check, CircleAlert, Tag } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { daemon, errorText } from "@/lib/daemon";
import { LABELS, LABEL_ORDER } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { Task, TaskLabel } from "@/types";

/**
 * Changing a task's label in one click: a list of labels (and urgency). Opened by the tag
 * button at the right of a sidebar task row (shown on hover, and while its list is open), or
 * by `children` when given, such as the task's label pill.
 */
export function LabelQuickPicker({
  task,
  onError,
  className,
  children,
}: {
  task: Task;
  onError: (message: string) => void;
  className?: string;
  children?: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);

  const pick = (label: TaskLabel | null) => {
    setOpen(false);
    if (label === task.label) return;
    daemon.setTaskLabel(task.id, label).catch((err) => onError(errorText(err)));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {children ?? (
        <button
          title="Label and urgency"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "flex size-6 items-center justify-center rounded-md bg-sidebar-accent text-muted-foreground transition-[opacity,color] duration-150 hover:text-foreground",
            open ? "opacity-100" : "opacity-0 group-hover/task:opacity-100 focus-visible:opacity-100",
            className,
          )}
        >
          <Tag className="size-3.5" />
        </button>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" side="right" className="w-40 gap-0 p-1" sideOffset={6}>
        <Option selected={!task.label} onClick={() => pick(null)}>
          <span className="size-2 rounded-full border border-muted-foreground/50" />
          <span className="text-muted-foreground">No label</span>
        </Option>
        {LABEL_ORDER.map((l) => (
          <Option key={l} selected={task.label === l} onClick={() => pick(l)}>
            <span className={cn("size-2 rounded-full", LABELS[l].dot)} />
            {LABELS[l].text}
          </Option>
        ))}
        <div className="-mx-1 my-1 h-px bg-border" />
        <Option
          selected={task.urgent}
          onClick={() => {
            setOpen(false);
            daemon.setTaskUrgent(task.id, !task.urgent).catch((err) => onError(errorText(err)));
          }}
        >
          <CircleAlert className="size-3.5 text-red-500" />
          Urgent
        </Option>
      </PopoverContent>
    </Popover>
  );
}

function Option({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-accent"
    >
      {children}
      <Check className={cn("ml-auto size-3.5", selected ? "opacity-100" : "opacity-0")} />
    </button>
  );
}
