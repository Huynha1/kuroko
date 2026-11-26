import { SquareTerminal } from "lucide-react";
import { attachCommand } from "@/lib/daemon";
import type { Task } from "@/types";

// Placeholder. Phase 3 replaces the body with xterm.js attached to the task's
// tmux session through a Rust PTY (portable-pty).
export function TerminalDrawer({ task }: { task: Task | null }) {
  return (
    <div className="flex h-full flex-col bg-zinc-950 text-zinc-300">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-zinc-800 px-3 text-xs">
        <SquareTerminal className="size-3.5" />
        <span className="font-medium">Terminal</span>
        {task && <span className="font-mono text-zinc-500">tmux: {task.tmuxSession}</span>}
      </div>
      <div className="flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed">
        {task ? (
          <>
            <div className="text-zinc-400">The terminal is live in the background (in the task folder). Attach from any terminal app:</div>
            <div className="mt-1 select-all text-zinc-200">$ {attachCommand(task)}</div>
            <div className="mt-3 text-zinc-600">Embedded xterm.js terminal arrives in Phase 3.</div>
          </>
        ) : (
          <div className="text-zinc-600">No task selected.</div>
        )}
      </div>
    </div>
  );
}
