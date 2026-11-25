import { useState } from "react";
import { ArrowUp, Check, GitBranch, ShieldAlert, SquareTerminal, Wrench, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { StatusDot, statusLabel } from "@/components/StatusBadge";
import type { ChatItem, Task } from "@/types";

interface Props {
  task: Task | null;
  items: ChatItem[];
  terminalOpen: boolean;
  onToggleTerminal: () => void;
}

export function ChatPane({ task, items, terminalOpen, onToggleTerminal }: Props) {
  const [draft, setDraft] = useState("");

  if (!task) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Select a task from the sidebar
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
        <StatusDot status={task.status} />
        <h1 className="max-w-[40%] shrink-0 truncate text-sm font-medium">
          {task.title}
        </h1>
        <Badge variant="outline" className="min-w-0 shrink gap-1 font-mono text-[11px]">
          <GitBranch className="size-3 shrink-0" />
          <span className="truncate">{task.branch}</span>
        </Badge>
        <span className="shrink-0 text-xs text-muted-foreground">{statusLabel(task.status)}</span>
        <div className="flex-1" />
        <Button
          variant={terminalOpen ? "secondary" : "ghost"}
          size="sm"
          className="h-7 shrink-0 gap-1.5 text-xs"
          onClick={onToggleTerminal}
          title="Toggle terminal (⌘J)"
        >
          <SquareTerminal className="size-3.5" />
          Terminal
        </Button>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-3xl space-y-3 p-4">
          {items.length === 0 && (
            <p className="py-12 text-center text-sm text-muted-foreground">No messages yet.</p>
          )}
          {items.map((item) => (
            <ChatRow key={item.id} item={item} />
          ))}
        </div>
      </ScrollArea>

      <div className="shrink-0 border-t p-3">
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Message the agent… (wired up in Phase 4)"
            className="max-h-48 min-h-10 resize-none"
            rows={1}
          />
          <Button size="icon" disabled={!draft.trim()} title="Send">
            <ArrowUp className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function ChatRow({ item }: { item: ChatItem }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">
          {item.text}
        </div>
      );
    case "assistant":
      return <div className="text-sm leading-relaxed whitespace-pre-wrap">{item.text}</div>;
    case "tool":
      return (
        <div className="rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs">
          <div className="flex items-center gap-2">
            <Wrench className="size-3.5 text-muted-foreground" />
            <span className="font-semibold">{item.name}</span>
            <span className="truncate text-muted-foreground">{item.summary}</span>
          </div>
          {item.result && (
            <div className={item.isError ? "mt-1 text-red-500" : "mt-1 text-muted-foreground"}>↳ {item.result}</div>
          )}
        </div>
      );
    case "approval":
      return (
        <div className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <ShieldAlert className="size-4 text-amber-500" />
            Permission requested: {item.tool}
          </div>
          <pre className="mt-1.5 overflow-x-auto rounded bg-background/60 px-2 py-1 font-mono text-xs">{item.detail}</pre>
          <div className="mt-2 flex gap-2">
            <Button size="sm" className="h-7 gap-1 text-xs" disabled>
              <Check className="size-3.5" /> Allow
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled>
              Always allow
            </Button>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" disabled>
              <X className="size-3.5" /> Deny
            </Button>
          </div>
        </div>
      );
    case "result":
      return <div className="text-center text-xs text-muted-foreground">— {item.summary} —</div>;
  }
}
