import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

/** A small copy button: copies `text` (or what `getText` returns) and shows a tick for a moment. */
export function CopyButton({
  text,
  getText,
  label = "Copy",
  className,
  onCopied,
}: {
  text?: string;
  getText?: () => string;
  label?: string;
  className?: string;
  /** After the text is on the clipboard. */
  onCopied?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={copied ? "Copied" : label}
      onClick={(e) => {
        e.stopPropagation();
        const value = text ?? getText?.() ?? "";
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          onCopied?.();
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className={cn(
        // Its own GPU layer: copy buttons fade in and out on hover, and WebKit could leave a
        // scrap of the hover background behind mid-fade (a stray rounded corner).
        "flex size-6 transform-gpu items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        className,
      )}
    >
      {/* Both icons stay put and cross-fade, so the tick eases out instead of vanishing. */}
      <span className="relative size-3.5">
        <Copy className={cn("absolute inset-0 size-3.5 transition-[opacity,scale] duration-300 ease-out", copied ? "scale-50 opacity-0" : "scale-100 opacity-100")} />
        <Check className={cn("absolute inset-0 size-3.5 text-emerald-400 transition-[opacity,scale] duration-300 ease-out", copied ? "scale-100 opacity-100" : "scale-50 opacity-0")} />
      </span>
    </button>
  );
}
