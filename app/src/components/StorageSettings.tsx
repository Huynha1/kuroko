import { useCallback, useEffect, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderOpen, Loader2, RefreshCw } from "lucide-react";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { StorageUsage, TaskStorage } from "@/types";

/** 1536 → "1.5 KB", 0 → "0 B". */
export function formatBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = b / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** What a task adds to the disk: its copies' code and build output, and its own files (not the shared dependencies). */
const taskBytes = (t: TaskStorage) => sum(t.repos.map((r) => r.code + r.build)) + t.other;

const reveal = (path: string) => void revealItemInDir(path).catch(() => {});

/**
 * Settings → Storage: what Kuroko keeps on disk, and what's using it. Each task's
 * copies (code, build output, and dependencies shared with your own checkout),
 * the chat history, logs, and repos it cloned for you. Measured when shown.
 */
export function StorageSection() {
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const measure = useCallback(() => {
    setMeasuring(true);
    setError(null);
    daemon
      .storageUsage()
      .then(setUsage)
      .catch((err) => setError(errorText(err)))
      .finally(() => setMeasuring(false));
  }, []);
  useEffect(measure, [measure]);

  if (!usage) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        {error ? <span className="text-red-400">{error}</span> : <><Loader2 className="size-4 animate-spin" /> Measuring…</>}
      </div>
    );
  }

  const build = sum(usage.tasks.flatMap((t) => t.repos.map((r) => r.build)));
  const code = sum(usage.tasks.flatMap((t) => t.repos.map((r) => r.code))) + sum(usage.tasks.map((t) => t.other));
  const app = usage.database + usage.logs + usage.other;
  const shared = sum(usage.tasks.flatMap((t) => t.repos.map((r) => r.dependencies)));
  const total = build + code + app;
  const withCopies = usage.tasks.filter((t) => t.repos.length > 0);
  const without = usage.tasks.length - withCopies.length;

  const parts = [
    { label: "Build output", bytes: build, color: "bg-amber-400" },
    { label: "Code", bytes: code, color: "bg-sky-400" },
    { label: "Chats and app data", bytes: app, color: "bg-violet-400" },
  ];

  return (
    <>
      <p className="mb-4 text-sm text-muted-foreground">What Kuroko keeps on this Mac, and what's using it. Measured when you open this page.</p>

      {/* The total, and its parts */}
      <div className="mb-6 rounded-lg border px-4 py-4">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums">{formatBytes(total)}</span>
          <span className="text-sm text-muted-foreground">used by Kuroko</span>
          <span className="flex-1" />
          <button
            onClick={measure}
            disabled={measuring}
            title="Measure again"
            aria-label="Measure again"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60"
          >
            <RefreshCw className={cn("size-3.5", measuring && "animate-spin")} />
          </button>
        </div>
        <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-muted">
          {parts.map((p) => (
            <div key={p.label} className={cn("h-full transition-[width] duration-500", p.color)} style={{ width: `${total ? (p.bytes / total) * 100 : 0}%` }} />
          ))}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          {parts.map((p) => (
            <span key={p.label} className="flex items-center gap-1.5">
              <span className={cn("size-2 rounded-full", p.color)} />
              {p.label} <span className="text-foreground tabular-nums">{formatBytes(p.bytes)}</span>
            </span>
          ))}
        </div>
        {shared > 0 && (
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Plus <span className="text-foreground">{formatBytes(shared)}</span> of dependencies (node_modules) in the copies. They're cloned from your own
            checkouts and share their disk space, so they take almost nothing extra until a task changes them. Finder still shows them at full size.
          </p>
        )}
      </div>

      {/* Task copies */}
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Task copies</h3>
      <div className="mb-2 divide-y rounded-lg border text-sm">
        {withCopies.length === 0 && <p className="px-3 py-2.5 text-muted-foreground">No task has a copy of a repo right now.</p>}
        {withCopies.map((t) => (
          <div key={t.taskId} className="group flex items-start gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate">{t.title}</span>
                {t.completed && <span className="shrink-0 rounded bg-emerald-500/10 px-1.5 text-[11px] text-emerald-300">completed</span>}
              </div>
              <div className="mt-0.5 flex flex-col gap-0.5 text-xs text-muted-foreground">
                {t.repos.map((r) => (
                  <span key={r.name} className="truncate">
                    <span className="font-mono">{r.name}</span>
                    {r.freed ? (
                      " · freed"
                    ) : (
                      <>
                        {r.build > 0 && <> · build output {formatBytes(r.build)}</>} · code {formatBytes(r.code)}
                        {r.dependencies > 0 && <> · dependencies {formatBytes(r.dependencies)}, shared</>}
                      </>
                    )}
                  </span>
                ))}
              </div>
            </div>
            <span className="shrink-0 tabular-nums">{formatBytes(taskBytes(t))}</span>
            <button
              onClick={() => reveal(t.folderPath)}
              title="Show in Finder"
              aria-label={`Show ${t.title} in Finder`}
              className="-my-0.5 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100"
            >
              <FolderOpen className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
      <p className="mb-6 text-xs leading-relaxed text-muted-foreground">
        Build output (like <code>.next</code> or <code>dist</code>) is made again when it's needed. Completing a task frees its copies straight away; reopening it
        brings them back.{without > 0 && ` ${without} other ${without === 1 ? "task works on no repo" : "tasks work on no repo"}, so ${without === 1 ? "it has" : "they have"} no copies.`}
      </p>

      {/* App data */}
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">App data</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <Row label="Chats and history" note="Every chat's messages, tool output and usage" bytes={usage.database} />
        <Row label="Logs" note="What the background process has been doing" bytes={usage.logs} />
        <Row label="Projects and other" note="Project instructions and reference files" bytes={usage.other} />
        <div className="flex items-center gap-3 px-3 py-2.5 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate font-mono">{usage.dataDir}</span>
          <button onClick={() => reveal(usage.dataDir)} className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 transition-colors hover:bg-muted hover:text-foreground">
            <FolderOpen className="size-3.5" /> Show in Finder
          </button>
        </div>
      </div>

      {/* Repos Kuroko cloned (the user's, not counted above) */}
      {usage.clones && (
        <>
          <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Repositories Kuroko cloned</h3>
          <div className="mb-2 rounded-lg border text-sm">
            <div className="flex items-center gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{usage.clones.path}</span>
              <span className="shrink-0 tabular-nums">{formatBytes(usage.clones.bytes)}</span>
              <button onClick={() => reveal(usage.clones!.path)} title="Show in Finder" aria-label="Show in Finder" className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground">
                <FolderOpen className="size-3.5" />
              </button>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">Yours, not counted above: deleting tasks never touches them.</p>
        </>
      )}
    </>
  );
}

function Row({ label, note, bytes }: { label: string; note: string; bytes: number }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div>{label}</div>
        <div className="text-xs text-muted-foreground">{note}</div>
      </div>
      <span className="shrink-0 tabular-nums">{formatBytes(bytes)}</span>
    </div>
  );
}
