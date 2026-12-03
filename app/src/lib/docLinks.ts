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
