import { useEffect, useRef, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderOpen, Loader2, RefreshCw } from "lucide-react";
import { CopyText } from "@/components/chat/CopyFeedback";
import { daemon, errorText } from "@/lib/daemon";
import { parseFileLink } from "@/lib/docLinks";
import { resolveLang, useHighlighted } from "@/lib/highlight";
import { TOOLBAR_BUTTON } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";
import type { FileContent } from "@/types";

/** Lines drawn at most (a long file shows its start). */
const MAX_LINES = 5000;

/** The grammar for a file, from its extension (or its name: Dockerfile, Makefile). */
function langOf(path: string): string | null {
  const name = path.split("/").pop() ?? "";
  const ext = name.includes(".") ? name.split(".").pop()! : name;
  return resolveLang(ext) ?? resolveLang(name);
}

/**
 * A file a chat linked or named, in its own side panel tab: its text in its language's
 * colours, with line numbers, scrolled to the line the link gave (and that line marked).
 * Read-only; ↻ reads it again. Several can be open, one tab each.
 */
export function FileTabView({ taskId, link, onTitle }: { taskId: string; link: string; onTitle: (title: string) => void }) {
  const { path, line } = parseFileLink(link);
  const [content, setContent] = useState<FileContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    onTitle(path.split("/").pop() || path);
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let cancelled = false;
    setError(null);
    daemon.readLinkedFile(taskId, path).then(
      (c) => !cancelled && setContent(c),
      (err) => !cancelled && setError(errorText(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [taskId, path, tick]);

  const full = content?.path ?? path;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="group/path flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs">
        <span className="flex min-w-0 flex-1">
          <CopyText text={full} label="Copy path" className="font-mono">
            <span title={full}>{full.replace(/^\/Users\/[^/]+/, "~")}</span>
          </CopyText>
        </span>
        {line && <span className="shrink-0 text-muted-foreground">line {line}</span>}
        <button title="Read it again" onClick={() => setTick((n) => n + 1)} className={TOOLBAR_BUTTON}>
          <RefreshCw className="size-3.5" />
        </button>
        {content && (
          <button
            title="Show it in Finder"
            onClick={() => void revealItemInDir(content.path).catch(() => {})}
            className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <FolderOpen className="size-3.5" /> Show in Finder
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain bg-[#09090b]">
        {error ? (
          <p className="px-3 py-3 text-sm text-red-400">{error}</p>
        ) : !content ? (
          <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Loading…
          </div>
        ) : content.binary || content.text === null ? (
          <p className="px-3 py-3 text-xs text-muted-foreground">A binary file: nothing to show as text.</p>
        ) : (
          <Code key={`${full}:${tick}`} text={content.text} lang={langOf(full)} line={line} cut={content.truncated} />
        )}
      </div>
    </div>
  );
}

function Code({ text, lang, line, cut }: { text: string; lang: string | null; line: number | null; cut: boolean }) {
  const all = text.replace(/\n$/, "").split("\n");
  const shown = all.slice(0, MAX_LINES).join("\n");
  const tokens = useHighlighted(shown, lang);
  const lines = shown.split("\n");
  const target = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    target.current?.scrollIntoView({ block: "center" });
  }, [line, tokens === null]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="font-mono text-[11px] leading-[18px] duration-150 animate-in fade-in-0">
      <table className="w-full table-fixed border-collapse">
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} ref={i + 1 === line ? target : undefined} className={cn(i + 1 === line && "bg-sky-500/15")}>
              <td className={cn("w-12 pr-3 pl-2 text-right align-top select-none", i + 1 === line ? "text-sky-300" : "text-muted-foreground/50")}>{i + 1}</td>
              <td className="pr-3 break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
                {tokens?.[i]
                  ? tokens[i].map((t, j) => (
                      <span key={j} style={{ color: t.color, fontStyle: t.fontStyle === 1 ? "italic" : undefined }}>
                        {t.content}
                      </span>
                    ))
                  : l || " "}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {(cut || all.length > MAX_LINES) && <p className="border-t px-3 py-1.5 font-sans text-xs text-muted-foreground">This file is long: only its start is shown.</p>}
    </div>
  );
}
