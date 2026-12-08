// Links to Markdown notes, opened in the side panel's note tab (DocView) rather than a
// browser: obsidian://open links, and file:// URLs or paths to .md files.

/** A link to a note the side panel can show. Other obsidian:// actions (search, new) go to Obsidian. */
export function isDocUrl(url: string | undefined | null): boolean {
  const u = (url ?? "").trim();
  if (/^obsidian:\/\/open\?/i.test(u)) return true;
  let path = u.replace(/^file:\/\//i, "").split("#")[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // a stray %: as written
  }
  return /^(~\/|\/)/.test(path) && /\.md$/i.test(path);
}

/** A file's path as a link Markdown keeps (spaces and brackets escaped). */
export const fileLink = (path: string) => `<file://${encodeURI(path)}>`;

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

/**
 * A note's Markdown as the chat's renderer understands it: the front matter
 * (properties) left off, [[wikilinks]] made into links to their files (plain text when
 * the file isn't there), and ![[image.png]] embeds into images. Code is left alone.
 */
export function noteMarkdown(content: string, links: Record<string, string | null>): string {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  // Odd pieces are fenced code blocks: wikilinks in them stay as written.
  return body
    .split(/(^```[\s\S]*?^```)/m)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/(!?)\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/g, (_, bang: string, target: string, alias?: string) => {
            const path = links[target] ?? null;
            const text = (alias ?? target.split("#")[0].split("/").pop() ?? target).trim() || target;
            if (bang && path && IMAGE.test(path)) return `![${text}](${fileLink(path)})`;
            if (!path) return text;
            return `[${text}](${fileLink(path)})`;
          }),
    )
    .join("");
}

/** obsidian:// link that opens a note in Obsidian itself. */
export const obsidianUrl = (path: string) => `obsidian://open?path=${encodeURIComponent(path)}`;

/** A link to a file that isn't a note: file://… (any file but .md), or `file:` + a path relative to the task. */
export const isFileLink = (url: string | undefined | null): boolean => /^file:/i.test(url ?? "") && !isDocUrl(url);

/**
 * A file path written in a reply's inline code, with its line if it has one: absolute
 * (`/Users/…/x.ts`), home (`~/x.txt`), or relative with a folder and an extension
 * (`app/src/App.tsx:42`). Null for anything else (a URL, a branch name, `@types/node`).
 */
export function filePathOf(text: string): { path: string; line: number | null } | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return null;
  const m = /^(.+?)(?::(\d+)(?::\d+)?|#L(\d+))?$/.exec(t);
  if (!m) return null;
  const path = m[1];
  const line = Number(m[2] ?? m[3]) || null;
  const absolute = /^(\/|~\/|\.\.?\/)/.test(path);
  // A file at the end (name.ext), and for a relative path a folder before it.
  const file = /(^|\/)[\w.@+-]*[\w@+-]\.[A-Za-z][A-Za-z0-9]{0,9}$/.test(path) || /(^|\/)(Dockerfile|Makefile|\.[\w.-]+)$/.test(path);
  if (!file || path.endsWith("/")) return null;
  if (!absolute && !path.includes("/")) return null;
  if (path.startsWith("@") && !path.includes(".")) return null;
  return { path, line };
}

/** The link that opens a file path in its side panel tab. */
export function fileLinkOf(path: string, line: number | null = null): string {
  const base = /^(\/|~\/)/.test(path) ? `file://${encodeURI(path)}` : `file:${encodeURI(path)}`;
  return line ? `${base}#L${line}` : base;
}

/** A file link back to its path and line (the reverse of fileLinkOf; any file:// link too). */
export function parseFileLink(url: string): { path: string; line: number | null } {
  const [raw, frag = ""] = url.replace(/^file:(\/\/)?/i, "").split("#");
  let path = raw;
  try {
    path = decodeURI(raw);
  } catch {
    // a stray %: as written
  }
  const line = Number(/^L(\d+)/.exec(frag)?.[1]) || null;
  return { path, line };
}
