import { useState } from "react";
import { SquareArrowOutUpRight } from "lucide-react";
import { errorText } from "@/lib/daemon";
import { TOOLBAR_BUTTON } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";

/**
 * "Open in VS Code": a file (at a line), a folder or a repo. If VS Code can't be
 * found, the reason shows beside the button for a few seconds.
 */
export function EditorButton({ open, title = "Open in VS Code", className }: { open: () => Promise<unknown>; title?: string; className?: string }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <span className={cn("flex shrink-0 items-center gap-1", className)}>
      {error && <span className="max-w-56 truncate text-[11px] text-red-400 duration-150 animate-in fade-in-0" title={error}>{error}</span>}
      <button
        className={TOOLBAR_BUTTON}
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          setError(null);
          void open().catch((err) => {
            setError(errorText(err));
            setTimeout(() => setError(null), 4000);
          });
        }}
      >
        <SquareArrowOutUpRight className="size-3.5" />
      </button>
    </span>
  );
}
