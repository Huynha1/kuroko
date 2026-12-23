import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { CopyButton } from "@/components/chat/CopyButton";
import { cn } from "@/lib/utils";

/**
 * What a copy button copies, made visible: pointing at the button (or tabbing to it)
 * lights up its target, and copying flashes a fading blue outline round it, the same
 * as a pane gaining focus (index.css, .copied-flash). Used by quotes, code blocks and
 * whole replies, so copying looks the same everywhere.
 *
 * The target's wrapper needs `relative` (the outline is placed inside it); put
 * `aimProps` on the element around the copy button and pass `onCopied` to it.
 */
export function useCopyFeedback(
  /** Where the outline sits around the wrapper: a little outside it by default. */
  inset = "-inset-x-2 -inset-y-1.5",
): {
  aiming: boolean;
  aimProps: { onMouseEnter: () => void; onMouseLeave: () => void; onFocus: () => void; onBlur: () => void };
  onCopied: () => void;
  flash: ReactNode;
  /** For a target with its own border, which pulses instead of getting an outline. */
  pulse: string;
  /** For a target without a border (a bubble, a path, a link): a soft blue edge while
      aiming, which pulses on copy. Put it on the target's className. */
  edge: string;
} {
  const [aiming, setAiming] = useState(false);
  const [flashes, setFlashes] = useState(0);
  return {
    aiming,
    aimProps: {
      onMouseEnter: () => setAiming(true),
      onMouseLeave: () => setAiming(false),
      onFocus: () => setAiming(true),
      onBlur: () => setAiming(false),
    },
    onCopied: () => setFlashes((n) => n + 1),
    // Two identical animations, alternated: switching name restarts it on each copy.
    pulse: flashes === 0 ? "" : flashes % 2 ? "copied-pulse-a" : "copied-pulse-b",
    edge: [
      "transition-shadow duration-200",
      aiming ? "ring-1 ring-sky-500/60" : "",
      flashes === 0 ? "" : flashes % 2 ? "copied-pulse-a" : "copied-pulse-b",
    ].join(" "),
    flash:
      flashes > 0 ? (
        <div key={flashes} className={`copied-flash pointer-events-none absolute rounded-lg border border-sky-500/70 ${inset}`} />
      ) : null,
  };
}

/**
 * "Copied", for a moment by the pointer: for text that's clicked to copy it, with no button to
 * turn into a tick. Drawn over the whole app, so nothing cuts it off or moves for it.
 */
export function useCopiedNote(): { show: (at: { clientX: number; clientY: number }, ok?: boolean) => void; note: ReactNode } {
  const [note, setNote] = useState<{ n: number; x: number; y: number; ok: boolean } | null>(null);
  return {
    show: (at, ok = true) => setNote((was) => ({ n: (was?.n ?? 0) + 1, x: at.clientX, y: at.clientY, ok })),
    note:
      note &&
      createPortal(
        <div
          key={note.n}
          role="status"
          // Above the pointer (below it at the window's very top), and never off its sides.
          style={{ left: Math.max(56, Math.min(window.innerWidth - 56, note.x)), top: note.y < 48 ? note.y + 24 : note.y - 40 }}
          className="copied-note pointer-events-none fixed z-[100] flex items-center gap-1.5 rounded-md border bg-popover px-2.5 py-1 text-xs font-medium whitespace-nowrap text-popover-foreground shadow-lg"
          onAnimationEnd={() => setNote(null)}
        >
          {note.ok ? <Check className="size-3.5 text-emerald-400" /> : <X className="size-3.5 text-red-400" />}
          {note.ok ? "Copied" : "Couldn't copy"}
        </div>,
        document.body,
      ),
  };
}

/**
 * A short piece of text (a command, a path, a link) and the copy button beside it:
 * pointing at the button edges the text in blue, copying makes the edge pulse.
 */
export function CopyText({
  text,
  label,
  children,
  className,
  buttonClassName,
}: {
  text: string;
  label?: string;
  children: ReactNode;
  className?: string;
  buttonClassName?: string;
}) {
  const copy = useCopyFeedback();
  return (
    <>
      <span className={cn("min-w-0 truncate rounded px-1 -mx-1", copy.edge, className)}>{children}</span>
      <span {...copy.aimProps} className="flex shrink-0">
        <CopyButton text={text} label={label} onCopied={copy.onCopied} className={buttonClassName} />
      </span>
    </>
  );
}
