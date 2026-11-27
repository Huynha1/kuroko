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
  errorSide = "right",
}: {
  open: () => Promise<unknown>;
  title?: string;
  label?: string;
  className?: string;
  /** Which edge the error lines up with (left where the button sits at the start of a narrow column). */
  errorSide?: "left" | "right";
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <span className={cn("relative flex shrink-0 items-center", className)}>
      {/* Below the button, so a narrow toolbar doesn't squeeze it. */}
      {error && (
        <span className={cn("absolute top-full z-50 mt-1 w-64 rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-normal text-red-400 shadow-md duration-150 animate-in fade-in-0", errorSide === "right" ? "right-0" : "left-0")}>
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
            setTimeout(() => setError(null), 6000);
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
