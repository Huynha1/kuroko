// Where an image in a reply comes from: the web, inline data, or a file on this Mac
// (which the web view can't open: the daemon reads it).

export type ImageSource = { kind: "web" | "data"; url: string } | { kind: "file"; path: string };

/** An image's `src` sorted by where it comes from; null for anything else (javascript:, blob:, …). */
export function imageSource(src: string | undefined | null): ImageSource | null {
  const s = (src ?? "").trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return { kind: "web", url: s };
  if (/^data:image\//i.test(s)) return { kind: "data", url: s };
  if (/^file:\/\//i.test(s)) {
    try {
      return { kind: "file", path: decodeURIComponent(new URL(s).pathname) };
    } catch {
      return null;
    }
  }
  // Any other scheme ("javascript:", "blob:", "mailto:"): not an image we'll load.
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  // Markdown escapes spaces in paths as %20.
  let path = s;
  try {
    path = decodeURIComponent(s);
  } catch {
    // a stray % in the name: as written
  }
  return { kind: "file", path };
}

/** A short name for an image, for its caption or when it can't be shown. */
export function imageLabel(alt: string | undefined, src: ImageSource | null): string {
  if (alt?.trim()) return alt.trim();
  if (!src) return "Image";
  if (src.kind === "file") return src.path.split("/").filter(Boolean).pop() ?? src.path;
  if (src.kind === "web") {
    try {
      const u = new URL(src.url);
      return u.pathname.split("/").filter(Boolean).pop() || u.host;
    } catch {
      return src.url;
    }
  }
  return "Image";
}
