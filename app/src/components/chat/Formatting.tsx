// Formatting in the message box, as Teams does it: a toolbar of Markdown buttons over the
// text, and while it's on ↩ makes a new line (send with the button, or ⌘↩). Markdown typed
// by hand works either way; your message shows formatted once sent (UserBubble).

import { useState, type ReactNode } from "react";
import { Bold, Code, Heading, Italic, Link, List, ListOrdered, Quote, SquareCode, Strikethrough } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Format } from "@/lib/markdownText";

// The text side (what each format does to the text): lib/markdownText.ts.
export * from "@/lib/markdownText";

const KEY = "kuroko.composerFormatting";

/** Whether the formatting toolbar is on: remembered on this computer. */
export function useFormattingMode(): [boolean, () => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggle = () =>
    setOn((v) => {
      try {
        localStorage.setItem(KEY, v ? "0" : "1");
      } catch {
        /* not remembered */
      }
      return !v;
    });
  return [on, toggle];
}

const BUTTONS: { f: Format; icon: ReactNode; title: string }[][] = [
  [
    { f: "bold", icon: <Bold />, title: "Bold (⌘B)" },
    { f: "italic", icon: <Italic />, title: "Italic (⌘I)" },
    { f: "strike", icon: <Strikethrough />, title: "Strikethrough (⌘⇧X)" },
    { f: "heading", icon: <Heading />, title: "Heading" },
  ],
  [
    { f: "bullet", icon: <List />, title: "Bulleted list" },
    { f: "number", icon: <ListOrdered />, title: "Numbered list" },
    { f: "quote", icon: <Quote />, title: "Quote" },
  ],
  [
    { f: "link", icon: <Link />, title: "Link (⌘⇧K)" },
    { f: "code", icon: <Code />, title: "Inline code (⌘E)" },
    { f: "codeblock", icon: <SquareCode />, title: "Code block" },
  ],
];

/** The toolbar across the top of the message box. */
export function FormatBar({ onFormat, disabled }: { onFormat: (f: Format) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-0.5 border-b border-input/70 px-1.5 py-1 duration-150 animate-in fade-in-0 slide-in-from-bottom-1">
      {BUTTONS.map((group, i) => (
        <div key={i} className={cn("flex items-center gap-0.5", i > 0 && "ml-1 border-l border-input/70 pl-1")}>
          {group.map((b) => (
            <button
              key={b.f}
              type="button"
              title={b.title}
              disabled={disabled}
              // Keep the box's selection: a button press would otherwise take focus first.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onFormat(b.f)}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&_svg]:size-3.5"
            >
              {b.icon}
            </button>
          ))}
        </div>
      ))}
      <span className="ml-auto truncate pr-1 text-[11px] text-muted-foreground">↩ new line · ⌘↩ send</span>
    </div>
  );
}
