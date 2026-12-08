import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Check, ChevronDown, FolderGit2, FolderOpen, Loader2, MessageSquare, Pencil, Plus, Trash2, X } from "lucide-react";
import { ItemIcon } from "@/lib/appearance";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { StatusDot } from "@/components/StatusBadge";
import { RemoveProjectDialog } from "@/components/RemoveProjectDialog";
import { Markdown } from "@/components/chat/Markdown";
import { cn } from "@/lib/utils";
import { daemon, errorText } from "@/lib/daemon";
import type { Project, Repo, Task } from "@/types";

interface Props {
  project: Project;
  repos: Repo[];
  tasks: Task[];
  onOpenTask: (id: string) => void;
  onOpenRepo: (id: string) => void;
  onNewTask: () => void;
  onRemoved: () => void;
  /** Opens the icon and colour picker. */
  onEditAppearance: () => void;
  onError: (message: string) => void;
}

export function ProjectView({ project, repos, tasks, onOpenTask, onOpenRepo, onNewTask, onRemoved, onEditAppearance, onError }: Props) {
  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  const [title, setTitle] = useState(project.title);
  const [notes, setNotes] = useState<string | null>(null);
  const [savedNotes, setSavedNotes] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Shown formatted; click it (or Edit) to change the Markdown underneath.
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    setTitle(project.title);
  }, [project.id, project.title]);

  useEffect(() => {
    setNotes(null);
    setEditing(false);
    daemon
      .getProjectNotes(project.id)
      .then((n) => {
        setNotes(n);
        setSavedNotes(n);
      })
      .catch((err) => onError(errorText(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const dirty = notes !== null && notes !== savedNotes;

  const saveNotes = async () => {
    if (notes === null || !dirty) return;
    const text = notes;
    setSaving(true);
    try {
      await daemon.setProjectNotes(project.id, text);
      setSavedNotes(text);
    } catch (err) {
      onError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  // Saves by itself a moment after you stop typing (and on leaving the box or ⌘S).
  const saveRef = useRef(saveNotes);
  saveRef.current = saveNotes;
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => void saveRef.current(), 800);
    return () => clearTimeout(t);
  }, [notes, dirty]);
  // Leaving the project with changes still waiting: save them to that project.
  // (Read from what was last on screen, which still belongs to the old project.)
  const shown = useRef({ projectId: project.id, notes, savedNotes });
  useEffect(() => {
    shown.current = { projectId: project.id, notes, savedNotes };
  });
  useEffect(() => {
    const id = project.id;
    return () => {
      const { projectId, notes: n, savedNotes: saved } = shown.current;
      if (projectId === id && n !== null && n !== saved) void daemon.setProjectNotes(id, n).catch(() => {});
    };
  }, [project.id]);

  const saveTitle = async () => {
    if (title.trim() && title.trim() !== project.title) {
      await daemon.updateProject(project.id, { title }).catch((err) => onError(errorText(err)));
    } else {
      setTitle(project.title);
    }
  };

  // The repos this project's tasks have worked on (Kuroko adds them as tasks use them).
  const projectRepos = project.defaultRepoIds.map((id) => repos.find((r) => r.id === id)).filter((r): r is Repo => !!r);
  const tasksUsing = (repoId: string) => projectTasks.filter((t) => t.repos.some((r) => r.repoId === repoId)).length;
  const forgetRepo = (repoId: string) =>
    daemon
      .updateProject(project.id, { defaultRepoIds: project.defaultRepoIds.filter((id) => id !== repoId) })
      .catch((err) => onError(errorText(err)));

  // Branch names for the project's tasks: saved on leaving the field.
  const [template, setTemplate] = useState(project.branchTemplate ?? "");
  useEffect(() => setTemplate(project.branchTemplate ?? ""), [project.branchTemplate]);
  const saveTemplate = () => {
    if (template.trim() === (project.branchTemplate ?? "")) return;
    daemon.updateProject(project.id, { branchTemplate: template }).catch((err) => {
      onError(errorText(err));
      setTemplate(project.branchTemplate ?? "");
    });
  };

  // Removing asks first.
  const [confirmRemove, setConfirmRemove] = useState(false);
  const remove = () => setConfirmRemove(true);

  return (
    <div className="flex h-full flex-col">
      <RemoveProjectDialog project={confirmRemove ? project : null} tasks={projectTasks} onOpenChange={setConfirmRemove} onRemoved={onRemoved} />
      <header className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
        <button
          onClick={onEditAppearance}
          title="Icon and colour"
          className="-mr-1.5 flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted"
        >
          <ItemIcon icon={project.icon} color={project.color} className="size-4" />
        </button>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          className="h-7 max-w-xs border-transparent bg-transparent px-1 text-sm font-medium shadow-none hover:border-input dark:bg-transparent"
        />
        <div className="flex-1" />
        <Button size="sm" className="h-7 shrink-0 gap-1.5 text-xs" onClick={onNewTask}>
          <Plus className="size-3.5" /> New task
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          onClick={remove}
          title={
            projectTasks.length
              ? "Remove project: keep its tasks or delete them too (its folder stays on disk)"
              : "Remove project (its folder with notes and docs stays on disk)"
          }
        >
          <Trash2 className="size-3.5" />
        </Button>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-3xl space-y-4 p-6">
          {/* Shared instructions */}
          <div className="overflow-hidden rounded-lg border transition-colors focus-within:border-sky-500/50">
            <div className="flex items-center gap-4 border-b bg-muted/20 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">Shared instructions</div>
                <div className="text-xs text-muted-foreground">
                  Every agent in this project reads this (<code className="font-mono">CLAUDE.md</code> in the project folder).
                </div>
              </div>
              {/* Saves itself; this only says where things stand. */}
              <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title="Saves automatically · ⌘S saves now">
                {saving ? (
                  <><Loader2 className="size-3.5 animate-spin" /> Saving…</>
                ) : dirty ? (
                  <><span className="size-1.5 rounded-full bg-amber-400" /> Edited</>
                ) : notes !== null ? (
                  <span key="saved" className="flex items-center gap-1.5 duration-200 animate-in fade-in-0">
                    <Check className="size-3.5 text-emerald-500" /> Saved
                  </span>
                ) : null}
              </span>
              {notes !== null && (
                <Button variant="ghost" size="sm" className="-my-1 -mr-2 h-7 gap-1.5 text-xs"
                  // Keep the box focused until the click lands (WebKit doesn't focus buttons, so its blur would close the box first).
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => (editing ? (void saveNotes(), setEditing(false)) : setEditing(true))}>
                  {editing ? <Check className="size-3.5" /> : <Pencil className="size-3.5" />}
                  {editing ? "Done" : "Edit"}
                </Button>
              )}
            </div>
            {!editing && notes !== null ? (
              <NotesPreview text={notes} onEdit={() => setEditing(true)} />
            ) : (
            <Textarea
              autoFocus={editing}
              // Opened to edit: the cursor at the end, ready to add to it.
              onFocus={(e) => editing && e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
              value={notes ?? ""}
              disabled={notes === null}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={(e) => {
                void saveNotes();
                // Back to the formatted view, unless focus moved within the box.
                if (!e.currentTarget.closest(".rounded-lg")?.contains(e.relatedTarget as Node | null)) setEditing(false);
              }}
              onKeyDown={(e) => {
                if (e.metaKey && e.key === "s") {
                  e.preventDefault();
                  saveNotes();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  void saveNotes();
                  setEditing(false);
                }
              }}
              placeholder={notes === null ? "Loading…" : ""}
              className="min-h-64 resize-y rounded-none border-0 px-4 py-3 font-mono text-xs leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
            />
            )}
          </div>

          {/* Reference files */}
          <div className="flex items-center justify-between rounded-lg border px-4 py-3">
            <div>
              <div className="text-sm font-medium">Reference files</div>
              <div className="text-xs text-muted-foreground">
                Specs, API docs, designs… Agents can read anything in the project's <code>docs/</code> folder.
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7 shrink-0 gap-1.5 text-xs"
              onClick={() => revealItemInDir(`${project.folderPath}/docs`).catch((err) => onError(errorText(err)))}
            >
              <FolderOpen className="size-3.5" /> Open docs folder
            </Button>
          </div>

          {/* Branch names */}
          <div className="rounded-lg border px-4 py-3">
            <div className="flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">Branch names</div>
                <div className="text-xs text-muted-foreground">
                  How this project's tasks name their branches. <code>{"{ticket}"}</code> is the ticket in the task's title (EEAC-435),{" "}
                  <code>{"{n}"}</code> its number, <code>{"{slug}"}</code> the rest of the title; or just a prefix, like <code>feature/</code>.
                  Empty: a rule written in the repo (its CLAUDE.md, CONTRIBUTING or pull request template) or this project's
                  instructions, else <code>agent/&lt;task&gt;</code>.
                </div>
              </div>
              <Input
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
                onBlur={saveTemplate}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                placeholder="EEAC-{n}-{slug}"
                spellCheck={false}
                className="h-7 w-52 shrink-0 font-mono text-xs"
              />
            </div>
          </div>

          {/* Repositories */}
          <div className="rounded-lg border">
            <div className="border-b px-4 py-2">
              <div className="text-sm font-medium">
                Repositories <span className="text-muted-foreground">· {projectRepos.length}</span>
              </div>
              <div className="text-xs text-muted-foreground">
                Kuroko adds a repository here when a task in this project works on it. New tasks are told about these.
              </div>
            </div>
            {projectRepos.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">None yet.</p>
            ) : (
              <ul className="divide-y">
                {projectRepos.map((r) => {
                  const n = tasksUsing(r.id);
                  return (
                    <li key={r.id} className="group relative">
                      <button
                        onClick={() => onOpenRepo(r.id)}
                        className="flex w-full items-center gap-3 px-4 py-2 pr-11 text-left text-sm hover:bg-muted/50"
                      >
                        <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="shrink-0">{r.name}</span>
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground" title={r.repoPath}>
                          {r.repoPath}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {n === 0 ? "not in use" : n === 1 ? "1 task" : `${n} tasks`}
                        </span>
                      </button>
                      <button
                        onClick={() => forgetRepo(r.id)}
                        title="Remove from this project (the repository and its tasks stay)"
                        aria-label={`Remove ${r.name} from this project`}
                        className="absolute top-1/2 right-3 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Tasks */}
          <div className="rounded-lg border">
            <div className="border-b px-4 py-2 text-sm font-medium">
              Tasks <span className="text-muted-foreground">· {projectTasks.length}</span>
            </div>
            {projectTasks.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">None yet.</p>
            ) : (
              <ul className="divide-y">
                {projectTasks.map((t) => (
                  <li key={t.id}>
                    <button
                      onClick={() => onOpenTask(t.id)}
                      className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-muted/50"
                    >
                      <StatusDot status={t.status} />
                      {/* An empty slot without an icon, so the titles line up. */}
                      {t.icon ? <ItemIcon icon={t.icon} color={t.color} fallback={MessageSquare} /> : <span className="size-3.5 shrink-0" />}
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <span className="max-w-[45%] shrink-0 truncate font-mono text-[11px] text-muted-foreground" title={t.branch || "No changes yet, so no branch yet"}>
                        {t.branch || "no branch yet"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-center text-xs text-muted-foreground">
            Folder: <code className="font-mono">{project.folderPath}</code>
          </p>
        </div>
      </ScrollArea>
    </div>
  );
}

/** Instructions this tall or less show whole; taller ones fold to their start. */
const FOLD_AT = 260;
const FOLDED = 180;

/**
 * The shared instructions, formatted. Long ones fold to their start, faded, with
 * "Show all" to open them. Clicking the text (not a link) edits it.
 */
function NotesPreview({ text, onEdit }: { text: string; onEdit: () => void }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    setHeight(el.offsetHeight);
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const long = height > FOLD_AT;
  if (!text.trim()) {
    return (
      <button onClick={onEdit} className="block w-full px-4 py-6 text-left text-sm text-muted-foreground transition-colors hover:bg-muted/30">
        No shared instructions yet. Click to write some (Markdown works).
      </button>
    );
  }
  return (
    <div>
      <div
        style={long ? { maxHeight: open ? height : FOLDED } : undefined}
        className={cn(
          "cursor-text overflow-hidden transition-[max-height] duration-300 ease-in-out motion-reduce:transition-none",
          long && !open && "[mask-image:linear-gradient(to_bottom,black_50%,transparent)]",
        )}
        onClick={(e) => {
          // A link or selected text: not a request to edit.
          if ((e.target as HTMLElement).closest("a, button") || String(window.getSelection() ?? "")) return;
          onEdit();
        }}
        title="Click to edit"
      >
        <div ref={inner} className="px-4 py-3">
          <Markdown text={text} drafts={false} className="[&>:first-child]:mt-0 [&>:last-child]:mb-0" />
        </div>
      </div>
      {long && (
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-center justify-center gap-1 border-t py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/30 hover:text-foreground"
        >
          {open ? "Show less" : "Show all"}
          <ChevronDown className={cn("size-3.5 transition-transform duration-300", open && "rotate-180")} />
        </button>
      )}
    </div>
  );
}
