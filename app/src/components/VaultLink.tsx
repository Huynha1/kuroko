import { useEffect, useState } from "react";
import { homeDir } from "@tauri-apps/api/path";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Loader2 } from "lucide-react";
import { ObsidianIcon } from "@/components/ObsidianIcon";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { Vault, VaultsInfo } from "@/types";

/** A folder picked in the Finder dialog, for a vault Obsidian doesn't list. */
async function pickFolder(): Promise<string | null> {
  const home = await homeDir().catch(() => "");
  const dir = await openDialog({ directory: true, title: "Choose your Obsidian vault's folder", defaultPath: home || undefined }).catch(() => null);
  return typeof dir === "string" ? dir : null;
}

const tilde = (p: string, home: string) => (home && p.startsWith(home) ? `~${p.slice(home.replace(/\/$/, "").length)}` : p);

/** The vaults, read once on mount (and again on `refresh`). */
export function useVaults() {
  const [info, setInfo] = useState<VaultsInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    daemon.vaults().then(
      (i) => {
        setInfo(i);
        setError(null);
      },
      (err) => setError(errorText(err)),
    );
  useEffect(() => {
    void refresh();
  }, []);
  return { info, setInfo, error, refresh };
}

/**
 * Links a vault: the ones Obsidian knows on this Mac are offered ("Found your vault…"),
 * else a folder is chosen. Used by Settings → Obsidian, the side panel's Obsidian tab
 * and a note link clicked before any vault is linked.
 */
export function LinkVault({ info, onLinked, className }: { info: VaultsInfo | null; onLinked: (info: VaultsInfo) => void; className?: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [home, setHome] = useState("");
  useEffect(() => {
    void homeDir().then(setHome, () => {});
  }, []);
  const link = async (path: string) => {
    setBusy(path);
    setError(null);
    try {
      onLinked(await daemon.linkVault(path));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const choose = async () => {
    const dir = await pickFolder();
    if (dir) await link(dir);
  };
  if (!info) {
    return (
      <div className={cn("flex items-center gap-2 text-sm text-muted-foreground", className)}>
        <Loader2 className="size-4 animate-spin" /> Looking for your vault…
      </div>
    );
  }
  const found = info.detected;
  return (
    <div className={cn("space-y-3 text-sm", className)}>
      {info.missing && (
        <p className="text-xs text-amber-400">
          The linked vault's folder isn't there any more ({tilde(info.missing, home)}). Link it again where it is now.
        </p>
      )}
      {found.length === 1 ? (
        <p className="leading-relaxed text-muted-foreground">
          Found your vault <span className="font-medium text-foreground">{found[0].name}</span>{" "}
          <span className="font-mono text-xs">({tilde(found[0].path, home)})</span>. Use it?
        </p>
      ) : found.length > 1 ? (
        <p className="leading-relaxed text-muted-foreground">Obsidian has these vaults on this Mac. Which one is yours?</p>
      ) : (
        <p className="leading-relaxed text-muted-foreground">Obsidian doesn't list a vault on this Mac. Choose your vault's folder.</p>
      )}
      {found.length > 1 && (
        <div className="divide-y rounded-lg border">
          {found.map((v: Vault) => (
            <button
              key={v.path}
              disabled={!!busy}
              onClick={() => void link(v.path)}
              className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-muted disabled:opacity-60"
            >
              <ObsidianIcon className="size-4" />
              <span className="font-medium">{v.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{tilde(v.path, home)}</span>
              {busy === v.path && <Loader2 className="size-3.5 animate-spin" />}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {found.length === 1 && (
          <button
            disabled={!!busy}
            onClick={() => void link(found[0].path)}
            className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:opacity-60"
          >
            {busy === found[0].path && <Loader2 className="size-3.5 animate-spin" />}
            Link {found[0].name}
          </button>
        )}
        <button
          disabled={!!busy}
          onClick={() => void choose()}
          className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors hover:bg-muted disabled:opacity-60"
        >
          <FolderOpen className="size-3.5" /> {found.length ? "Choose another folder…" : "Choose folder…"}
        </button>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}

/** Settings → Obsidian. */
export function ObsidianSection() {
  const { info, setInfo, error } = useVaults();
  const [home, setHome] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  useEffect(() => {
    void homeDir().then(setHome, () => {});
  }, []);
  const change = async () => {
    const dir = await pickFolder();
    if (!dir) return;
    setActionError(null);
    await daemon.linkVault(dir).then(setInfo, (err) => setActionError(errorText(err)));
  };
  const unlink = () => {
    setActionError(null);
    void daemon.unlinkVault().then(setInfo, (err) => setActionError(errorText(err)));
  };
  return (
    <>
      <p className="mb-4 text-sm leading-relaxed text-muted-foreground">
        Link your Obsidian vault to read its notes in a task's side panel (Obsidian tab), and to open note links from a chat there.
        Notes are read-only in Kuroko: <span className="text-foreground">Open in Obsidian</span> is for editing.
      </p>
      {error && <p className="mb-4 text-sm text-red-400">{error}</p>}
      {info?.linked ? (
        <div className="mb-6 divide-y rounded-lg border text-sm">
          <div className="flex items-center gap-3 px-3 py-2.5">
            <ObsidianIcon className="size-4" />
            <span className="font-medium">{info.linked.name}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={info.linked.path}>
              {tilde(info.linked.path, home)}
            </span>
            <button onClick={() => void change()} className="shrink-0 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted">
              Change…
            </button>
            <button onClick={unlink} className="shrink-0 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
              Unlink
            </button>
          </div>
          <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
            Links to Markdown files in a task's folder or one of your repositories open in the side panel too; they don't need a vault.
          </p>
        </div>
      ) : (
        <div className="mb-6 rounded-lg border p-4">
          <LinkVault info={info} onLinked={setInfo} />
        </div>
      )}
      {actionError && <p className="mb-6 text-sm text-red-400">{actionError}</p>}
    </>
  );
}
