import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { File, FileText, ImageIcon, X } from "lucide-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { daemon } from "@/lib/daemon";
import { splitUrls } from "@/lib/urls";
import { Link } from "@/components/chat/Markdown";
import { cn } from "@/lib/utils";
import type { Attachment, AttachmentInput } from "@/types";

/** A file waiting in the message box, before it's sent. */
export interface PendingFile extends AttachmentInput {
  id: string;
  name: string;
  mediaType: string;
  size?: number;
  /** A data: URL to show pasted images. */
  preview?: string;
}

const isImageType = (t: string) => t.startsWith("image/");

/** Gives new files their tags: "Image 1", "Image 2"… and "File 1"… after the ones already there. */
export function withLabels(existing: PendingFile[], more: PendingFile[]): PendingFile[] {
  const next = { Image: 0, File: 0 };
  for (const f of existing) {
    const m = /^(Image|File) (\d+)$/.exec(f.label ?? "");
    if (m) next[m[1] as "Image" | "File"] = Math.max(next[m[1] as "Image" | "File"], Number(m[2]));
  }
  return more.map((f) => {
    const kind = isImageType(f.mediaType) ? "Image" : "File";
    return { ...f, label: `${kind} ${++next[kind]}` };
  });
}

/** Puts tags into the text at the cursor (or the end), with spaces around them. */
export function insertTag(text: string, tags: string, at?: { start: number; end: number }): string {
  const start = at?.start ?? text.length;
  const end = at?.end ?? text.length;
  const before = text.slice(0, start);
  const after = text.slice(end);
  const pre = before && !/\s$/.test(before) ? " " : "";
  const post = after && !/^\s/.test(after) ? " " : after ? "" : " ";
  return `${before}${pre}${tags}${post}${after}`;
}

/** Takes a removed file's tag out of the text. */
export function removeTag(text: string, label: string): string {
  return text.replace(` [${label}]`, "").replace(`[${label}] `, "").replace(`[${label}]`, "");
}

const MAX_PASTE = 30 * 1024 * 1024;

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
};

export function mediaTypeOf(name: string): string {
  return TYPES[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

const isImage = (t: string) => t.startsWith("image/");

/** Pasted files (e.g. a screenshot) → files ready to send, with their bytes. */
export async function filesFromClipboard(files: FileList): Promise<{ files: PendingFile[]; skipped: string[] }> {
  const out: PendingFile[] = [];
  const skipped: string[] = [];
  for (const f of Array.from(files)) {
    if (f.size > MAX_PASTE) {
      skipped.push(f.name || "a file");
      continue;
    }
    const url = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(f);
    });
    const mediaType = f.type || mediaTypeOf(f.name);
    const name = f.name && f.name !== "image.png" ? f.name : `pasted-${Date.now().toString(36)}.${mediaType.split("/")[1] ?? "bin"}`;
    out.push({ id: crypto.randomUUID(), name, mediaType, size: f.size, data: url.split(",")[1] ?? "", preview: isImage(mediaType) ? url : undefined });
  }
  return { files: out, skipped };
}

/** Files on disk (dropped or picked) → files ready to send; the daemon copies them. */
export function filesFromPaths(paths: string[]): PendingFile[] {
  return paths.map((path) => {
    const name = path.split("/").pop() || path;
    return { id: crypto.randomUUID(), name, mediaType: mediaTypeOf(name), path };
  });
}

function FileIcon({ mediaType, className }: { mediaType: string; className?: string }) {
  const Icon = isImage(mediaType) ? ImageIcon : mediaType === "application/pdf" ? FileText : File;
  return <Icon className={cn("size-4 shrink-0 text-muted-foreground", className)} />;
}

