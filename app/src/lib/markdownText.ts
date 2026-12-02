// What the message box's formatting does to its text (Markdown in, Markdown out), kept
// apart from the toolbar (components/chat/Formatting.tsx) so it can be tested on its own.

export type Format = "bold" | "italic" | "strike" | "code" | "link" | "heading" | "bullet" | "number" | "quote" | "codeblock";

const WRAP: Partial<Record<Format, string>> = { bold: "**", italic: "_", strike: "~~", code: "`" };
const PREFIX: Partial<Record<Format, string>> = { heading: "## ", bullet: "- ", quote: "> " };

/** What the formats work on: the message box's text and selection (MarkdownEditor). */
export interface TextTarget {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  /** Replaces [start, end) with `text`, then selects [selStart, selEnd); one undo step. */
  replace: (start: number, end: number, text: string, selStart: number, selEnd: number) => void;
}

const replace = (el: TextTarget, start: number, end: number, text: string, selStart: number, selEnd: number) =>
  el.replace(start, end, text, selStart, selEnd);

/** Applies a format to the box's selection (or at the cursor); a second press takes it off. */
export function applyFormat(el: TextTarget, f: Format) {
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
export function continueList(el: TextTarget): boolean {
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
