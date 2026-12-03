import { useCallback, useEffect, useMemo, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderOpen, Loader2, Search, Trash2 } from "lucide-react";
import { daemon, errorText } from "@/lib/daemon";
import type { SkillInfo } from "@/types";

/** Shown with "~" for the home folder, and without the synced account's long folder name. */
function shortPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, "~").replace(/(\/skills\/synced\/)[^/]+/, "$1…");
}

type Group = { key: string; title: string; note?: string; pluginId?: string | null; skills: SkillInfo[] };

/**
 * Settings → Skills: every skill Claude Code offers outside a project, grouped by
 * where it comes from, plus each repository's own (read from its .claude folder).
 * Yours and a repo's can be moved to the Trash; a plugin's are removed by
 * uninstalling the plugin; claude.ai's are managed on claude.ai (they'd sync back).
 */
export function SkillsSection() {
  const [skills, setSkills] = useState<SkillInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  const load = useCallback(() => {
    daemon
      .skillsList()
      .then((list) => {
        setSkills(list);
        setError(null);
      })
      .catch((err) => setError(errorText(err)));
  }, []);
  useEffect(load, [load]);

  const act = (key: string, run: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    run()
      .catch((err) => setError(errorText(err)))
      .finally(() => {
        setBusy(null);
        setConfirm(null);
        load();
      });
  };

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const shown = (skills ?? []).filter((s) => !q || `${s.name} ${s.description} ${s.plugin ?? ""}`.toLowerCase().includes(q));
    const yours: Group = { key: "yours", title: "Yours", note: "In ~/.claude/skills and ~/.claude/commands.", skills: [] };
    const synced: Group = { key: "claude.ai", title: "From claude.ai", note: "Synced from your claude.ai account. Remove them there: removed here, they'd come back on the next sync.", skills: [] };
    const other: Group = { key: "other", title: "Other", skills: [] };
    const plugins = new Map<string, Group>();
    const repos = new Map<string, Group>();
    for (const s of shown) {
      if (s.source === "yours") yours.skills.push(s);
      else if (s.source === "claude.ai") synced.skills.push(s);
      else if (s.source === "plugin" && s.plugin) {
        const g = plugins.get(s.plugin) ?? { key: `plugin:${s.plugin}`, title: `Plugin: ${s.plugin}`, pluginId: s.pluginId, skills: [] };
        g.pluginId ??= s.pluginId;
        g.skills.push(s);
        plugins.set(s.plugin, g);
      } else if (s.source === "repo" && s.repoId) {
        const g = repos.get(s.repoId) ?? { key: `repo:${s.repoId}`, title: `Repository: ${s.repo}`, note: "In its .claude folder, shared with everyone using the repository.", skills: [] };
        g.skills.push(s);
        repos.set(s.repoId, g);
      } else other.skills.push(s);
    }
    const byName = (a: SkillInfo, b: SkillInfo) => a.name.localeCompare(b.name);
    const az = (a: Group, b: Group) => a.title.localeCompare(b.title);
    const list = [yours, synced, ...[...plugins.values()].sort(az), ...[...repos.values()].sort(az), other];
    for (const g of list) g.skills.sort(byName);
    // "Yours" stays when empty (it says where to add one), unless a search hides it.
    return list.filter((g) => g.skills.length > 0 || (g.key === "yours" && !q));
  }, [skills, filter]);

  const reveal = (path: string) => void revealItemInDir(path).catch((err) => setError(errorText(err)));

  return (
    <>
      <p className="mb-4 text-sm text-muted-foreground">
        Every skill Claude Code has, and where each comes from. Claude uses one by itself when a message calls for it, or you can
        type <code>/name</code>. A repository's own skills (its <code>.claude/skills</code>) are only used in tasks with that
        repository.
      </p>

      <div className="mb-4 flex items-center gap-2 rounded-md border px-2 focus-within:border-sky-500/70">
        <Search className="size-3.5 text-muted-foreground" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Search skills"
          spellCheck={false}
          className="h-8 flex-1 bg-transparent text-sm outline-none"
        />
      </div>

      {!skills && !error && (
        <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Asking Claude Code…
        </div>
      )}
      {error && <p className="mb-3 text-sm whitespace-pre-wrap text-red-400">{error}</p>}
      {skills && filter.trim() && groups.length === 0 && <p className="text-sm text-muted-foreground">No skills match.</p>}

      {skills &&
        groups.map((g) => (
          <section key={g.key} className="mb-6">
            <div className="mb-1 flex min-h-7 items-center gap-2">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {g.title} · {g.skills.length}
              </h3>
              {g.pluginId && (
                <div className="ml-auto flex items-center gap-1">
                  {busy === g.key ? (
                    <Loader2 className="size-4 animate-spin text-muted-foreground" />
                  ) : confirm === g.key ? (
                    <>
                      <span className="mr-1 text-xs text-muted-foreground">
                        Uninstall it, with all {skills.filter((s) => s.pluginId === g.pluginId).length} skills?
                      </span>
                      <button
                        onClick={() => act(g.key, () => daemon.pluginUninstall(g.pluginId!))}
                        className="rounded-md bg-red-500/15 px-2 py-1 text-xs text-red-400 transition-colors hover:bg-red-500/25"
                      >
                        Uninstall
                      </button>
                      <button onClick={() => setConfirm(null)} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted">
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => setConfirm(g.key)}
                      title={`claude plugin uninstall ${g.pluginId}`}
                      className="rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
                    >
                      Uninstall plugin
                    </button>
                  )}
                </div>
              )}
            </div>
            {g.note && <p className="mb-2 text-xs text-muted-foreground">{g.note}</p>}
            <div className="rounded-lg border text-sm">
              {g.skills.length === 0 ? (
                <p className="px-3 py-3 text-muted-foreground">
                  None yet. A skill is a folder with a <code>SKILL.md</code> in <code>~/.claude/skills</code>.
                </p>
              ) : (
                <ul className="divide-y">
                  {g.skills.map((s) => {
                    // A repo's skill can share its name with one elsewhere.
                    const id = s.repoId ? `${s.repoId}/${s.name}` : s.name;
                    return (
                    <li key={id} className="flex items-start gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-xs">
                          /{s.name}
                          {s.argumentHint && <span className="text-muted-foreground"> {s.argumentHint}</span>}
                        </div>
                        {s.description && (
                          <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground" title={s.description}>
                            {s.description}
                          </p>
                        )}
                        {s.path && (
                          <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground/70" title={s.path}>
                            {shortPath(s.path)}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {busy === id ? (
                          <Loader2 className="m-1.5 size-4 animate-spin text-muted-foreground" />
                        ) : confirm === id ? (
                          <>
                            {s.repoId && <span className="mr-1 text-xs text-muted-foreground">A change to commit in {s.repo}.</span>}
                            <button
                              onClick={() => act(id, () => daemon.skillRemove(s.name, s.repoId))}
                              className="rounded-md bg-red-500/15 px-2 py-1 text-xs text-red-400 transition-colors hover:bg-red-500/25"
                            >
                              Move to Trash
                            </button>
                            <button onClick={() => setConfirm(null)} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted">
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            {s.path && (
                              <IconBtn title="Show in Finder" onClick={() => reveal(s.path!)}>
                                <FolderOpen className="size-3.5" />
                              </IconBtn>
                            )}
                            {(s.source === "yours" || s.source === "repo") && (
                              <IconBtn title="Delete (moves it to the Trash)" onClick={() => setConfirm(id)}>
                                <Trash2 className="size-3.5" />
                              </IconBtn>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        ))}
    </>
  );
}

function IconBtn({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  );
}
