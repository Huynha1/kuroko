// Browser preview: lets the UI run in a normal browser (e.g. Chrome at
// http://localhost:1420) for visual review, with sample data instead of the
// daemon. Only loaded by `npm run dev` outside Tauri; never in the real app or
// a production build. Terminals can't run here, so they show an error.

import { mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { Project, Repo, Snapshot, Task } from "@/types";

const now = new Date().toISOString();
const id = () => crypto.randomUUID();

const repos: Repo[] = [
  { id: "r1", name: "web-app", repoPath: "/Users/you/code/web-app", createdAt: now },
  { id: "r2", name: "payments-api", repoPath: "/Users/you/code/payments-api", createdAt: now },
  { id: "r3", name: "design-system", repoPath: "/Users/you/code/design-system", createdAt: now },
];

const project = (pid: string, title: string, icon: string | null, color: string | null, repoIds: string[]): Project => ({
  id: pid,
  name: title.toLowerCase().replace(/\W+/g, "-"),
  title,
  folderPath: `/Users/you/.agent-orchestrator/projects/${pid}`,
  defaultRepoIds: repoIds,
  icon,
  color,
  createdAt: now,
});

const projects: Project[] = [
  project("p1", "Checkout revamp", "cart", "sky", ["r1", "r2"]),
  project("p2", "Design refresh", "palette", "pink", ["r3"]),
  project("p3", "Empty project", null, null, []),
];

let port = 4100;
const task = (
  title: string,
  projectId: string | null,
  repoIds: string[],
  status: Task["status"],
  icon: string | null = null,
  color: string | null = null,
): Task => {
  const name = title.toLowerCase().replace(/\W+/g, "-").slice(0, 30);
  const folder = projectId
    ? `/Users/you/.agent-orchestrator/projects/${projectId}/tasks/${name}`
    : `/Users/you/.agent-orchestrator/tasks/${name}`;
  return {
    id: `t-${name}`, // stable across reloads, so saved tab layouts still apply
    name,
    title,
    ticketKey: /^[A-Z]+-\d+/.exec(title)?.[0] ?? null,
    projectId,
    status,
    branch: repoIds.length ? `agent/${name}` : "",
    folderPath: folder,
    tmuxSession: name,
    port: port++,
    sessionId: null,
    label: null,
    urgent: false,
    repos: repoIds.map((repoId) => ({
      repoId,
      worktreePath: `${folder}/${repos.find((r) => r.id === repoId)!.name}`,
      baseBranch: "main",
      branched: true,
    })),
    icon,
    color,
    createdAt: now,
    updatedAt: now,
  };
};

const tasks: Task[] = [
  task("PAY-412 Fix checkout total rounding", "p1", ["r1", "r2"], "needs_approval", "bug", "red"),
  task("PAY-398 Apple Pay button", "p1", ["r1"], "running", "credit-card", "green"),
  task("PAY-377 Refund webhook retries", "p1", ["r2"], "idle"),
  task("New colour tokens", "p2", ["r3"], "done", "sparkles", "violet"),
  task("Research: tmux vs zellij", null, [], "idle"),
  task("A task with a really long title that should truncate nicely in the sidebar", null, ["r1"], "error"),
];

// A task whose repos have no changes yet: no branch.
tasks[2].branch = "";
tasks[2].repos.forEach((r) => (r.branched = false));
tasks[0].label = "blocked";
tasks[0].urgent = true;
tasks[1].label = "in-progress";
tasks[2].label = "in-review";
tasks[3].label = "done";

const snapshot = (): Snapshot => ({ projects, repos, tasks });
const changed = () => void emit("daemon-event", { event: "state", snapshot: snapshot() });
const findTask = (taskId: unknown) => {
  const t = tasks.find((x) => x.id === taskId);
  if (!t) throw new Error("Task not found");
  return t;
};

function handle(method: string, p: Record<string, unknown>): unknown {
  switch (method) {
    case "state":
      return snapshot();
    case "tasks.createChat": {
      const t = task("New chat", null, [], "idle");
      tasks.unshift(t);
      return t;
    }
    case "tasks.create": {
      const t = task(String(p.title), (p.projectId as string) || null, (p.repoIds as string[]) ?? [], "idle");
      t.branch = ""; // like the daemon: no branch until there are changes
      t.repos.forEach((r) => (r.branched = false));
      tasks.unshift(t);
      return t;
    }
    case "tasks.rename":
      return Object.assign(findTask(p.taskId), { title: String(p.title) });
    case "tasks.setProject":
      return Object.assign(findTask(p.taskId), { projectId: (p.projectId as string) || null });
    case "tasks.addRepo": {
      const t = findTask(p.taskId);
      t.repos.push({ repoId: String(p.repoId), worktreePath: `${t.folderPath}/repo`, baseBranch: "main", branched: false });
      return t;
    }
    case "tasks.remove":
      tasks.splice(tasks.indexOf(findTask(p.taskId)), 1);
      return null;
    case "tasks.syncBranches":
      return false;
    case "tasks.setUrgent":
      findTask(p.taskId).urgent = p.urgent === true;
      return null;
    case "tasks.setLabel":
      findTask(p.taskId).label = (p.label as Task["label"]) ?? null;
      return null;
    case "appearance.set": {
      const list: (Task | Project)[] = p.kind === "task" ? tasks : projects;
      const item = list.find((x) => x.id === p.id);
      if (item) Object.assign(item, { icon: p.icon ?? null, color: p.color ?? null });
      return null;
    }
    case "projects.create": {
      const pr = project(id(), String(p.title), null, null, (p.defaultRepoIds as string[]) ?? []);
      projects.push(pr);
      return pr;
    }
    case "projects.update": {
      const pr = projects.find((x) => x.id === p.projectId)!;
      if (typeof p.title === "string") pr.title = p.title;
      if (Array.isArray(p.defaultRepoIds)) pr.defaultRepoIds = p.defaultRepoIds as string[];
      return pr;
    }
    case "projects.remove":
      projects.splice(projects.findIndex((x) => x.id === p.projectId), 1);
      return null;
    case "projects.getNotes":
      return "# Project notes\n\nShared instructions for every task in this project.\n";
    case "projects.setNotes":
      return null;
    case "repos.info":
      return { branch: "main", changedFiles: 0, lastCommit: "Fix typo in README" };
    case "repos.remove":
      repos.splice(repos.findIndex((x) => x.id === p.repoId), 1);
      return null;
    case "terminals.create":
      return `${findTask(p.taskId).tmuxSession}__2`;
    case "terminals.attach":
      throw new Error("Terminals don't run in the browser preview.");
    case "terminals.close":
      return null;
    default:
      throw new Error(`Not available in the browser preview: ${method}`);
  }
}

const MUTATIONS = /^(tasks|projects|repos|appearance)\.(?!info|getNotes)/;

export function installBrowserPreview() {
  mockIPC(
    (cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      if (cmd === "daemon_request") {
        const method = String(args.method);
        const result = handle(method, (args.params as Record<string, unknown>) ?? {});
        if (MUTATIONS.test(method)) setTimeout(changed, 0);
        return result;
      }
      if (cmd.startsWith("plugin:opener|") || cmd.startsWith("plugin:dialog|")) return null;
      if (cmd === "plugin:app|version") return "0.1.0 (browser preview)";
      if (cmd === "plugin:path|resolve_directory") return "/Users/you";
      if (cmd === "plugin:path|join") return ((args.paths as string[]) ?? []).join("/");
      if (cmd.startsWith("pty_")) throw new Error("Terminals don't run in the browser preview.");
      return null;
    },
    { shouldMockEvents: true },
  );
  // Browser tabs fall back to a frame here: native webviews need the real app.
  (window as unknown as { __AO_PREVIEW__?: boolean }).__AO_PREVIEW__ = true;
  console.info("[preview] Browser preview: sample data, no daemon.");
}
