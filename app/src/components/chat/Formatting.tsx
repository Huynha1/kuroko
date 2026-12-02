// Formatting in the message box, as Teams does it: a toolbar of Markdown buttons over the
// text, and while it's on ↩ makes a new line (send with the button, or ⌘↩). Markdown typed
// by hand works either way; your message shows formatted once sent (UserBubble).

import { useState, type ReactNode } from "react";
import { Bold, Code, Heading, Italic, Link, List, ListOrdered, Quote, SquareCode, Strikethrough } from "lucide-react";
import { cn } from "@/lib/utils";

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

export type Format = "bold" | "italic" | "strike" | "code" | "link" | "heading" | "bullet" | "number" | "quote" | "codeblock";

const WRAP: Partial<Record<Format, string>> = { bold: "**", italic: "_", strike: "~~", code: "`" };
const PREFIX: Partial<Record<Format, string>> = { heading: "## ", bullet: "- ", quote: "> " };

/**
 * Replaces [start, end) with `text` and selects [selStart, selEnd) after. Goes through the
 * browser's own editing (insertText), so ⌘Z undoes it and the box's onChange runs.
 */
function replace(el: HTMLTextAreaElement, start: number, end: number, text: string, selStart: number, selEnd: number) {
  el.focus();
  el.setSelectionRange(start, end);
  if (!document.execCommand("insertText", false, text)) {
    el.setRangeText(text, start, end, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  el.setSelectionRange(selStart, selEnd);
}

/** Applies a format to the box's selection (or at the cursor); a second press takes it off. */
export function applyFormat(el: HTMLTextAreaElement, f: Format) {
  const v = el.value;
  const s = el.selectionStart;
  const e = el.selectionEnd;
  const sel = v.slice(s, e);

  const mark = WRAP[f];
  if (mark) {
    const n = mark.length;
    // Already wrapped, just outside or just inside the selection: unwrap.
    if (v.slice(s - n, s) === mark && v.slice(e, e + n) === mark) return replace(el, s - n, e + n, sel, s - n, e - n);
    if (sel.length >= 2 * n && sel.startsWith(mark) && sel.endsWith(mark)) {
      const inner = sel.slice(n, -n);
      return replace(el, s, e, inner, s, s + inner.length);
    }
    return replace(el, s, e, mark + sel + mark, s + n, e + n);
  }

  if (f === "link") {
    const label = sel || "link text";
    const text = `[${label}](https://)`;
    // With text selected, the URL is what's left to type; without, the label.
    return sel ? replace(el, s, e, text, s + label.length + 3, s + text.length - 1) : replace(el, s, e, text, s + 1, s + 1 + label.length);
  }

  if (f === "codeblock") {
    const before = s > 0 && v[s - 1] !== "\n" ? "\n" : "";
    const text = `${before}\`\`\`\n${sel}\n\`\`\``;
    const at = s + before.length + 4;
    return replace(el, s, e, text, at, at + sel.length);
  }

  // Line formats: every line the selection touches.
  const from = v.lastIndexOf("\n", s - 1) + 1;
  const nl = v.indexOf("\n", e === s ? e : e - 1);
  const to = nl < 0 ? v.length : nl;
  const lines = v.slice(from, to).split("\n");
  const pattern = f === "number" ? /^\d+\. / : new RegExp(`^${PREFIX[f]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  const on = lines.every((l) => pattern.test(l));
  const next = lines.map((l, i) => {
    // Lists and quotes swap for each other rather than stacking ("- > text").
    const bare = l.replace(/^(#{1,6} |[-*+] |\d+\. |> )/, "");
    if (on) return bare;
    return (f === "number" ? `${i + 1}. ` : PREFIX[f]) + bare;
  });
  const text = next.join("\n");
  const end = from + text.length;
  return replace(el, from, to, text, s === e ? end : from, end);
}

/**
 * ↩ inside a list or quote while formatting: the next line carries it on ("- ", "2. ", "> ").
 * On an empty item it ends the list instead. Returns false when the line isn't one.
 */
export function continueList(el: HTMLTextAreaElement): boolean {
  const v = el.value;
  const s = el.selectionStart;
  if (s !== el.selectionEnd) return false;
  const from = v.lastIndexOf("\n", s - 1) + 1;
  const line = v.slice(from, s);
  const m = /^(\s*)([-*+] |(\d+)\. |> )/.exec(line);
  if (!m) return false;
  if (line.length === m[0].length && (v[s] === undefined || v[s] === "\n")) {
    // An empty item: take the marker off and stop the list.
    replace(el, from, s, "", from, from);
    return true;
  }
  const marker = m[3] ? `${Number(m[3]) + 1}. ` : m[2];
  const text = `\n${m[1]}${marker}`;
  replace(el, s, s, text, s + text.length, s + text.length);
  return true;
}

/** ⌘B, ⌘I, ⌘⇧X, ⌘E, ⌘⇧K: the format a key press asks for, if any. */
export function formatForKey(e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; code: string }): Format | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  if (!e.shiftKey && e.code === "KeyB") return "bold";
  if (!e.shiftKey && e.code === "KeyI") return "italic";
  if (!e.shiftKey && e.code === "KeyE") return "code";
  if (e.shiftKey && e.code === "KeyX") return "strike";
  if (e.shiftKey && e.code === "KeyK") return "link";
  return null;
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

/** Whether a message uses Markdown worth showing formatted. */
export function looksLikeMarkdown(text: string): boolean {
  return /\*\*[^*\n]+\*\*|(^|[\s(])_[^_\n]+_(?=$|[\s.,!?)])|~~[^~\n]+~~|`[^`\n]+`|^```|^#{1,6} |^\s*[-*+] \S|^\s*\d+\. \S|^> |\[[^\]\n]+\]\([^)\s]+\)/m.test(text);
}

/**
 * A message's own line breaks, kept: Markdown would join lines that aren't a blank line
 * apart, but what you typed on its own line should show on its own line. Code fences untouched.
 */
export function keepLineBreaks(text: string): string {
  let fenced = false;
  return text
    .split("\n")
    .map((line, i, all) => {
      if (/^\s*```/.test(line)) fenced = !fenced;
      const next = all[i + 1];
      // Not where a block starts or ends (a heading, the next list item, a table row…):
      // there the break is already a break, and the "\" would show.
      const block = /^\s*(```|#{1,6} |[-*+] |\d+\. |> |\||---|\*\*\*)/;
      if (fenced || next === undefined || !line.trim() || !next.trim() || block.test(next) || /^\s*(```|#{1,6} |\|)/.test(line)) return line;
      return line + "\\";
    })
    .join("\n");
}
