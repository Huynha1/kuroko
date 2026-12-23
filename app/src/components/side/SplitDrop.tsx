// Where a tab dragged over the side panel's content can go: a split below or beside (one or the
// other, a panel has one split), or the main pane. Used for the panel's own tabs and for a
// terminal dragged in from under the chat.

import type { PanelState, SplitDir } from "@/lib/sidePanel";

export type SplitZone = "main" | SplitDir;

/**
 * The place under the pointer (null: not over the content). The lower part splits below, the
 * right of what's above it splits beside. Over a split's second pane it's always that pane.
 */
export function splitZone(x: number, y: number, box: DOMRect | undefined, split: PanelState["split"]): SplitZone | null {
  if (!box?.width || x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
  const across = (x - box.left) / box.width;
  const down = (y - box.top) / box.height;
  if (split) {
    const line = split.size / 100;
    if (split.dir === "down" ? down > line : across > line) return split.dir;
    // The other way round: only well over to that side.
    if (split.dir === "down") return across > 0.65 ? "right" : "main";
    return down > 0.65 ? "down" : "main";
  }
  return down > 0.55 ? "down" : across > 0.5 ? "right" : "main";
}

/** The places, drawn over the content while dragging: the one it would go to lights up. */
export function SplitZones({
  zone,
  split,
  mainLabel,
  fills = false,
}: {
  zone: SplitZone | null;
  split: PanelState["split"];
  mainLabel: string | null;
  /** The split pane's own tab: the main pane's place closes the split and gives it the panel. */
  fills?: boolean;
}) {
  // Where it already is: nothing to light up.
  const lit = (zone === "main" && !mainLabel) || (fills && zone === split?.dir) ? null : zone;
  const dir = zone && zone !== "main" ? zone : split?.dir;
  const at = split && split.dir === dir ? split.size : 50;
  const box: React.CSSProperties =
    lit === "down" ? { inset: 0, top: `${at}%` } : lit === "right" ? { inset: 0, left: `${at}%` } : split && !fills ? { inset: 0, ...(split.dir === "down" ? { bottom: `${100 - at}%` } : { right: `${100 - at}%` }) } : { inset: 0 };
  const label = lit === "main" ? mainLabel : lit === "down" ? (split?.dir === "down" ? "Show below" : "Split below") : split?.dir === "right" ? "Show beside" : "Split beside";
  return (
    <div data-covers-app className="pointer-events-none absolute inset-0 z-40 bg-background/40 duration-150 animate-in fade-in-0">
      {lit && (
        <div className="absolute p-1 transition-all duration-150 ease-out" style={box}>
          <div className="flex size-full items-center justify-center rounded-xl border-2 border-dashed border-sky-500/80 bg-sky-500/20 text-sm text-sky-100">
            <span className="rounded-md bg-background/80 px-2 py-0.5">{label}</span>
          </div>
        </div>
      )}
      {(!lit || (lit === "main" && !split)) && (
        <div className="absolute inset-x-0 bottom-4 flex justify-center px-2">
          <span className="rounded-md border bg-popover px-2.5 py-1 text-center text-xs text-muted-foreground shadow-md">{fills ? "Drag to the other half to fill the panel" : "Drag down to split below, or right to split beside"}</span>
        </div>
      )}
    </div>
  );
}