/** Files waiting to be sent, above the message box. */
export function PendingFiles({ files, onRemove }: { files: PendingFile[]; onRemove: (id: string) => void }) {
  if (!files.length) return null;
  return (
    <div className="flex flex-wrap gap-2 px-2.5 pt-2.5">
      {files.map((f) => (
        <div
          key={f.id}
          className="group/file relative flex h-14 max-w-56 items-center gap-2 overflow-hidden rounded-lg border bg-muted/30 pr-7 duration-150 animate-in fade-in-0 zoom-in-95"
          title={f.path ?? f.name}
        >
          {f.preview ? (
            <img src={f.preview} alt="" className="h-full w-14 shrink-0 object-cover" />
          ) : (
            <span className="flex h-full w-10 shrink-0 items-center justify-center bg-muted/50">
              <FileIcon mediaType={f.mediaType} />
            </span>
          )}
          <span className="min-w-0 py-1 text-xs">
            <span className="block truncate font-medium">{f.label ?? f.name}</span>
            <span className="block truncate text-[10px] text-muted-foreground">
              {f.preview ? f.mediaType.split("/")[1]?.toUpperCase() : f.name}
              {f.size !== undefined && ` · ${formatSize(f.size)}`}
            </span>
          </span>
          <button
            onClick={() => onRemove(f.id)}
            title="Remove"
            className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-background/80 text-muted-foreground opacity-0 transition-opacity group-hover/file:opacity-100 hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

// Loaded images, so scrolling back and forth doesn't fetch them again.
const imageCache = new Map<string, string>();

function useAttachmentUrl(chatId: string, a: Attachment): string | null {
  const key = `${chatId}:${a.relPath}`;
  const [url, setUrl] = useState(() => imageCache.get(key) ?? null);
  useEffect(() => {
    if (url || !isImage(a.mediaType)) return;
    let cancelled = false;
    daemon
      .chatAttachment(chatId, a.relPath)
      .then(({ mediaType, data }) => {
        const u = `data:${mediaType};base64,${data}`;
        imageCache.set(key, u);
        if (!cancelled) setUrl(u);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

/** Files sent with a message, under its bubble: image thumbnails (click to enlarge) and file chips. */
export function MessageFiles({ chatId, files }: { chatId: string; files: Attachment[] }) {
  if (!files.length) return null;
  return (
    <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
      {files.map((f) => (isImage(f.mediaType) ? <ImageThumb key={f.relPath} chatId={chatId} file={f} /> : <FileChip key={f.relPath} file={f} />))}
    </div>
  );
}

function ImageThumb({ chatId, file }: { chatId: string; file: Attachment }) {
  const url = useAttachmentUrl(chatId, file);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => url && setOpen(true)}
        title={file.name}
        className="h-28 max-w-64 overflow-hidden rounded-lg border bg-muted/30 transition-opacity hover:opacity-90"
      >
        {url ? <img src={url} alt={file.name} className="h-full w-auto object-cover" /> : <span className="block h-full w-28 animate-pulse" />}
      </button>
      {open && url && <Lightbox url={url} name={file.name} path={file.path} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * A sent message's text, with its "[Image 1]" / "[File 1]" tags shown as small
 * inline thumbnails or file chips (click: enlarge, or show in Finder).
 */
export function TextWithRefs({ chatId, text, files }: { chatId: string; text: string; files: Attachment[] }) {
  const byLabel = new Map(files.filter((f) => f.label).map((f) => [f.label!, f]));
  if (!byLabel.size) return <Linked text={text} />;
  const parts = text.split(/(\[(?:Image|File) \d+\])/g);
  return (
    <>
      {parts.map((part, i) => {
        const file = byLabel.get(part.slice(1, -1));
        return file ? <InlineRef key={i} chatId={chatId} file={file} /> : <Linked key={i} text={part} />;
      })}
    </>
  );
}

/**
 * Plain text with its web links clickable, as in Claude's replies: a click opens the
 * link (⌘-click in the background), right-click to open it in your browser or copy it.
 */
function Linked({ text }: { text: string }) {
  return (
    <>
      {splitUrls(text).map((p, i) => (p.url ? <Link key={i} href={p.url}>{p.text}</Link> : <span key={i}>{p.text}</span>))}
    </>
  );
}

function InlineRef({ chatId, file }: { chatId: string; file: Attachment }) {
  const image = isImage(file.mediaType);
  const url = useAttachmentUrl(chatId, file);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => (image ? url && setOpen(true) : void revealItemInDir(file.path).catch(() => {}))}
        title={image ? `${file.name} (click to enlarge)` : `${file.name} · Show in Finder`}
        className="mx-0.5 inline-flex translate-y-0.5 items-center gap-1 rounded-md border bg-background/60 py-0.5 pr-1.5 pl-0.5 align-baseline text-xs transition-colors hover:border-sky-500/60"
      >
        {image ? (
          url ? <img src={url} alt="" className="h-5 w-7 rounded-sm object-cover" /> : <span className="h-5 w-7 animate-pulse rounded-sm bg-muted" />
        ) : (
          <FileIcon mediaType={file.mediaType} className="ml-1 size-3.5" />
        )}
        {file.label}
      </button>
      {open && url && <Lightbox url={url} name={file.name} path={file.path} onClose={() => setOpen(false)} />}
    </>
  );
}

function FileChip({ file }: { file: Attachment }) {
  return (
    <button
      onClick={() => void revealItemInDir(file.path).catch(() => {})}
      title={`${file.relPath} · Show in Finder`}
      className="flex h-10 max-w-64 items-center gap-2 rounded-lg border bg-muted/30 px-2.5 text-xs transition-colors hover:bg-muted/60"
    >
      <FileIcon mediaType={file.mediaType} />
      <span className="min-w-0 text-left">
        <span className="block truncate">{file.name}</span>
        <span className="block text-[10px] text-muted-foreground">{formatSize(file.size)}</span>
      </span>
    </button>
  );
}

/** A pasted or attached image, full size over the app. Click or Esc closes it. */
function Lightbox({ url, name, path, onClose }: { url: string; name: string; path: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    // data-covers-app: browser views (drawn above the page) hide while this is up.
    <div
      data-covers-app
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 p-8 duration-150 animate-in fade-in-0"
    >
      <img src={url} alt={name} className="max-h-[85vh] max-w-full rounded-lg object-contain shadow-2xl duration-200 animate-in zoom-in-95" />
      <div className="flex items-center gap-3 text-xs text-white/70" onClick={(e) => e.stopPropagation()}>
        <span>{name}</span>
        <button onClick={() => void revealItemInDir(path).catch(() => {})} className="underline underline-offset-2 hover:text-white">
          Show in Finder
        </button>
      </div>
    </div>,
    document.body,
  );
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
