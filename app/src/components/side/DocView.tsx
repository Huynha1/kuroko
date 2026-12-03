import { useCallback, useEffect, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowLeft, FolderOpen, Loader2 } from "lucide-react";
import { Markdown } from "@/components/chat/Markdown";
import { ImageTaskContext } from "@/components/chat/ReplyImage";
import { daemon, errorText } from "@/lib/daemon";
import { isDocUrl, noteMarkdown, obsidianUrl } from "@/lib/docLinks";
import { LinkOpenerContext, openExternally, useOpenLink, type OpenLink } from "@/lib/links";
import { TOOLBAR_BUTTON } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";
import type { Doc } from "@/types";

/**
 * A Markdown note in the side panel (an Obsidian note, or any .md file a chat linked),
 * read-only and formatted like Claude's replies. [[Wikilinks]] and links to other notes
 * open here, with Back; Open in Obsidian is for editing. It reloads when the file changes.
 */
export function DocView({
  taskId,
  link,
  active,
  onTitle,
}: {
  taskId: string;
  /** The link the tab was opened from. */
  link: string;
  active: boolean;
  onTitle: (title: string) => void;
}) {
  // Notes followed from this one, newest last; Back returns along them.
  const [stack, setStack] = useState<string[]>([link]);
  const current = stack[stack.length - 1];
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDoc(null);
    setError(null);
    daemon.docRead(current).then(
      (d) => {
        if (cancelled || !d) return;
        setDoc(d);
        onTitle(d.title);
      },
      (err) => !cancelled && setError(errorText(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [current]); // eslint-disable-line react-hooks/exhaustive-deps

  // While it shows, re-read it when the file changes (an agent or Obsidian editing it).
  useEffect(() => {
    if (!active || !doc) return;
    const id = setInterval(() => {
      daemon
        .docRead(current, doc.mtimeMs)
        .then((d) => d && setDoc(d))
        .catch(() => {});
    }, 2000);
    return () => clearInterval(id);
  }, [active, doc, current]);

  // Links to notes open here; anything else (web pages) as everywhere else in the panel.
  const outer = useOpenLink();
  const open: OpenLink = useCallback(
    (url, opts) => {
      if (isDocUrl(url) && !opts?.external) setStack((s) => [...s, url]);
      else outer(url, opts);
    },
    [outer],
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b px-2 text-xs">
        <button
          title="Back"
          disabled={stack.length < 2}
          onClick={() => setStack((s) => s.slice(0, -1))}
          className={cn(TOOLBAR_BUTTON, "disabled:pointer-events-none disabled:opacity-30")}
        >
          <ArrowLeft className="size-3.5" />
        </button>
        <span className="min-w-0 flex-1 truncate text-muted-foreground" title={doc?.path}>
          {doc ? (
            <>
              {doc.vault && <span className="text-muted-foreground/70">{doc.vault} / </span>}
              <span className="text-foreground">{doc.title}</span>
            </>
          ) : (
            "…"
          )}
        </span>
        {doc && (
          <>
            <button title="Show in Finder" onClick={() => void revealItemInDir(doc.path).catch(() => {})} className={TOOLBAR_BUTTON}>
              <FolderOpen className="size-3.5" />
            </button>
            <button
              onClick={() => openExternally(obsidianUrl(doc.path))}
              title={doc.vault ? "Open it in Obsidian, to edit it" : "Obsidian opens notes in a vault; this one may not be in one"}
              className="shrink-0 rounded-md border px-2 py-0.5 text-xs transition-colors hover:bg-muted"
            >
              Open in Obsidian
            </button>
          </>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && <p className="p-4 text-sm text-red-400">{error}</p>}
        {!doc && !error && (
          <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Opening…
          </div>
        )}
        {doc && (
          <div key={doc.path} className="mx-auto max-w-[46rem] px-5 py-4 text-sm duration-150 animate-in fade-in-0">
            <h1 className="mb-3 text-lg font-semibold text-foreground">{doc.title}</h1>
            <ImageTaskContext.Provider value={taskId}>
              <LinkOpenerContext.Provider value={open}>
                <Markdown text={noteMarkdown(doc.content, doc.links)} drafts={false} />
              </LinkOpenerContext.Provider>
            </ImageTaskContext.Provider>
          </div>
        )}
      </div>
    </div>
  );
}
