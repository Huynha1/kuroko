import { useCallback, useEffect, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowLeft, ChevronRight, FolderOpen, Loader2 } from "lucide-react";
import { Markdown } from "@/components/chat/Markdown";
import { ObsidianIcon } from "@/components/ObsidianIcon";
import { LinkVault, useVaults } from "@/components/VaultLink";
import { showVaultFolder } from "@/lib/sidePanel";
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
  onBack,
  onFolder,
}: {
  taskId: string;
  /** The link the tab was opened from. */
  link: string;
  active: boolean;
  onTitle: (title: string) => void;
  /** Back from the first note (the Obsidian tab: to the folder it was opened from). */
  onBack?: () => void;
  /** A vault folder clicked in the crumbs (null: the vault's root). Else the Obsidian tab opens at it. */
  onFolder?: (dir: string | null) => void;
}) {
  // Notes followed from this one, newest last; Back returns along them.
  const [stack, setStack] = useState<string[]>([link]);
  const current = stack[stack.length - 1];
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped once a vault is linked from the prompt below, to read the note again.
  const [linkedTick, setLinkedTick] = useState(0);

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
  }, [current, linkedTick]); // eslint-disable-line react-hooks/exhaustive-deps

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
          disabled={stack.length < 2 && !onBack}
          onClick={() => (stack.length < 2 ? onBack?.() : setStack((s) => s.slice(0, -1)))}
          className={cn(TOOLBAR_BUTTON, "disabled:pointer-events-none disabled:opacity-30")}
        >
          <ArrowLeft className="size-3.5" />
        </button>
        <span className="flex min-w-0 flex-1 items-center gap-0.5 truncate text-muted-foreground" title={doc?.path}>
          {doc ? (
            <>
              {doc.vault &&
                (doc.vaultPath ? (
                  folderCrumbs(doc.vaultPath, doc.path).map((c, i) => (
                    <span key={i} className="flex min-w-0 shrink items-center gap-0.5">
                      <button
                        title={i === 0 ? `Browse ${doc.vault}` : `Browse ${c.name}`}
                        onClick={() => (onFolder ? onFolder(c.dir) : showVaultFolder(taskId, c.dir))}
                        className="truncate rounded px-1 hover:bg-muted hover:text-foreground"
                      >
                        {i === 0 ? doc.vault : c.name}
                      </button>
                      <ChevronRight className="size-3 shrink-0" />
                    </span>
                  ))
                ) : (
                  <span className="text-muted-foreground/70">{doc.vault} / </span>
                ))}
              <span className="min-w-0 truncate px-1 text-foreground">{doc.title}</span>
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
              title={doc.vault ? "Open in Obsidian, to edit it" : "Open in Obsidian (it opens notes in a vault; this one may not be in one)"}
              aria-label="Open in Obsidian"
              className={TOOLBAR_BUTTON}
            >
              <ObsidianIcon className="size-3.5" />
            </button>
          </>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && (error.startsWith("Link your Obsidian vault") ? <NeedsVault onLinked={() => setLinkedTick((n) => n + 1)} /> : <p className="p-4 text-sm text-red-400">{error}</p>)}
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
                <Markdown text={noteMarkdown(doc.content, doc.links)} drafts={false} obsidian />
              </LinkOpenerContext.Provider>
            </ImageTaskContext.Provider>
          </div>
        )}
      </div>
    </div>
  );
}

/** A vault note clicked before any vault is linked: link one here, then the note opens. */
function NeedsVault({ onLinked }: { onLinked: () => void }) {
  const { info } = useVaults();
  return (
    <div className="mx-auto max-w-sm px-6 py-10 duration-200 animate-in fade-in-0">
      <p className="mb-1 text-sm font-medium">Link your Obsidian vault to read this note</p>
      <p className="mb-4 text-xs leading-relaxed text-muted-foreground">Notes from your vault open here, read-only. You can change it later in Settings → Obsidian.</p>
      <LinkVault info={info} onLinked={onLinked} />
    </div>
  );
}

/** The vault's root and each folder between it and the note, for the crumbs (dir null: the root). */
function folderCrumbs(vaultPath: string, path: string): { name: string; dir: string | null }[] {
  const root = vaultPath.replace(/\/+$/, "");
  const parts = path.startsWith(`${root}/`) ? path.slice(root.length + 1).split("/").slice(0, -1) : [];
  return [{ name: "", dir: null }, ...parts.map((name, i) => ({ name, dir: `${root}/${parts.slice(0, i + 1).join("/")}` }))];
}
