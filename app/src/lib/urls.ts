// Web links in plain text (your own messages): found so they can show as links.

export type TextPart = { text: string; url?: string };

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

/**
 * The text split into plain parts and links. A link ends before trailing punctuation
 * ("see https://example.com/a." or "(https://example.com/a)"), and a closing bracket stays
 * only if the link opened one, as in https://example.com/wiki/A_(b).
 */
export function splitUrls(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0];
    for (;;) {
      const trimmed = url.replace(/[.,;:!?*]+$/, "");
      const last = trimmed.slice(-1);
      const pair = last === ")" ? "(" : last === "]" ? "[" : last === "}" ? "{" : null;
      const unbalanced = pair !== null && trimmed.split(pair).length - 1 < trimmed.split(last).length - 1;
      const next = unbalanced ? trimmed.slice(0, -1) : trimmed;
      if (next === url) break;
      url = next;
    }
    if (!/^https?:\/\/[^/?#]+/i.test(url)) continue;
    const start = m.index!;
    if (start > at) parts.push({ text: text.slice(at, start) });
    parts.push({ text: url, url });
    at = start + url.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
