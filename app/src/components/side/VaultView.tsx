import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, FileText, Folder, Loader2, Search, X } from "lucide-react";
import { ObsidianIcon } from "@/components/ObsidianIcon";
import { LinkVault, useVaults } from "@/components/VaultLink";
import { DocView } from "@/components/side/DocView";
import { daemon, errorText } from "@/lib/daemon";
import { onVaultFolder, takeVaultFolder } from "@/lib/sidePanel";
import { TOOLBAR_BUTTON } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";
import type { VaultEntry } from "@/types";

/**
 * The side panel's Obsidian tab: the linked vault's folders and notes, and a search by
 * name. A note opens here (read-only), with Back and its folders above it. Before a vault is linked, it offers to
 * link one (the vault Obsidian lists, or a folder chosen).
 */
export function VaultView({ taskId, tabId, active, onTitle }: { taskId: string; tabId: string; active: boolean; onTitle: (title: string) => void }) {
  const { info, setInfo, error: infoError } = useVaults();
  const vault = info?.linked ?? null;
  // The folder shown (null: the vault's root).
  const [dir, setDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<VaultEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<{ name: string; path: string; folder: string }[] | null>(null);
  // The note open over the list (null: the list).
  const [note, setNote] = useState<string | null>(null);

  // A folder asked from a note's crumbs in another tab: shown here.
  useEffect(() => {
    const show = () => {
      const asked = takeVaultFolder(tabId);
      if (asked === undefined) return;
      setNote(null);
      setQuery("");
      setDir(asked);
    };
    show();
    return onVaultFolder(tabId, show);
  }, [tabId]);

  // The tab's name: the note open, else the folder shown (the vault's at its root).
  const [noteTitle, setNoteTitle] = useState<string | null>(null);
  useEffect(() => {
    if (!vault) return onTitle("");
    onTitle(note ? (noteTitle ?? "") : dir ? dir.split("/").pop()! : vault.name);
  }, [vault?.name, note, noteTitle, dir]); // eslint-disable-line react-hooks/exhaustive-deps

  // The folder: read when shown (notes come and go while Obsidian is open).
  useEffect(() => {
    if (!vault || !active) return;
    let cancelled = false;
    daemon.vaultList(dir ?? undefined).then(
      (r) => {
        if (cancelled) return;
        setEntries(r.entries);
        setError(null);
      },
      (err) => !cancelled && setError(errorText(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [vault?.path, dir, active]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search as you type, a moment after the last key.
  useEffect(() => {
    const q = query.trim();
    if (!vault || !q) return setHits(null);
    const t = setTimeout(() => {
      daemon.vaultSearch(q).then(setHits, (err) => setError(errorText(err)));
    }, 150);
    return () => clearTimeout(t);
  }, [query, vault?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  const openNote = (path: string) => {
    setNoteTitle(null);
    setNote(path);
  };

  if (!vault) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-8 duration-200 animate-in fade-in-0">
        <div className="w-full max-w-sm">
          <ObsidianIcon className="mb-3 size-6" />
          <p className="mb-1 text-sm font-medium">Link your Obsidian vault</p>
          <p className="mb-4 text-xs leading-relaxed text-muted-foreground">Read its notes here, and open note links from a chat in the side panel. Read-only: edit in Obsidian.</p>
          {infoError ? <p className="text-sm text-red-400">{infoError}</p> : <LinkVault info={info} onLinked={setInfo} />}
        </div>
      </div>
    );
  }

  if (note) {
    return (
      <DocView
        key={note}
        taskId={taskId}
        link={note}
        active={active}
        onTitle={setNoteTitle}
        onBack={() => setNote(null)}
        onFolder={(d) => {
          setNote(null);
          setQuery("");
          setDir(d);
        }}
      />
    );
  }

  // The path from the vault's root to the folder shown, for the crumbs.
  const rel = dir ? dir.slice(vault.path.length).replace(/^\/+/, "") : "";
  const parts = rel ? rel.split("/") : [];
  const crumbTo = (i: number) => (i < 0 ? null : `${vault.path}/${parts.slice(0, i + 1).join("/")}`);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b px-2 text-xs">
        <button title="Up a folder" disabled={!parts.length} onClick={() => setDir(crumbTo(parts.length - 2))} className={cn(TOOLBAR_BUTTON, "disabled:pointer-events-none disabled:opacity-30")}>
          <ArrowLeft className="size-3.5" />
        </button>
        <span className="flex min-w-0 flex-1 items-center gap-0.5 truncate text-muted-foreground">
          <button onClick={() => setDir(null)} className={cn("shrink-0 rounded px-1 hover:bg-muted hover:text-foreground", !parts.length && "text-foreground")}>
            {vault.name}
          </button>
          {parts.map((p, i) => (
            <span key={i} className="flex min-w-0 items-center gap-0.5">
              <ChevronRight className="size-3 shrink-0" />
              <button onClick={() => setDir(crumbTo(i))} className={cn("truncate rounded px-1 hover:bg-muted hover:text-foreground", i === parts.length - 1 && "text-foreground")}>
                {p}
              </button>
            </span>
          ))}
        </span>
      </div>
      <label className="mx-2 mt-2 flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 focus-within:border-sky-500/70">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${vault.name}`} className="min-w-0 flex-1 bg-transparent text-xs outline-none" />
        {query && (
          <button title="Clear" onClick={() => setQuery("")} className="text-muted-foreground hover:text-foreground">
            <X className="size-3.5" />
          </button>
        )}
      </label>
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-2">
        {error && <p className="px-2 py-2 text-xs text-red-400">{error}</p>}
        {hits ? (
          hits.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">No notes called that.</p>
          ) : (
            hits.map((h) => (
              <button key={h.path} onClick={() => openNote(h.path)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted">
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{h.name}</span>
                {h.folder && <span className="ml-auto min-w-0 shrink truncate pl-2 text-[11px] text-muted-foreground">{h.folder}</span>}
              </button>
            ))
          )
        ) : !entries ? (
          <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Reading…
          </div>
        ) : entries.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">No notes here.</p>
        ) : (
          entries.map((e) => (
            <button
              key={e.path}
              onClick={() => (e.kind === "folder" ? setDir(e.path) : openNote(e.path))}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted"
            >
              {e.kind === "folder" ? <Folder className="size-3.5 shrink-0 text-violet-400" /> : <FileText className="size-3.5 shrink-0 text-muted-foreground" />}
              <span className="truncate">{e.name}</span>
              {e.kind === "folder" && <ChevronRight className="ml-auto size-3.5 shrink-0 text-muted-foreground" />}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
