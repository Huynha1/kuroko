import { cn } from "@/lib/utils";

/**
 * A tab in a pane's tab bar (the workspace's panes and the side panel): the
 * selected one sits on the pane's background, with an accent bar that grows
 * from the centre while its pane has focus (`is-focused` on the `group/tabset`).
 */
export function tabClass(selected: boolean, extra?: string): string {
  return cn(
    extra,
    "group relative flex h-full max-w-52 shrink-0 cursor-default items-center gap-1.5 border-r px-3 text-xs transition-colors duration-200 select-none",
    selected
      ? "bg-background text-muted-foreground group-[.is-focused]/tabset:text-foreground group-[.is-collapsed]/tabset:bg-transparent " +
          "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:origin-center before:scale-x-0 before:bg-sky-500 " +
          "before:transition-transform before:duration-200 before:ease-out group-[.is-focused]/tabset:before:scale-x-100"
      : "text-muted-foreground/70 hover:text-foreground",
  );
}

/** A small square icon button in a tab bar's toolbar. */
export const TOOLBAR_BUTTON =
  "flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";
