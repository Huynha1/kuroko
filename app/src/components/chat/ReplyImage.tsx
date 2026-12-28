// Images in replies: from the web, inline, or a file on this Mac (read by the daemon; the
// web view can't open files itself). Click one to see it full size. One that can't be
// shown says so, with its name and why, instead of the browser's broken-image icon.

import { createContext, useContext, useEffect, useState } from "react";
import { ExternalLink, ImageOff, Loader2 } from "lucide-react";
import { daemon, errorText } from "@/lib/daemon";
import { imageLabel, imageSource, type ImageSource } from "@/lib/imageSource";
import { useOpenLink } from "@/lib/links";
import { ImageViewer } from "@/components/chat/ImageViewer";
import { cn } from "@/lib/utils";

/** The task whose folder a reply's relative image paths are in (none: the home folder). */
export const ImageTaskContext = createContext<string | null>(null);

/** Files already read, by task and path, so scrolling back or re-rendering doesn't read them again. */
const cache = new Map<string, Promise<string>>();
function fileUrl(taskId: string | null, path: string): Promise<string> {
  const key = `${taskId ?? ""}\n${path}`;
  let p = cache.get(key);
  if (!p) {
    p = daemon.readImage(taskId, path).then((r) => `data:${r.mediaType};base64,${r.data}`);
    // A failure isn't kept: the file may be there next time (Claude still writing it).
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

export function ReplyImage({ src, alt }: { src?: string; alt?: string }) {
  const taskId = useContext(ImageTaskContext);
  const source = imageSource(src);
  const [url, setUrl] = useState<string | null>(source && source.kind !== "file" ? source.url : null);
  const [error, setError] = useState<string | null>(source ? null : "Not an image link.");
  const [big, setBig] = useState(false);
  const path = source?.kind === "file" ? source.path : null;

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    setError(null);
    fileUrl(taskId, path).then(
      (u) => !cancelled && setUrl(u),
      (err) => !cancelled && setError(errorText(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [taskId, path]);

  const label = imageLabel(alt, source);
  if (error) return <Unavailable label={label} source={source} why={error} />;
  if (!url)
    return (
      <span className="my-2 flex h-24 w-40 items-center justify-center rounded-md border bg-muted/40 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
      </span>
    );
  return (
    <>
      <button type="button" onClick={() => setBig(true)} title={`${label}\nClick to see it full size`} className="my-2 block max-w-full cursor-zoom-in">
        <img
          src={url}
          alt={alt ?? ""}
          loading="lazy"
          // Some sites refuse images to pages from elsewhere (hotlinking): ask as if from nowhere.
          referrerPolicy="no-referrer"
          onError={() => setError(source?.kind === "web" ? "The site didn't send it (moved, private, or it blocks showing it elsewhere)." : "It isn't an image the app can show.")}
          className="max-h-96 max-w-full rounded-md border object-contain"
        />
      </button>
      {big && <ImageViewer url={url} label={label} path={path?.startsWith("/") ? path : undefined} onClose={() => setBig(false)} />}
    </>
  );
}

/**
 * An image in GitHub text (a pull request's description or comments): in the line it's written in,
 * at its own size, as GitHub shows it. Bots put small icons and badges among their words. A big
 * one (a screenshot) opens full size on a click; one in a link follows the link.
 */
export function GithubImage({ src, alt, width, height }: { src?: string; alt?: string; width?: string | number; height?: string | number }) {
  const [failed, setFailed] = useState(false);
  const [large, setLarge] = useState(false);
  const [big, setBig] = useState(false);
  const openLink = useOpenLink();
  if (!src) return alt ? <>{alt}</> : null;
  // GitHub keeps pictures from private repos behind its sign-in: a link instead.
  if (failed)
    return (
      <button type="button" onClick={(e) => !e.currentTarget.closest("a") && openLink(src)} title="The picture couldn't be loaded here: open it" className="inline-flex items-center gap-1 align-middle text-xs text-muted-foreground hover:text-foreground">
        <ImageOff className="size-3.5 shrink-0" /> {alt || "Image"}
      </button>
    );
  const size = (v?: string | number) => (v === undefined || v === "" ? undefined : /^\d+$/.test(String(v)) ? Number(v) : /^\d+(\.\d+)?(px|%)$/.test(String(v)) ? String(v) : undefined);
  return (
    <>
      <img
        src={src}
        alt={alt ?? ""}
        title={alt || undefined}
        loading="lazy"
        referrerPolicy="no-referrer"
        onLoad={(e) => setLarge(e.currentTarget.naturalWidth > 240 && !e.currentTarget.closest("a"))}
        onError={() => setFailed(true)}
        onClick={() => large && setBig(true)}
        style={{ width: size(width), height: size(height) }}
        className={cn("inline-block max-w-full align-middle", large && "cursor-zoom-in rounded-md")}
      />
      {big && <ImageViewer url={src} label={alt || "Image"} onClose={() => setBig(false)} />}
    </>
  );
}

/** In place of an image that can't be shown: its name, where it was, and why. */
function Unavailable({ label, source, why }: { label: string; source: ImageSource | null; why: string }) {
  const openLink = useOpenLink();
  const where = source?.kind === "web" ? source.url : source?.kind === "file" ? source.path : "";
  return (
    <span className="my-2 flex max-w-md items-start gap-2.5 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
      <ImageOff className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0">
        <span className="block truncate font-medium text-foreground">{label}</span>
        {where && <span className="block truncate font-mono text-[11px]">{where}</span>}
        <span className="block">{why}</span>
        {source?.kind === "web" && (
          <button type="button" onClick={() => openLink(source.url)} className="mt-1 inline-flex items-center gap-1 text-sky-400 hover:underline">
            <ExternalLink className="size-3" /> Open the link
          </button>
        )}
      </span>
    </span>
  );
}

/** Images from tool results already fetched: the last few only, as screenshots can be several MB each. */
const results = new Map<string, Promise<string>>();
const RESULTS_KEPT = 24;
function resultUrl(chatId: string, seq: number, toolUseId: string, index: number): Promise<string> {
  const key = `${chatId}\n${seq}\n${toolUseId}\n${index}`;
  const had = results.get(key);
  if (had) return had;
  const p = daemon.resultImage(chatId, seq, toolUseId, index).then((r) => `data:${r.mediaType};base64,${r.data}`);
  p.catch(() => results.delete(key));
  results.set(key, p);
  if (results.size > RESULTS_KEPT) results.delete(results.keys().next().value!);
  return p;
}

/** The images a step gave Claude (a screenshot it read), small. Only drawn in an open step. */
export function ResultImages({ chatId, seq, toolUseId, count }: { chatId: string; seq: number; toolUseId: string; count: number }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: count }, (_, i) => (
        <ResultImage key={i} chatId={chatId} seq={seq} toolUseId={toolUseId} index={i} label={count > 1 ? `Image ${i + 1} of ${count}` : "Image"} />
      ))}
    </div>
  );
}

function ResultImage({ chatId, seq, toolUseId, index, label }: { chatId: string; seq: number; toolUseId: string; index: number; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setError(null);
    resultUrl(chatId, seq, toolUseId, index).then(
      (u) => !cancelled && setUrl(u),
      (err) => !cancelled && setError(errorText(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [chatId, seq, toolUseId, index]);
  if (error)
    return (
      <span className="flex h-32 max-w-56 items-center gap-2 rounded-md border border-dashed px-3 text-muted-foreground">
        <ImageOff className="size-4 shrink-0" /> {error}
      </span>
    );
  if (!url)
    return (
      <span className="flex h-32 w-44 items-center justify-center rounded-md border bg-muted/40 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
      </span>
    );
  return (
    <>
      <button type="button" onClick={() => setBig(true)} title={`${label}: what Claude saw\nClick to see it full size`} className="max-w-full cursor-zoom-in">
        <img src={url} alt={label} onError={() => setError("It isn't an image the app can show.")} className="h-32 max-w-full rounded-md border object-contain" />
      </button>
      {big && <ImageViewer url={url} label={label} onClose={() => setBig(false)} />}
    </>
  );
}
