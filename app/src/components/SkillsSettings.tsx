import { useCallback, useEffect, useMemo, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FileText, FolderOpen, Loader2, Search, Sparkles, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Markdown } from "@/components/chat/Markdown";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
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
  const [viewing, setViewing] = useState<SkillInfo | null>(null);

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
                      <div
                        className={cn("min-w-0 flex-1", s.path && "cursor-pointer")}
                        onClick={() => s.path && setViewing(s)}
                        title={s.path ? "Open it" : undefined}
                      >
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
                              <IconBtn title="Open it: see its files, or ask Claude to change it" onClick={() => setViewing(s)}>
                                <FileText className="size-3.5" />
                              </IconBtn>
                            )}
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
      {viewing && <SkillViewer skill={viewing} onClose={() => setViewing(null)} onReveal={reveal} />}
    </>
  );
}

/** What it says to Claude when you ask it to change a skill. */
function changePrompt(s: SkillInfo, ask: string): string {
  const where = s.repoId ? ` It's in the ${s.repo} repository: leave the change uncommitted, for me to look over.` : "";
  return [
    `Change my Claude Code skill \`/${s.name}\`, at ${s.path}.${where}`,
    "",
    ask.trim(),
    "",
    "Read its files first. Keep its SKILL.md front matter valid (its name, and a description that says when to use it), then tell me what you changed.",
  ].join("\n");
}

/**
 * A skill opened from Settings → Skills: its files (SKILL.md first, rendered), and for
 * your own or a repo's, a box to ask Claude to change it. That starts a new chat with
 * the request, and goes to it.
 */
function SkillViewer({ skill, onClose, onReveal }: { skill: SkillInfo; onClose: () => void; onReveal: (path: string) => void }) {
  const [files, setFiles] = useState<{ rel: string; size: number }[] | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [text, setText] = useState<string | null | undefined>(undefined); // undefined: loading; null: can't show
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState("");
  const [asking, setAsking] = useState(false);
  const path = skill.path!;
  // Plugin skills come back as they were when the plugin updates, claude.ai's on the next sync.
  const editable = skill.source === "yours" || skill.source === "repo";

  useEffect(() => {
    daemon
      .skillFiles(path)
      .then((f) => {
        setFiles(f);
        setFile(f[0]?.rel ?? null);
      })
      .catch((err) => setError(errorText(err)));
  }, [path]);
  useEffect(() => {
    if (!file) return;
    setText(undefined);
    daemon
      .skillReadFile(path, file)
      .then(setText)
      .catch((err) => setError(errorText(err)));
  }, [path, file]);

  const submit = async () => {
    if (!ask.trim() || asking) return;
    setAsking(true);
    setError(null);
    try {
      const task = await daemon.createChat();
      const chat = await daemon.openChat(task.id, "main");
      await daemon.sendMessage(chat.id, changePrompt(skill, ask));
      window.dispatchEvent(new CustomEvent("ao:open-task", { detail: task.id }));
      onClose();
    } catch (err) {
      setError(errorText(err));
      setAsking(false);
    }
  };

  const md = file?.endsWith(".md");
  const front = md && text ? text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/) : null;
  const body = front && text ? text.slice(front[0].length) : text;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[85vh] flex-col gap-0 p-0 sm:max-w-4xl">
        <DialogHeader className="border-b px-5 py-3.5">
          <DialogTitle className="flex items-center gap-2 font-mono text-sm">
            /{skill.name}
            <button
              onClick={() => onReveal(path)}
              title="Show in Finder"
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <FolderOpen className="size-3.5" />
            </button>
          </DialogTitle>
          <DialogDescription className="truncate font-mono text-[11px]" title={path}>
            {shortPath(path)}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1">
          {files && files.length > 1 && (
            <ul className="w-52 shrink-0 overflow-y-auto border-r py-1.5 text-xs">
              {files.map((f) => (
                <li key={f.rel}>
                  <button
                    onClick={() => setFile(f.rel)}
                    title={f.rel}
                    className={cn(
                      "block w-full truncate px-3 py-1 text-left font-mono transition-colors hover:bg-muted",
                      f.rel === file ? "bg-muted text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {f.rel}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="min-w-0 flex-1 overflow-y-auto px-5 py-4">
            {error && <p className="mb-3 text-sm whitespace-pre-wrap text-red-400">{error}</p>}
            {text === undefined && !error && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
            {text === null && <p className="text-sm text-muted-foreground">This file can't be shown here (it's binary, or over 1 MB).</p>}
            {front && <pre className="mb-4 rounded-md border bg-muted/40 px-3 py-2 font-mono text-[11px] whitespace-pre-wrap text-muted-foreground">{front[1]}</pre>}
            {typeof body === "string" &&
              (md ? (
                <Markdown text={body} drafts={false} />
              ) : (
                <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap">{body}</pre>
              ))}
          </div>
        </div>
        <div className="border-t px-5 py-3">
          {editable ? (
            <div className="flex items-end gap-2">
              <textarea
                value={ask}
                onChange={(e) => setAsk(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || !e.shiftKey) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                rows={2}
                placeholder="Ask Claude to change this skill… (opens a new chat)"
                className="min-h-0 flex-1 resize-none rounded-md border bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-sky-500/70"
              />
              <button
                disabled={!ask.trim() || asking}
                onClick={() => void submit()}
                className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
              >
                {asking ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                Ask Claude
              </button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {skill.source === "plugin"
                ? "Part of a plugin: a change here would be undone when the plugin updates."
                : skill.source === "claude.ai"
                  ? "Synced from claude.ai: change it there, or it comes back as it was on the next sync."
                  : "Read only."}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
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
