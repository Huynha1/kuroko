import { cn } from "@/lib/utils";

/** A reply you haven't seen yet (lib/unread.ts): a glowing blue dot, like an unread message. */
export function UnreadDot({ className }: { className?: string }) {
  return (
    <span className={cn("flex size-3.5 shrink-0 items-center justify-center", className)} title="New reply you haven't seen">
      <span className="relative flex size-2">
        {/* A few pulses as it arrives, so a reply catches the eye in a long list; then it rests. */}
        <span className="absolute inset-0 animate-ping rounded-full bg-sky-400/70 [animation-iteration-count:3]" />
        <span className="relative size-2 rounded-full bg-sky-400 shadow-[0_0_6px_1px] shadow-sky-400/60 duration-300 animate-in zoom-in-50" />
      </span>
    </span>
  );
}
