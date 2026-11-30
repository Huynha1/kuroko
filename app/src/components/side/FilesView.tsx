import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, File, Folder, FolderOpen, FolderTree, Loader2, RefreshCw } from "lucide-react";
import { CopyText } from "@/components/chat/CopyFeedback";
import { daemon, errorText } from "@/lib/daemon";
import { EditorButton } from "@/components/EditorButton";
import { TOOLBAR_BUTTON } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";
import type { FileContent, FileEntry } from "@/types";

/** Lines of a file drawn at most (a long file shows its start). */
const MAX_LINES = 5000;

/** The tree's width, once dragged (px), kept on this Mac. Until then it's 38% of the panel. */
const TREE_WIDTH_KEY = "kuroko.filesTreeWidth";
const TREE_MIN = 140;
/** Room always left for the file. */
const FILE_MIN = 200;
const savedTreeWidth = (): number | null => {
  try {
    const n = Number(localStorage.getItem(TREE_WIDTH_KEY));
    return n >= TREE_MIN ? n : null;
  } catch {
    return null;
  }
};

/**
 * Files: the task's folder (its repos' worktrees and anything else in it) as a
 * tree, and the picked file's text. Read-only.
 */
export function FilesView({ taskId, active }: { taskId: string; active: boolean }) {
  /** Each folder's entries, by path ("" is the task's folder). */
  const [dirs, setDirs] = useState<Map<string, FileEntry[]>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loadingDir, setLoadingDir] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [content, setContent] = useState<FileContent | null>(null);
  /** Reading a folder failed (shown in the tree) / the picked file failed (shown in its place). */
  const [treeError, setTreeError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const [treeWidth, setTreeWidth] = useState<number | null>(savedTreeWidth);
  const [resizing, setResizing] = useState(false);

  /** Dragging the line between the tree and the file resizes the tree. Double-click resets it. */
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !rootRef.current || !treeRef.current) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const start = treeRef.current.getBoundingClientRect().width;
    const max = Math.max(TREE_MIN, rootRef.current.getBoundingClientRect().width - FILE_MIN);
    let width = start;
    setResizing(true);
    const move = (ev: PointerEvent) => {
      width = Math.round(Math.min(max, Math.max(TREE_MIN, start + ev.clientX - startX)));
      setTreeWidth(width);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setResizing(false);
      try {
        localStorage.setItem(TREE_WIDTH_KEY, String(width));
      } catch {
        // kept for this session only
      }
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };
  const resetWidth = () => {
    setTreeWidth(null);
    try {
      localStorage.removeItem(TREE_WIDTH_KEY);
    } catch {
      // nothing saved
    }
  };

  const loadDir = useCallback(
    (path: string) =>
      daemon
        .listFiles(taskId, path)
        .then((list) => setDirs((m) => new Map(m).set(path, list)))
        .catch((err) => setTreeError(errorText(err))),
    [taskId],
  );

  // The top level the first time it's shown.
  useEffect(() => {
    if (active && !dirs.has("")) void loadDir("");
  }, [active, dirs, loadDir]);

  const toggleDir = (path: string) => {
    if (expanded.has(path)) {
      setExpanded((s) => {
        const next = new Set(s);
        next.delete(path);
        return next;
      });
      return;
    }
    setExpanded((s) => new Set(s).add(path));
    if (!dirs.has(path)) {
      setLoadingDir(path);
      void loadDir(path).finally(() => setLoadingDir(null));
    }
  };

  const openFile = (path: string) => {
    setSelected(path);
    setError(null);
    daemon
      .readFile(taskId, path)
      .then((c) => setContent(c))
      .catch((err) => {
        setContent(null);
        setError(errorText(err));
      });
  };

  /** Reads every open folder and the shown file again. */
  const refresh = () => {
    setRefreshing(true);
    setTreeError(null);
    const file = selected
      ? daemon
          .readFile(taskId, selected)
          .then((c) => {
            setContent(c);
            setError(null);
          })
          .catch((err) => setError(errorText(err)))
      : null;
    void Promise.all([loadDir(""), ...[...expanded].map(loadDir), file]).finally(() => setRefreshing(false));
  };

  const rows: { entry: FileEntry; depth: number }[] = [];
  const walk = (path: string, depth: number) => {
    for (const entry of dirs.get(path) ?? []) {
      rows.push({ entry, depth });
      if (entry.dir && expanded.has(entry.path)) walk(entry.path, depth + 1);
    }
  };
  walk("", 0);

  return (
    <div ref={rootRef} className={cn("relative flex h-full min-h-0", resizing && "cursor-col-resize select-none")}>
      {/* The tree */}
      <div
        ref={treeRef}
        style={treeWidth != null ? { width: treeWidth } : undefined}
        className={cn("relative flex shrink-0 flex-col border-r", treeWidth == null ? "w-[38%] max-w-80 min-w-44" : "max-w-[calc(100%-200px)]")}
      >
        {/* The line on the right: drag to resize the tree, double-click to reset it. */}
        <div
          onPointerDown={startResize}
          onDoubleClick={resetWidth}
          title="Drag to resize · double-click to reset"
          className={cn(
            "absolute inset-y-0 -right-[3px] z-10 w-[5px] cursor-col-resize transition-colors hover:bg-sky-500/50",
            resizing && "bg-sky-500/60",
          )}
        />
        <div className="flex h-9 shrink-0 items-center gap-1 border-b px-3 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">Task folder</span>
          <EditorButton open={() => daemon.openInEditor(taskId, "")} title="Open the task's folder in VS Code" errorSide="left" />
          <button className={TOOLBAR_BUTTON} title="Refresh" onClick={refresh}>
            <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain py-1">
          {treeError && <p className="px-3 py-1.5 text-xs text-red-400">{treeError}</p>}
          {!dirs.has("") && !treeError && (
            <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Loading…
            </div>
          )}
          {dirs.get("")?.length === 0 && <p className="px-3 py-1.5 text-xs text-muted-foreground">The folder is empty.</p>}
          {rows.map(({ entry, depth }) => {
            const isOpen = expanded.has(entry.path);
            return (
              <button
                key={entry.path}
                onClick={() => (entry.dir ? toggleDir(entry.path) : openFile(entry.path))}
                title={entry.path}
                style={{ paddingLeft: 8 + depth * 12 }}
                className={cn(
                  "flex w-full min-w-0 items-center gap-1.5 py-[3px] pr-2 text-left text-xs transition-colors hover:bg-muted/50",
                  selected === entry.path && "bg-muted text-foreground",
                )}
              >
                {entry.dir ? (
                  <ChevronRight className={cn("size-3 shrink-0 text-muted-foreground transition-transform duration-150", isOpen && "rotate-90")} />
                ) : (
                  <span className="w-3 shrink-0" />
                )}
                {entry.dir ? (
                  loadingDir === entry.path ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                  ) : isOpen ? (
                    <FolderOpen className="size-3.5 shrink-0 text-sky-400/80" />
                  ) : (
                    <Folder className="size-3.5 shrink-0 text-sky-400/80" />
                  )
                ) : (
                  <File className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 truncate">{entry.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* The picked file */}
      <div className="flex min-w-0 flex-1 flex-col">
        {selected ? (
          <>
            <div className="group/path flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs">
              <span className="flex min-w-0 flex-1">
                <CopyText text={selected} label="Copy path" className="font-mono">
                  <span title={selected}>{selected}</span>
                </CopyText>
              </span>
              {content && <span className="shrink-0 text-muted-foreground tabular-nums">{formatSize(content.size)}</span>}
              <EditorButton open={() => daemon.openInEditor(taskId, selected)} />
            </div>
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain bg-[#09090b]">
              {error ? (
                <p className="px-3 py-3 text-sm text-red-400">{error}</p>
              ) : !content || content.path !== selected ? (
                <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" /> Loading…
                </div>
              ) : content.binary || content.text === null ? (
                <p className="px-3 py-3 text-xs text-muted-foreground">A binary file: nothing to show as text.</p>
              ) : (
                <Lines key={selected} text={content.text} cut={content.truncated} />
              )}
            </div>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center duration-200 animate-in fade-in-0">
            <FolderTree className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">The task's files</p>
            <p className="max-w-64 text-xs leading-relaxed text-muted-foreground">
              Pick a file to read it. The task's folder holds a copy (worktree) of each of its repos.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function Lines({ text, cut }: { text: string; cut: boolean }) {
  const all = text.replace(/\n$/, "").split("\n");
  const lines = all.slice(0, MAX_LINES);
  return (
    <div className="font-mono text-[11px] leading-[18px] duration-150 animate-in fade-in-0">
      {/* Long lines wrap (the pane is narrow), each under its own text, not under the numbers. */}
      <table className="w-full table-fixed border-collapse">
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="w-12 pr-3 pl-2 text-right align-top text-muted-foreground/50 select-none">{i + 1}</td>
              <td className="pr-3 break-words whitespace-pre-wrap [overflow-wrap:anywhere]">{l || " "}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(cut || all.length > MAX_LINES) && (
        <p className="border-t px-3 py-1.5 font-sans text-xs text-muted-foreground">This file is long: only its start is shown.</p>
      )}
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
