import { useState } from "react";
import { errorText } from "@/lib/daemon";
import { TOOLBAR_BUTTON } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";

/** VS Code's mark (simplified), in its blue. */
export function VSCodeMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-3.5 shrink-0", className)}>
      <path
        fill="#2F9BF0"
        fillRule="evenodd"
        d="M17.2 1.6 22 3.9v16.2l-4.8 2.3-9.1-8.3-4.2 3.2L2 16.4V7.6l1.9-.9 4.2 3.2zM17.4 7.2 11.6 12l5.8 4.8zM4.2 9.4v5.2L6.9 12z"
      />
    </svg>
  );
}

/**
 * "Open in VS Code": a file (at a line), a folder or a repo. `label` shows the
 * name beside the mark (headers); without it, just the mark (toolbars, rows).
 * If VS Code can't be found, the reason shows beside it for a few seconds.
 */
export function EditorButton({
  open,
  title = "Open in VS Code",
  label,
  className,
}: {
  open: () => Promise<unknown>;
  title?: string;
  label?: string;
  className?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <span className={cn("flex shrink-0 items-center gap-1", className)}>
      {error && (
        <span className="max-w-56 truncate text-[11px] text-red-400 duration-150 animate-in fade-in-0" title={error}>
          {error}
        </span>
      )}
      <button
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          setError(null);
          void open().catch((err) => {
            setError(errorText(err));
            setTimeout(() => setError(null), 4000);
          });
        }}
        className={
          label
            ? "flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-sky-500/10 hover:text-sky-300"
            : TOOLBAR_BUTTON
        }
      >
        <VSCodeMark />
        {label}
      </button>
    </span>
  );
}
