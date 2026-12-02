// Files attached to a chat message (pasted, dropped or picked).
//
// Each is copied into the task folder, `<task>/.attachments/`, so the agent
// can open it with its own tools and it stays available later (the terminal
// sees it too). Images are also sent to Claude as images and PDFs as
// documents, so it can look at them directly.

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import type { Attachment, AttachmentInput } from "./protocol.ts";

export const ATTACHMENTS_DIR = ".attachments";
/** Claude's limit for an image sent inline. Bigger images are only saved as files. */
const MAX_INLINE_IMAGE = 5 * 1024 * 1024;
const MAX_INLINE_PDF = 30 * 1024 * 1024;
const MAX_FILE = 200 * 1024 * 1024;

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".pdf": "application/pdf",
};
const INLINE_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function mediaTypeOf(name: string): string {
  return TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
}

/** A safe, unique file name in the attachments folder. */
function targetName(name: string): string {
  const clean = basename(name).replace(/[^\w.\- ]+/g, "_").slice(-80) || "file";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  return `${stamp}-${clean}`;
}

/** Saves the attachments into the task folder; returns what was saved, plus each file's bytes for inline ones. */
export function saveAttachments(folder: string, inputs: AttachmentInput[]): { saved: Attachment[]; bytes: (Buffer | null)[] } {
  const dir = join(folder, ATTACHMENTS_DIR);
  mkdirSync(dir, { recursive: true });
  const saved: Attachment[] = [];
  const bytes: (Buffer | null)[] = [];
  for (const a of inputs) {
    const name = a.name || (a.path ? basename(a.path) : "pasted");
    const target = join(dir, targetName(name));
    let data: Buffer | null = null;
    if (a.data !== undefined) {
      data = Buffer.from(a.data, "base64");
      if (data.length > MAX_FILE) throw new Error(`${name} is too big to attach.`);
      writeFileSync(target, data);
    } else if (a.path) {
      const size = statSync(a.path).size;
      if (size > MAX_FILE) throw new Error(`${name} is too big to attach.`);
      copyFileSync(a.path, target);
    } else continue;
    const mediaType = a.mediaType || mediaTypeOf(name);
    const size = data?.length ?? statSync(target).size;
    const label = typeof a.label === "string" && /^(Image|File) \d+$/.test(a.label) ? a.label : undefined;
    saved.push({ name, mediaType, path: target, relPath: relative(folder, target), size, ...(label ? { label } : {}) });
    bytes.push(data);
  }
  return { saved, bytes };
}

/** The message as content blocks: the text, a note listing the files, then images and PDFs inline. */
export function messageContent(text: string, saved: Attachment[], bytes: (Buffer | null)[]): unknown[] {
  const blocks: unknown[] = [];
  // Tags like [Image 1] in the text point at these; the inline images below carry the same tags.
  const list = saved.map((a) => `- ${a.label ? `[${a.label}] ` : ""}${a.relPath} (${a.mediaType}, ${formatSize(a.size)})`).join("\n");
  blocks.push({
    type: "text",
    text: `${text.trim() || "(see the attached files)"}\n\nAttached files (saved in the task folder):\n${list}`,
  });
  saved.forEach((a, i) => {
    const inlineOk = INLINE_IMAGES.has(a.mediaType) ? a.size <= MAX_INLINE_IMAGE : a.mediaType === "application/pdf" && a.size <= MAX_INLINE_PDF;
    if (!inlineOk) return;
    const data = (bytes[i] ?? readFileSync(a.path)).toString("base64");
    if (a.label) blocks.push({ type: "text", text: `[${a.label}]:` });
    blocks.push(
      a.mediaType === "application/pdf"
        ? { type: "document", source: { type: "base64", media_type: a.mediaType, data } }
        : { type: "image", source: { type: "base64", media_type: a.mediaType, data } },
    );
  });
  return blocks;
}

/**
 * An attachment's bytes, for showing it in the app, by its path inside the task
 * folder (still right after the task moves to another project). Only files in
 * the attachments folder.
 */
export function readAttachment(folder: string, relPath: string): { mediaType: string; data: string } {
  const dir = resolve(folder, ATTACHMENTS_DIR) + sep;
  const full = resolve(folder, relPath);
  if (!full.startsWith(dir)) throw new Error("Not an attachment of this task.");
  return { mediaType: mediaTypeOf(full), data: readFileSync(full).toString("base64") };
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The most an image in a reply is read for showing. */
const MAX_SHOWN_IMAGE = 25 * 1024 * 1024;

/**
 * An image a reply shows by its path (`![chart](out/chart.png)`), for the app to draw: the
 * web view can't open files itself. `~/` is the home folder; a relative path is inside the
 * task's folder (`folder`). Only image files, and not huge ones.
 */
export function readImage(folder: string, path: string): { mediaType: string; data: string } {
  let p = path.trim();
  if (p.startsWith("file://")) p = decodeURIComponent(new URL(p).pathname);
  if (p === "~" || p.startsWith("~/")) p = join(homedir(), p.slice(1));
  const full = resolve(folder, p);
  const mediaType = mediaTypeOf(full);
  if (!mediaType.startsWith("image/")) throw new Error("Not an image.");
  if (!existsSync(full)) throw new Error(`No file at ${full}.`);
  const size = statSync(full).size;
  if (size > MAX_SHOWN_IMAGE) throw new Error(`Too big to show (${formatSize(size)}).`);
  return { mediaType, data: readFileSync(full).toString("base64") };
}
