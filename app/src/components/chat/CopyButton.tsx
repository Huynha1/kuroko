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
        copied && "text-emerald-400 hover:text-emerald-400",
        className,
      )}
    >
      {copied ? <Check className="size-3.5 duration-150 animate-in zoom-in-50" /> : <Copy className="size-3.5" />}
    </button>
  );
}
