// Placeholder data for Phase 1. Replaced by the daemon + SQLite in Phase 2.
import type { ChatItem, Project, Task } from "@/types";

const wt = (repo: string, task: string) => `~/.agent-orchestrator/worktrees/${repo}/${task}`;

export const projects: Project[] = [
  { id: "p1", name: "agent-orchestrator", repoPath: "~/projects/agent-orchestrator" },
  { id: "p2", name: "car-tracker", repoPath: "~/projects/car-tracker" },
];

export const tasks: Task[] = [
  { id: "t1", projectId: "p1", title: "Daemon socket protocol", status: "running", branch: "agent/daemon-socket", worktreePath: wt("agent-orchestrator", "daemon-socket"), tmuxSession: "daemon-socket" },
  { id: "t2", projectId: "p1", title: "Sidebar status badges", status: "needs_approval", branch: "agent/sidebar-badges", worktreePath: wt("agent-orchestrator", "sidebar-badges"), tmuxSession: "sidebar-badges", unread: true },
  { id: "t3", projectId: "p1", title: "Spike: SDK handoff", status: "done", branch: "agent/hello", worktreePath: wt("agent-orchestrator", "hello"), tmuxSession: "hello" },
  { id: "t4", projectId: "p2", title: "Fix trip import", status: "idle", branch: "agent/trip-import", worktreePath: wt("car-tracker", "trip-import"), tmuxSession: "trip-import" },
];

export const chat: Record<string, ChatItem[]> = {
  t2: [
    { kind: "user", id: "1", text: "Add live status badges to the sidebar task list." },
    { kind: "assistant", id: "2", text: "I'll add a `StatusBadge` component and use it in each task row." },
    { kind: "tool", id: "3", name: "Read", summary: "src/components/Sidebar.tsx", result: "142 lines" },
    { kind: "tool", id: "4", name: "Write", summary: "src/components/StatusBadge.tsx", result: "File created" },
    { kind: "approval", id: "5", tool: "Bash", detail: "npm install lucide-react" },
  ],
  t3: [
    { kind: "user", id: "1", text: "Create HELLO.md with a one-line greeting, then run ls -la" },
    { kind: "tool", id: "2", name: "Write", summary: "HELLO.md", result: "File created successfully" },
    { kind: "tool", id: "3", name: "Bash", summary: "ls -la", result: ".git  HELLO.md" },
    { kind: "assistant", id: "4", text: "I created `HELLO.md` containing the line `Hello, world! 👋`." },
    { kind: "result", id: "5", summary: "success · 3 turns · 33s" },
  ],
};
