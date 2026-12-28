// Browser preview: lets the UI run in a normal browser (e.g. Chrome at
// http://localhost:1420) for visual review, with sample data instead of the
// daemon. Only loaded by `npm run dev` outside Tauri; never in the real app or
// a production build. Terminals can't run here, so they show an error.

import { mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { AgentSettings, ApprovalRequest, Chat, ChatEntry, PortkeyGateway, Project, Repo, SkillInfo, Snapshot, Task } from "@/types";

/** When the preview loaded: the sample background tasks' start times count from here. */
const PREVIEW_START = Date.now();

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
  branchTemplate: null,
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
    // Stable across reloads, so saved tab layouts still apply; untitled ones (⌘T) each get their own.
    id: name ? `t-${name}` : `t-untitled-${Math.random().toString(36).slice(2, 8)}`,
    name,
    title,
    ticketKey: /^[A-Z]+-\d+/.exec(title)?.[0] ?? null,
    projectId,
    status,
    branch: repoIds.length ? `agent/${name}` : "",
    branches: repoIds.length ? [`agent/${name}`] : [],
    folderPath: folder,
    tmuxSession: name,
    port: port++,
    sessionId: null,
    label: null,
    urgent: false,
    completedAt: null,
    repos: repoIds.map((repoId) => ({
      repoId,
      worktreePath: `${folder}/${repos.find((r) => r.id === repoId)!.name}`,
      baseBranch: "main",
      branched: true,
      freed: false,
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
  { ...task("Old spike: SSE vs websockets", null, [], "idle"), completedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() },
];

// A task whose repos have no changes yet: no branch.
tasks[2].branch = "";
tasks[2].repos.forEach((r) => (r.branched = false));
tasks[0].label = "blocked";
tasks[0].urgent = true;
tasks[1].label = "in-progress";
tasks[2].label = "in-review";
// What's left to do in git, shown under the task in the sidebar.
tasks[2].git = { uncommitted: 0, unpushed: 2, behind: 1, base: "main" };
tasks[3].git = { uncommitted: 3, unpushed: 0, behind: 0, base: "main" };
// Dev servers: one in a terminal, one Claude started in the background.
tasks[2].devServers = [
  { pid: 4101, ports: [5173], command: "node", terminal: { session: tasks[2].tmuxSession, name: "Terminal" }, since: new Date(Date.now() - 12 * 60_000).toISOString() },
  { pid: 4102, ports: [8080], command: "dotnet", terminal: null, since: new Date(Date.now() - 3 * 60_000).toISOString() },
];
tasks[3].label = "done";

// Chats: the first task's main chat has a sample conversation, ending on an approval.
const chats: Chat[] = [];
const histories = new Map<string, ChatEntry[]>();
const approvals: ApprovalRequest[] = [];

function longHistory(): ChatEntry[] {
  const at = new Date().toISOString();
  const sdk = (data: unknown) => ({ kind: "sdk" as const, data });
  const list: { kind: ChatEntry["kind"]; data: unknown }[] = [];
  let id = 0;
  const tools = (count: number) => {
    for (let k = 0; k < count; k++) {
      const tu = `lt-${++id}`;
      list.push(sdk({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: tu, name: "Bash", input: { command: `git grep -n "step ${id}"` } }] } }));
      list.push(sdk({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: tu, content: `match ${id}` }] } }));
    }
  };
  // localStorage "preview:longChat" = "big": the shape of a heavy real chat (~1,800 entries,
  // a few dozen results the daemon has cut to 100,000 characters).
  const big = localStorage.getItem("preview:longChat") === "big";
  if (big) {
    for (let turn = 1; turn <= 60; turn++) {
      list.push({ kind: "user", data: { text: `Question number ${turn}: what about part ${turn}?` } });
      for (let k = 0; k < 14; k++) {
        const tu = `lt-${++id}`;
        const huge = k === 7 && turn % 2 === 0;
        list.push(sdk({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: tu, name: huge ? "Read" : "Bash", input: huge ? { file_path: "/tmp/out.json" } : { command: `git grep -n "step ${id}"` } }] } }));
        list.push(sdk({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: tu, content: huge ? `{"line": "${"x".repeat(80)}"}\n`.repeat(1000).slice(0, 100_000) : `match ${id}` }] } }));
      }
      list.push(sdk({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: `Answer to question ${turn}. `.repeat(8) }] } }));
    }
    return list.map((e, i) => ({ seq: i + 1, at, ...e }) as ChatEntry);
  }
  for (let turn = 1; turn <= 30; turn++) {
    list.push({ kind: "user", data: { text: `Question number ${turn}: what about part ${turn}?` } });
    tools(3);
    list.push(sdk({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: `Answer to question ${turn}. `.repeat(8) }] } }));
  }
  tools(150);
  return list.map((e, i) => ({ seq: i + 1, at, ...e }) as ChatEntry);
}

function sampleHistory(chat: Chat, folder: string): ChatEntry[] {
  const at = new Date().toISOString();
  const sdk = (data: unknown) => ({ kind: "sdk" as const, data });
  const assistant = (content: unknown[]) => sdk({ type: "assistant", parent_tool_use_id: null, message: { content } });
  const results = (id: string, content: string, is_error = false) =>
    sdk({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });
  const request: ApprovalRequest = {
    requestId: "req-1", chatId: chat.id, toolName: "Edit", toolUseId: "tu-4",
    input: { file_path: `${folder}/web/src/checkout.ts`, old_string: "const total = items.reduce((s, i) => s + i.price, 0);", new_string: "const total = items.reduce((s, i) => s + i.price * i.quantity, 0);" },
    title: "Claude wants to edit web/src/checkout.ts", description: null, canAlwaysAllow: true, blockedPath: null,
  };
  approvals.push(request);
  const list = [
    { kind: "user" as const, data: { text: "The checkout total is wrong when you buy more than one of something. Can you fix it?" } },
    sdk({ type: "system", subtype: "init", model: "@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]" }),
    assistant([{ type: "thinking", thinking: "The total probably ignores quantity. Let me find where it's computed." }]),
    assistant([{ type: "text", text: "I'll look for where the **checkout total** is calculated." }]),
    assistant([{ type: "tool_use", id: "tu-1", name: "Grep", input: { pattern: "total", path: `${folder}/web/src` } }]),
    results("tu-1", "web/src/checkout.ts:14:  const total = items.reduce((s, i) => s + i.price, 0);\nweb/src/cart.tsx:40:  <Total value={total} />"),
    assistant([{ type: "tool_use", id: "tu-2", name: "Read", input: { file_path: `${folder}/web/src/checkout.ts` } }]),
    results("tu-2", "export function checkout(items: Item[]) {\n  const total = items.reduce((s, i) => s + i.price, 0);\n  return { total };\n}"),
    // Two screenshots Claude read.
    assistant([{ type: "tool_use", id: "tu-7", name: "Read", input: { file_path: `${folder}/web/checkout-page.png` } }]),
    sdk({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "tu-7", content: [{ type: "image" }, { type: "image" }] }] } }),
    assistant([{ type: "tool_use", id: "tu-3", name: "TodoWrite", input: { todos: [
      { content: "Find the total calculation", status: "completed" },
      { content: "Multiply by quantity", status: "in_progress", activeForm: "Multiplying by quantity" },
      { content: "Run the tests", status: "pending" },
    ] } }]),
    assistant([{ type: "text", text: "Found it: `checkout()` adds up `price` but never multiplies by `quantity`.\n\n- Line 14 in `web/src/checkout.ts`\n- The cart shows the same value\n\nI'll fix the reduce:" }]),
    assistant([{ type: "tool_use", id: "tu-6", name: "Edit", input: { file_path: `${folder}/web/src/cart.tsx`, old_string: "  <Total value={total} />", new_string: "  <Total value={total} currency={currency} />\n  <Savings items={items} />" } }]),
    sdk({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "tu-6", content: "The file has been updated." }] },
      tool_use_result: { filePath: `${folder}/web/src/cart.tsx`, structuredPatch: [{ oldStart: 37, oldLines: 7, newStart: 37, newLines: 8, lines: [
        "   return (", "     <div className=\"cart\">", "       <Items items={items} />", "-  <Total value={total} />", "+  <Total value={total} currency={currency} />", "+  <Savings items={items} />", "     </div>", "   );", " }",
      ] }] } }),
    assistant([{ type: "tool_use", id: "tu-5", name: "Bash", input: { command: "npm test -- checkout", description: "Run the checkout tests" } }]),
    results("tu-5", "FAIL  src/checkout.test.ts\n  ✕ totals quantities (4 ms)\n\nExpected: 30\nReceived: 10", true),
    assistant([{ type: "tool_use", id: "tu-4", name: "Edit", input: request.input }]),
    { kind: "approval" as const, data: request },
  ];
  return list.map((e, i) => ({ seq: i + 1, at, ...e }));
}

/** Two subagents: one finished in the background, one still working with a search to approve. */
function subagentHistory(chat: Chat): ChatEntry[] {
  const at = new Date().toISOString();
  const sdk = (data: unknown) => ({ kind: "sdk" as const, data });
  const main = (content: unknown[]) => sdk({ type: "assistant", parent_tool_use_id: null, message: { content } });
  const sub = (parent: string, content: unknown[]) => sdk({ type: "assistant", parent_tool_use_id: parent, message: { content } });
  const result = (parent: string | null, id: string, content: string) =>
    sdk({ type: "user", parent_tool_use_id: parent, message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
  const request: ApprovalRequest = {
    requestId: "req-sub", chatId: chat.id, toolName: "WebSearch", toolUseId: "s2-2",
    input: { query: "zellij vs tmux performance 2026" }, title: "Claude wants to search the web", description: null, canAlwaysAllow: true, blockedPath: null,
  };
  approvals.push(request);
  const list = [
    { kind: "user" as const, data: { text: "Use subagents to compare tmux and zellij for me." } },
    main([{ type: "tool_use", id: "ag-1", name: "Agent", input: { description: "tmux strengths", prompt: "Find what tmux does best in 2026: speed, plugins, scripting. Report in under 200 words.", subagent_type: "general-purpose", run_in_background: true } }]),
    result(null, "ag-1", "Async agent launched successfully."),
    sdk({ type: "system", subtype: "task_started", tool_use_id: "ag-1", task_id: "task-tmux", is_backgrounded: true, description: "tmux strengths" }),
    sub("ag-1", [{ type: "tool_use", id: "s1-1", name: "WebSearch", input: { query: "tmux 3.5 new features" } }]),
    result("ag-1", "s1-1", "Web search results for tmux 3.5…"),
    sub("ag-1", [{ type: "tool_use", id: "s1-2", name: "WebFetch", input: { url: "https://github.com/tmux/tmux/blob/master/CHANGES" } }]),
    result("ag-1", "s1-2", "CHANGES FROM 3.4 TO 3.5 …"),
    sub("ag-1", [{ type: "text", text: "**tmux** is the fastest and most scriptable: tiny memory use, every option settable from the shell, and a huge plugin ecosystem (tpm). Its weak spot is discoverability: no built-in key hints." }]),
    sdk({ type: "system", subtype: "task_notification", tool_use_id: "ag-1", status: "completed", summary: "tmux strengths", usage: { tool_uses: 2, duration_ms: 48_000 } }),
    main([{ type: "tool_use", id: "ag-2", name: "Agent", input: { description: "zellij strengths", prompt: "Find what zellij does best in 2026: layouts, discoverability, plugins (WASM). Report in under 200 words.", subagent_type: "general-purpose", run_in_background: true } }]),
    result(null, "ag-2", "Async agent launched successfully."),
    sdk({ type: "system", subtype: "task_started", tool_use_id: "ag-2", task_id: "task-zellij", is_backgrounded: true, description: "zellij strengths" }),
    sub("ag-2", [{ type: "tool_use", id: "s2-1", name: "WebSearch", input: { query: "zellij 0.43 layouts plugins" } }]),
    result("ag-2", "s2-1", "Web search results for zellij…"),
    sdk({ type: "system", subtype: "task_progress", tool_use_id: "ag-2", description: "zellij strengths", last_tool_name: "WebSearch", usage: { tool_uses: 2, duration_ms: 20_000, total_tokens: 9000 } }),
    sub("ag-2", [{ type: "tool_use", id: "s2-2", name: "WebSearch", input: request.input }]),
    { kind: "approval" as const, data: request },
    main([{ type: "thinking", thinking: "The tmux report is in; zellij is still searching. I'll lay out what I have so far.\n\n" }]),
    main([{ type: "text", text: "Both subagents are working in the background. Here's what's in so far:\n\n| | tmux | zellij |\n|---|---|---|\n| **Speed** | Very fast, tiny memory use | Fast, a bit heavier (Rust, WASM plugins) |\n| **Learning curve** | Steep: no key hints | Gentle: key hints always shown |\n| **Plugins** | tpm, huge ecosystem | WASM plugins, newer and fewer |\n| **Layouts** | Scripted by hand | Saved layout files |\n\nI'll fill in zellij properly when its report arrives." }]),
    sdk({ type: "result", subtype: "success", is_error: false, duration_ms: 9000 }),
  ];
  return list.map((e, i) => ({ seq: i + 1, at, ...e }));
}

const previewStart = Date.now();
let previewSkills: SkillInfo[] = [
  { name: "release-notes", description: "Write release notes from the commits since the last tag.", argumentHint: "[version]", source: "yours", plugin: null, pluginId: null, path: "/Users/you/.claude/skills/release-notes" },
  { name: "standup", description: "Summarise yesterday's commits for standup.", argumentHint: "", source: "yours", plugin: null, pluginId: null, path: "/Users/you/.claude/commands/standup.md" },
  { name: "deep-research", description: "Use this skill when the user's prompt requires researching a topic across multiple sources and synthesising it into a report.", argumentHint: "", source: "claude.ai", plugin: null, pluginId: null, path: "/Users/you/.claude/skills/synced/0a1b2c3d_4e5f/deep-research" },
  { name: "pdf", description: "Use this skill whenever the user wants to do anything with PDF files.", argumentHint: "", source: "claude.ai", plugin: null, pluginId: null, path: "/Users/you/.claude/skills/synced/0a1b2c3d_4e5f/pdf" },
  { name: "vercel:deploy", description: "Deploy the current project to Vercel. Pass prod for production.", argumentHint: "[prod]", source: "plugin", plugin: "vercel", pluginId: "vercel@claude-plugins-official", path: "/Users/you/.claude/plugins/cache/claude-plugins-official/vercel/0.56.0/commands/deploy.md" },
  { name: "ship-check", description: "Run the checks CI runs before pushing.", argumentHint: "", source: "repo", plugin: null, pluginId: null, repoId: "r1", repo: "kuroko", path: "/Users/you/projects/kuroko/.claude/skills/ship-check" },
  { name: "vercel:env", description: "Manage Vercel environment variables.", argumentHint: "<command>", source: "plugin", plugin: "vercel", pluginId: "vercel@claude-plugins-official", path: "/Users/you/.claude/plugins/cache/claude-plugins-official/vercel/0.56.0/commands/env.md" },
];

const previewMcp: { name: string; status: "connected" | "failed" | "needs-auth" | "pending" | "disabled"; error: string | null; scope: string | null; target: string | null; tools: number }[] = [
  { name: "github", status: "connected", error: null, scope: "user", target: "https://api.githubcopilot.com/mcp/", tools: 41 },
  { name: "context7", status: "failed", error: "timed out", scope: "user", target: "https://mcp.context7.com/mcp", tools: 0 },
  { name: "plugin:vercel:vercel", status: "needs-auth", error: null, scope: "dynamic", target: "https://mcp.vercel.com", tools: 0 },
  { name: "claude.ai Google Drive", status: "needs-auth", error: null, scope: "claudeai", target: "https://drivemcp.googleapis.com/mcp/v1", tools: 0 },
];
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const previewSettings: AgentSettings = { compactAt: null, defaultModel: null, defaultEffort: null, defaultMode: "default", maxRunning: null, sideModel: "sonnet", cloneDir: null, obsidianVault: null, mcpScope: "task" as const, mcpOff: [] as string[] };
// localhost:1420/?empty: a first launch, with no repos, projects or tasks yet.
if (new URLSearchParams(location.search).has("empty")) {
  repos.length = 0;
  projects.length = 0;
  tasks.length = 0;
}
// Fresh copies each time, like the daemon's JSON: the app compares by identity.
const snapshot = (): Snapshot => ({
  projects: projects.map((x) => ({ ...x })),
  repos: [...repos],
  tasks: tasks.map((x) => ({ ...x })),
  chats: chats.map((x) => ({ ...x })),
  approvals: [...approvals],
  naming: [],
  settings: { ...previewSettings },
  account: { method: "Claude Pro", email: "you@example.com", organization: null, plan: "pro", at: new Date().toISOString() },
  planLimits: { plan: "pro", fiveHour: { percent: 41, resetsAt: inHours(3.2) }, weekly: { percent: 72, resetsAt: inHours(110) }, at: new Date().toISOString() },
  portkey: previewPortkey(),
  portkeyGateways: previewGatewayList(),
  gatewayToAdd: new URLSearchParams(location.search).get("portkey") === "new" && !previewGateways.length ? "https://llm.example.com" : null,
});

/**
 * ?portkey: as on a Mac whose Claude Code goes through Portkey ($139.64 of a $346 week,
 * resetting in 5 days); ?portkey=expired: its key refused.
 */
function previewPortkey(): Snapshot["portkey"] {
  const flag = new URLSearchParams(location.search).get("portkey");
  if (flag === null) return null;
  const at = new Date().toISOString();
  if (flag === "expired") return { status: "expired", period: null, limit: null, used: null, resetsAt: null, periodStart: null, points: [], at };
  const resetsAt = inHours(5 * 24);
  const weekStart = new Date(Date.parse(resetsAt) - 7 * 24 * 3600_000).toISOString();
  // Hourly-ish points over the two days so far: $139.64 in all.
  const costs = [12.5, 18.25, 9.4, 0, 22.1, 31.6, 14.79, 31];
  const points = costs.map((cost, i) => ({ at: new Date(Date.parse(weekStart) + (i + 1) * 5.5 * 3600_000).toISOString(), cost }));
  return { status: "ok", period: "weekly", limit: 346, used: 139.64, resetsAt, periodStart: weekStart, points, at };
}

/**
 * ?portkey: two gateways of the person's own, Legacy in use (its key 26 days old, so nearly
 * due) and Main with a key and a monthly budget. Set key, Use this gateway, Forget key and Add
 * gateway work on these; a key with "bad" in it is refused. ?portkey=new: no gateways yet, with
 * Claude Code pointed at one (Settings offers to add it).
 */
const DAY = 86_400_000;
const previewGateways: PortkeyGateway[] = new URLSearchParams(location.search).has("portkey") && new URLSearchParams(location.search).get("portkey") !== "new"
  ? [
      {
        id: "main", name: "Main", note: "The new gateway", keysUrl: "https://keys.example.com/api-keys", baseUrl: "https://llm.example.com",
        active: false, key: { last4: "Q7x2", savedAt: new Date(Date.now() - 3 * DAY).toISOString() }, canImport: false, keyChanged: false,
        budget: (() => {
          const now = new Date();
          const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
          const points = Array.from({ length: now.getUTCDate() }, (_, i) => ({ at: new Date(start.getTime() + i * DAY + 6 * 3600_000).toISOString(), cost: [4.2, 11.8, 0, 7.5, 19.1, 2.4, 9.9][i % 7] }));
          return { status: "ok" as const, period: "monthly" as const, limit: 2000, used: points.reduce((a, p) => a + p.cost, 0), resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(), periodStart: start.toISOString(), points, at: now.toISOString() };
        })(),
      },
      {
        id: "legacy", name: "Legacy", note: "The old gateway, being retired", keysUrl: "https://old-keys.example.com", baseUrl: "https://llm-old.example.com",
        active: true, key: { last4: "k9Lm", savedAt: new Date(Date.now() - 26 * DAY).toISOString() },
        // ?portkey=changed: Claude Code's key was swapped by something outside Kuroko.
        canImport: new URLSearchParams(location.search).get("portkey") === "changed",
        keyChanged: new URLSearchParams(location.search).get("portkey") === "changed",
        budget: null,
      },
    ]
  : [];
function previewGatewayList(): PortkeyGateway[] {
  return previewGateways.map((g) => ({ ...g, budget: g.active ? (previewPortkey() ?? null) : g.budget }));
}
const changed = () => void emit("daemon-event", { event: "state", snapshot: snapshot() });

// The linked Obsidian vault (Settings → Obsidian): none at first, so the link prompt shows.
let previewVault: string | null = null;
const previewVaults = () => ({
  linked: previewVault ? { name: previewVault.split("/").pop()!, path: previewVault } : null,
  missing: null,
  detected: [{ name: "Notes", path: "/Users/you/Notes" }],
});

// ── Side panel samples ──
const sideStops = new Set<string>();
// For trying unread marks: __preview.finish("PAY-398") ends that task's working chat's turn.
// The first repo's git state in the samples: __preview.git("pushed") then refocus the window.
// noPr: pushed to its branch, no pull request yet. onMain: working on main itself, which has moved on.
// behindDirty: uncommitted work on a branch main has moved past (one "Commit, rebase and push").
let gitState: "uncommitted" | "unpushed" | "pushed" | "behind" | "behindDirty" | "inMain" | "noPr" | "onMain" = "uncommitted";
(window as unknown as { __preview: unknown }).__preview = {
  git(state: typeof gitState) {
    gitState = state;
    return `git state: ${state} (refocus the window to read it)`;
  },
  // A reply that arrives whole (no streaming), in that task's first chat: __preview.reply("PAY-377", "Hi")
  reply(titleStart: string, text: string) {
    const t = tasks.find((x) => x.title.startsWith(titleStart));
    const c = t && chats.find((x) => x.taskId === t.id);
    if (!c) return "no chat";
    const log = histories.get(c.id) ?? [];
    histories.set(c.id, log);
    const entry = { seq: (log[log.length - 1]?.seq ?? 0) + 1, at: new Date().toISOString(), kind: "sdk", data: { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text }] } } } as ChatEntry;
    log.push(entry);
    void emit("daemon-event", { event: "chat", chatId: c.id, entry });
    return `replied in ${c.id}`;
  },
  finish(titleStart: string) {
    const t = tasks.find((x) => x.title.startsWith(titleStart));
    const c = t && chats.find((x) => x.taskId === t.id && x.status === "running");
    if (!t || !c) return "no working chat";
    c.status = "idle";
    t.status = "idle";
    changed();
    return `finished ${c.id}`;
  },
  start(titleStart: string, tabKey?: string) {
    const t = tasks.find((x) => x.title.startsWith(titleStart));
    const c = t && chats.find((x) => x.taskId === t.id && (!tabKey || x.tabKey === tabKey));
    if (!t || !c) return "no chat";
    c.status = "running";
    c.updatedAt = new Date().toISOString();
    t.status = "running";
    changed();
    return `started ${c.id}`;
  },
  // Claude typing a command into a task's first terminal: __preview.ran("PAY-377", "npm run dev")
  ran(titleStart: string, command: string) {
    const t = tasks.find((x) => x.title.startsWith(titleStart));
    if (!t) return "no task";
    void emit("daemon-event", { event: "terminalRan", taskId: t.id, session: t.tmuxSession, command });
    return `ran in ${t.tmuxSession}`;
  },
};
const taskNotes = new Map<string, string>();
const SAMPLE_DIFF = [
  {
    path: "src/cart/total.ts", oldPath: null, status: "modified", additions: 6, deletions: 3, binary: false, truncated: false,
    patch: "@@ -12,9 +12,12 @@ export function cartTotal(items: Item[]): number {\n   let total = 0;\n   for (const item of items) {\n-    total += Math.round(item.price * item.quantity * 100) / 100;\n+    total += item.price * item.quantity;\n   }\n-  return total;\n+  // Round once, at the end: rounding each line added up to a cent too much.\n+  return Math.round(total * 100) / 100;\n }\n \n-export const VERSION = 1;\n+export const VERSION = 2;\n+\n+export const ROUNDING = \"total\";\n",
  },
  {
    path: "src/cart/total.test.ts", oldPath: null, status: "untracked", additions: 5, deletions: 0, binary: false, truncated: false,
    patch: "@@ -0,0 +1,5 @@\n+import { cartTotal } from \"./total\";\n+\n+test(\"rounds once\", () => {\n+  expect(cartTotal([{ price: 0.105, quantity: 3 }])).toBe(0.32);\n+});",
  },
  { path: "docs/old-rounding.md", oldPath: null, status: "deleted", additions: 0, deletions: 2, binary: false, truncated: false, patch: "@@ -1,2 +0,0 @@\n-# Rounding\n-Each line is rounded.\n\\ No newline at end of file" },
  { path: "src/cart/format.ts", oldPath: "src/cart/fmt.ts", status: "renamed", additions: 0, deletions: 0, binary: false, truncated: false, patch: "" },
  { path: "public/receipt.png", oldPath: null, status: "added", additions: 0, deletions: 0, binary: true, truncated: false, patch: "" },
];
const SAMPLE_TREE: Record<string, { name: string; dir: boolean }[]> = {
  "": [{ name: "web-app", dir: true }, { name: "CLAUDE.md", dir: false }],
  "web-app": [{ name: "public", dir: true }, { name: "src", dir: true }, { name: "package.json", dir: false }, { name: "README.md", dir: false }],
  "web-app/public": [{ name: "receipt.png", dir: false }],
  "web-app/src": [{ name: "cart", dir: true }, { name: "main.ts", dir: false }],
  "web-app/src/cart": [{ name: "format.ts", dir: false }, { name: "total.test.ts", dir: false }, { name: "total.ts", dir: false }],
};
const SAMPLE_FILES: Record<string, string> = {
  "CLAUDE.md": "# PAY-412\n\nFix checkout total rounding. Work in web-app and payments-api.\n",
  "web-app/src/cart/total.ts": "import type { Item } from \"./types\";\n\nexport function cartTotal(items: Item[]): number {\n  let total = 0;\n  for (const item of items) {\n    total += item.price * item.quantity;\n  }\n  // Round once, at the end.\n  return Math.round(total * 100) / 100;\n}\n",
};

// Jira, for the Issues page: sample tickets on a made-up site.
const JIRA_SITE = "https://your-team.example.net";
const jiraIssue = (key: string, summary: string, status: string, statusCategory: "todo" | "doing" | "done", priority: string | null, type: string, project: string, daysAgo: number) => ({
  key,
  summary,
  status,
  statusCategory,
  priority,
  type,
  project,
  updated: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
  url: `${JIRA_SITE}/browse/${key}`,
});
const JIRA_WORKFLOW: { to: string; toCategory: "todo" | "doing" | "done" }[] = [
  { to: "To Do", toCategory: "todo" },
  { to: "In Progress", toCategory: "doing" },
  { to: "In Review", toCategory: "doing" },
  { to: "Done", toCategory: "done" },
];
let jiraMoves: { start: string | null; review: string | null; done: string | null; linkPr: boolean } = { start: null, review: null, done: null, linkPr: false };
const JIRA_ISSUES = [
  { ...jiraIssue("PAY-412", "Fix checkout total rounding", "In Progress", "doing", "High", "Bug", "Payments", 0), parent: { key: "PAY-400", summary: "Checkout reliability", epic: true, url: `${JIRA_SITE}/browse/PAY-400` } },
  { ...jiraIssue("PAY-431", "Show saved cards on the payment step", "In Review", "doing", "Medium", "Story", "Payments", 1), parent: { key: "PAY-420", summary: "Saved payment methods", epic: true, url: `${JIRA_SITE}/browse/PAY-420` } },
  jiraIssue("WEB-88", "Cart badge doesn't update after removing an item", "To Do", "todo", "Highest", "Bug", "Web", 2),
  jiraIssue("WEB-93", "Add keyboard shortcuts to the order list", "To Do", "todo", "Low", "Story", "Web", 4),
  jiraIssue("PAY-440", "Retry failed refunds overnight", "Selected for Development", "todo", "Medium", "Task", "Payments", 6),
];
const JIRA_TEXT: Record<string, { description: string; acceptanceCriteria: string | null }> = {
  "PAY-412": {
    description:
      "Totals are off by a cent when a cart has several discounted items. Each line is rounded, then summed, so the rounding errors add up.\n\n## Steps to reproduce\n\n1. Add 3 × **Coffee beans** ($12.99, 15% off)\n2. Go to checkout\n3. The total shows `$33.13`; it should be `$33.12`\n\n## Notes\n\n- Happens in `web-app` and in `payments-api`'s invoice totals\n- Reported by support, see [the thread](https://example.com/support/4812)\n\n```ts\n// today\nreturn items.reduce((t, i) => t + round(i.price * i.qty), 0);\n```",
    acceptanceCriteria: "- [ ] Totals are rounded once, at the end\n- [ ] Web and invoice totals agree for the same cart\n- [ ] A test covers 3 discounted items",
  },
  "PAY-431": {
    description: "Customers with saved cards should see them first on the payment step, with the default card picked.\n\nDesign: [Payment step v3](https://example.com/designs/payment-v3)\n\n## What's different\n\n| | Design (new) | Checkout today |\n| --- | --- | --- |\n| Heading | Pay with a saved card? | We found cards saved to your account that you can use for this order |\n| Look | Grey card with 2 numbered steps | Blue info banner with paragraphs |\n| Content | Pick a card, then confirm the security code. Otherwise, add a new card below and choose whether to save it for next time. | A list of cards; \"Not right now\" line; \"Add a card\" line |\n| Link | Manage cards in your account | None |",
    acceptanceCriteria: "- Saved cards are listed above \"New card\"\n- The default card is selected\n- Expired cards are shown greyed out, and can't be picked",
  },
  "WEB-88": {
    description: "Removing the last item of a kind leaves the badge on the old count until the page reloads.\n\n> Seen on Safari and Chrome.",
    acceptanceCriteria: null,
  },
  "WEB-93": { description: "", acceptanceCriteria: null },
  "PAY-440": {
    description: "Refunds that fail with a timeout are left as failed. Retry them once overnight, and email finance a summary.",
    acceptanceCriteria: "1. Timed-out refunds are retried once, between 1 and 3 am\n2. Finance gets one email with what succeeded and what didn't",
  },
};

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const JIRA_COMMENTS: Record<string, { id: string; author: string; created: string; body: string }[]> = {
  "PAY-431": [
    { id: "c1", author: "Priya Shah", created: hoursAgo(26), body: "Design is signed off. Expired cards should still show, so people know to update them." },
    { id: "c2", author: "Sam Lee", created: hoursAgo(3), body: "Backend returns `isDefault` and `expiresAt` on each card now:\n\n- `GET /cards` is live in staging\n- No change needed for guest checkout" },
  ],
};
const findTask = (taskId: unknown) => {
  const t = tasks.find((x) => x.id === taskId);
  if (!t) throw new Error("Task not found");
  return t;
};

// Sample checks: a real failure, one waiting for approval, one from outside Actions, one cancelled, one running.
const PREVIEW_CHECKS = [
  { name: "test", workflow: "CI", state: "fail", url: "https://github.com/example/web-app/actions/runs/1/job/2", actions: true, required: true },
  { name: "deploy-staging", workflow: "Deploy", state: "blocked", url: "https://github.com/example/web-app/actions/runs/2/job/5", actions: true },
  { name: "security-scan", workflow: null, state: "fail", url: "https://ci.example.com/scan/9", actions: false },
  { name: "e2e", workflow: "CI", state: "cancelled", url: "https://github.com/example/web-app/actions/runs/1/job/6", actions: true },
  { name: "lint", workflow: "CI", state: "pass", url: "https://github.com/example/web-app/actions/runs/1/job/3", actions: true, required: true },
  { name: "build", workflow: "CI", state: "pass", url: "https://github.com/example/web-app/actions/runs/1/job/4", actions: true, required: true },
  { name: "preview", workflow: "Deploy", state: "pending", url: null, actions: false },
] as const;

// ?spotify: something playing, so the sidebar's player shows (no real Spotify in the preview).
if (new URLSearchParams(location.search).has("spotify")) {
  void import("@/lib/spotify").then((m) =>
    m.previewNowPlaying({ title: "Night Drive (Extended Mix)", artist: "Preview Artist", album: "Late Hours", art: "", playing: true, position: 42, duration: 214, next: { title: "City Lights", artist: "Another Artist" }, canSeek: true }, {
      queued: [{ title: "City Lights", artist: "Another Artist", art: "" }],
      next: Array.from({ length: 14 }, (_, i) => ({ title: i === 2 ? "A Much Longer Song Title That Has To Be Cut Off (Remastered)" : `Song ${i + 1}`, artist: "Preview Artist", art: "" })),
      from: "Late Night Mix",
    }),
  );
}

/** Files left out in the git bar. */
const previewLeftOut = new Set<string>();
/** Pull requests linked to tasks by hand (the Pull requests page). */
const previewPrLinks: Record<string, string> = {};

function handle(method: string, p: Record<string, unknown>): unknown {
  switch (method) {
    case "jira.signIn":
      return new Promise((r) => setTimeout(() => r(handle("jira.status", {})), 1500));
    case "jira.cancelSignIn":
      return null;
    case "jira.setSite":
      return handle("jira.status", {});
    case "jira.status":
      // ?jira=refused: the saved token was refused (expired).
      if (new URLSearchParams(location.search).get("jira") === "off") return { connected: false, auth: null, site: null, email: null, tokenLast4: null, savedAt: null, refused: false, moves: jiraMoves, sites: [] };
      return { connected: true, auth: new URLSearchParams(location.search).get("jira") === "token" ? "token" : "atlassian", sites: [{ id: "c1", url: JIRA_SITE, name: "Your team" }, { id: "c2", url: "https://other-team.example.net", name: "Other team" }], site: JIRA_SITE, email: "you@example.com", tokenLast4: "x7Qa", savedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(), refused: new URLSearchParams(location.search).get("jira") === "refused", moves: jiraMoves };
    case "jira.issues":
      return JIRA_ISSUES;
    case "jira.issue": {
      const i = JIRA_ISSUES.find((x) => x.key === p.key);
      if (!i) throw new Error("Jira couldn't find that ticket.");
      return { ...i, reporter: "Priya Shah", ...(JIRA_TEXT[i.key] ?? { description: "", acceptanceCriteria: null }), comments: [...(JIRA_COMMENTS[i.key] ?? [])] };
    }
    case "jira.comment": {
      const c = { id: crypto.randomUUID().slice(0, 8), author: "You", created: new Date().toISOString(), body: String(p.text ?? "").trim() };
      (JIRA_COMMENTS[String(p.key)] ??= []).push(c);
      return c;
    }
    case "chats.contextUsage":
      return {
        model: "claude-opus-5-5",
        totalTokens: 157_000,
        maxTokens: 400_000,
        categories: [
          { id: "system_prompt", name: "System prompt", tokens: 4_600, kind: "used" },
          { id: "system_tools", name: "System tools", tokens: 28_000, kind: "used" },
          { id: "mcp_tools", name: "MCP tools", tokens: 81_000, kind: "used" },
          { id: "mcp_instructions", name: "MCP server instructions", tokens: 1_000, kind: "used" },
          { id: "memory_files", name: "Memory files", tokens: 152, kind: "used" },
          { id: "skills", name: "Skills", tokens: 2_200, kind: "used" },
          { id: "messages", name: "Messages", tokens: 40_000, kind: "used" },
          { id: "autocompact_buffer", name: "Autocompact buffer", tokens: 33_000, kind: "buffer" },
          { id: "free_space", name: "Free space", tokens: 210_000, kind: "free" },
        ],
        mcpServers: [
          { name: "github", tokens: 52_000 },
          { name: "jira", tokens: 21_000 },
          { name: "figma", tokens: 8_000 },
        ],
      };
    case "jira.transitions":
    case "jira.transition": {
      const i = JIRA_ISSUES.find((x) => x.key === p.key)!;
      const all = JIRA_WORKFLOW;
      if (method === "jira.transition") {
        const to = all[Number(p.id) - 1];
        Object.assign(i, { status: to.to, statusCategory: to.toCategory });
      }
      return { status: i.status, statusCategory: i.statusCategory, transitions: all.flatMap((t, n) => (t.to === i.status ? [] : [{ id: String(n + 1), name: t.to, ...t }])) };
    }
    case "jira.statuses":
      return JIRA_WORKFLOW.map((t) => t.to).concat("Selected for Development").sort();
    case "jira.setMoves":
      jiraMoves = p.moves as typeof jiraMoves;
      return handle("jira.status", {});
    case "tasks.setTicket":
      return Object.assign(findTask(p.taskId), { ticketKey: (p.ticketKey as string) || null });
    case "state":
      return snapshot();
    case "chats.open": {
      const t = findTask(p.taskId);
      let c = chats.find((x) => x.taskId === t.id && x.tabKey === p.tabKey);
      if (!c) {
        const now = new Date().toISOString();
        c = { id: `c-${chats.length + 1}`, taskId: t.id, tabKey: String(p.tabKey), title: null, titleByUser: false, sessionId: null, model: previewSettings.defaultModel, permissionMode: previewSettings.defaultMode, effort: previewSettings.defaultEffort, status: "idle", error: null, usage: null, terminal: null, createdAt: now, updatedAt: now };
        chats.push(c);
        const sample = t.id === tasks[0]?.id && c.tabKey === "main";
        const agents = t.title.startsWith("Research: tmux") && c.tabKey === "main";
        // localStorage "preview:longChat": a long chat instead (many turns, the last one a long run
        // of tool calls), to see the turn rail in one.
        const long = sample && !!localStorage.getItem("preview:longChat");
        histories.set(c.id, long ? longHistory() : sample ? sampleHistory(c, t.folderPath) : agents ? subagentHistory(c) : []);
        // One background subagent still working, one waiting on an approval.
        if (agents) {
          // The subagent, and a dev server Claude left running (its output reads below).
          c.backgroundTasks = 2;
          c.background = [
            { taskId: "task-zellij", type: "local_agent", description: "zellij strengths", startedAt: PREVIEW_START - 95_000 },
            { taskId: "bg-dev", type: "local_bash", description: "pnpm dev", outputFile: "/tmp/preview-dev.output", startedAt: PREVIEW_START - 252_000 },
          ];
        }
        if (sample) {
          c.status = "needs_approval";
          c.sessionId = "preview-session";
        }
        // Sample figures for the status line.
        if (sample)
          c.usage = {
            model: "claude-opus-5-5", contextTokens: 168_400, contextWindow: 200_000, costUsd: 1.84, turnCostUsd: 0.21,
            inputTokens: 4_210, outputTokens: 38_900, cacheReadTokens: 1_240_000, cacheWriteTokens: 96_300,
            turnInputTokens: 171_200, turnOutputTokens: 2_350, turns: 12, workMs: 412_000, apiMs: 351_000, lastTurnMs: 38_000, at: now,
          };
        changed();
      }
      return c;
    }
    case "gateways.saveKey":
      return (async () => {
        const g = previewGateways.find((x) => x.id === p.id)!;
        const key = String(p.key ?? "").trim();
        await new Promise((r) => setTimeout(r, 700));
        if (!/^[A-Za-z0-9._~+/=-]{8,512}$/.test(key)) throw new Error("That doesn't look like a Portkey key: paste the whole key, with nothing around it.");
        if (/bad/.test(key)) throw new Error(`This key was refused by ${g.name}: it may have expired, or be a key for another gateway.`);
        g.key = { last4: key.slice(-4), savedAt: new Date().toISOString() };
        g.canImport = false;
        changed();
        return null;
      })();
    case "gateways.use":
      return (async () => {
        await new Promise((r) => setTimeout(r, 500));
        const g = previewGateways.find((x) => x.id === p.id)!;
        if (!g.key) throw new Error(`Set a key for ${g.name} first.`);
        for (const x of previewGateways) x.active = x === g;
        changed();
        return null;
      })();
    case "gateways.add": {
      const g = p.gateway as Record<string, string>;
      if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(g.id ?? "")) throw new Error("The id is lower-case letters, digits and dashes (e.g. main).");
      const i = previewGateways.findIndex((x) => x.id === g.id);
      const next: PortkeyGateway = { id: g.id, name: g.name, note: g.note ?? "", keysUrl: g.keysUrl, baseUrl: g.baseUrl, active: g.baseUrl === "https://llm.example.com" && !previewGateways.some((x) => x.active), key: null, canImport: false, keyChanged: false, budget: null };
      if (i >= 0) previewGateways[i] = { ...previewGateways[i], ...next, key: previewGateways[i].key };
      else previewGateways.push(next);
      changed();
      return null;
    }
    case "gateways.remove": {
      const i = previewGateways.findIndex((x) => x.id === p.id);
      if (i >= 0) previewGateways.splice(i, 1);
      changed();
      return null;
    }
    case "dev.stop": {
      for (const t of tasks) t.devServers = t.devServers?.filter((d) => d.pid !== Number(p.pid));
      changed();
      return null;
    }
    case "gateways.restoreKey": {
      const g = previewGateways.find((x) => x.active)!;
      g.canImport = g.keyChanged = false;
      changed();
      return null;
    }
    case "gateways.importActive":
    case "gateways.removeKey": {
      const g = previewGateways.find((x) => (method === "gateways.importActive" ? x.active : x.id === p.id))!;
      g.key = method === "gateways.removeKey" ? null : { last4: "Zz09", savedAt: new Date().toISOString() };
      g.canImport = g.keyChanged = false;
      changed();
      return null;
    }
    case "mcp.setEverywhere": {
      const name = String(p.name);
      previewSettings.mcpOff = p.enabled ? previewSettings.mcpOff.filter((n) => n !== name) : [...new Set([...previewSettings.mcpOff, name])];
      changed();
      return null;
    }
    case "settings.set":
      Object.assign(previewSettings, p);
      changed();
      return previewSettings;
    case "browser.icon":
      // A coloured dot stands in for the site's real icon.
      return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="${/youtube/.test(String(p.url)) ? "#f00" : "#ddd"}"/></svg>`)}`;
    case "browser.suggest":
      return [`${p.q}`, `${p.q} tutorial`, `${p.q} vs`, `${p.q} github`].map(String);
    case "claude.checkModel":
      // The sample gateway offers Opus 4.8 under its own naming, not Haiku 4.5.
      return /haiku-4-5/.test(String(p.model)) ? { ok: false, detail: "412: Model is not allowed for this integration" } : { ok: true };
    case "claude.checkModelSettings":
      // Two settings the in-use sample gateway refuses, one of them the organisation's.
      return {
        gateway: "Main",
        checks: [
          { setting: "ANTHROPIC_MODEL", value: "sonnet", model: "@provider-a/us.anthropic.claude-sonnet-5-5", managed: false, ok: true },
          { setting: "CLAUDE_CODE_SUBAGENT_MODEL", value: "claude-sonnet-4-6", model: "claude-sonnet-4-6", managed: false, ok: false, detail: "412: Model claude-sonnet-4-6 is not allowed for this integration" },
          { setting: "ANTHROPIC_SMALL_FAST_MODEL", value: "@provider-a/us.anthropic.claude-haiku-4-5", model: "@provider-a/us.anthropic.claude-haiku-4-5", managed: true, ok: false, detail: "412: Model is not allowed for this integration" },
          { setting: "ANTHROPIC_DEFAULT_OPUS_MODEL", value: "@provider-a/us.anthropic.claude-opus-5-5", model: "@provider-a/us.anthropic.claude-opus-5-5", managed: false, ok: true },
        ],
      };
    case "claude.gatewayModels":
      // As Portkey lists Bedrock models on the work Mac (localhost:1420/?empty has none).
      // ?mdm: as on a Mac with the organisation's Claude Code profile (Default given as "sonnet").
      if (new URLSearchParams(location.search).has("mdm"))
        return {
          gateway: "portkey.example.com",
          models: [{ id: "@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]", name: null }],
          mapping: {
            ANTHROPIC_MODEL: "@bedrock-eus1/us.anthropic.claude-sonnet-5-5",
            ANTHROPIC_DEFAULT_OPUS_MODEL: "@bedrock-eus1/us.anthropic.claude-opus-5-5",
            ANTHROPIC_DEFAULT_SONNET_MODEL: "@bedrock-eus1/us.anthropic.claude-sonnet-5-5",
            ANTHROPIC_DEFAULT_HAIKU_MODEL: "@bedrock-eus1/us.anthropic.claude-haiku-5-5",
            ANTHROPIC_SMALL_FAST_MODEL: "@bedrock-eus1/us.anthropic.claude-haiku-5-5",
          },
          aliases: { ANTHROPIC_MODEL: "sonnet" },
          managed: ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL"],
          managedCompactWindow: 400000,
        };
      return new URLSearchParams(location.search).has("empty")
        ? { gateway: null, models: [], mapping: {} }
        : {
            gateway: "api.portkey.ai",
            models: [
              { id: "@bedrock-eus2/us.anthropic.claude-opus-5-5", name: null },
              { id: "@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]", name: null },
              { id: "@bedrock-eus2/us.anthropic.claude-sonnet-5-5", name: null },
              { id: "@bedrock-eus2/us.anthropic.claude-haiku-5-5", name: null },
              { id: "@bedrock-eus2/us.anthropic.claude-opus-4-1", name: null },
            ],
            mapping: {
              ANTHROPIC_MODEL: "@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]",
              ANTHROPIC_DEFAULT_OPUS_MODEL: "@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]",
              ANTHROPIC_DEFAULT_SONNET_MODEL: "@bedrock-eus1/us.anthropic.claude-sonnet-4-6",
              ANTHROPIC_DEFAULT_HAIKU_MODEL: "@bedrock-eus1/us.anthropic.claude-haiku-4-5-20251001-v1:0",
              ANTHROPIC_SMALL_FAST_MODEL: "@bedrock-eus1/us.anthropic.claude-haiku-4-5-20251001-v1:0",
            },
          };
    case "claude.models":
    case "chats.models":
      return [
        { value: "default", displayName: "Default (recommended)", description: "Opus 5.5 · Best for everyday, complex tasks", efforts: ["low", "medium", "high", "xhigh", "max"], supportsAutoMode: true },
        { value: "opus", displayName: "Opus 5.5", description: "For complex work and everyday tasks", efforts: ["low", "medium", "high", "xhigh", "max"], supportsAutoMode: true },
        { value: "sonnet", displayName: "Sonnet 5.5", description: "Most efficient for simpler tasks", efforts: ["low", "medium", "high"], supportsAutoMode: true },
        { value: "haiku", displayName: "Haiku 5.5", description: "Fastest for quick answers", efforts: [], supportsAutoMode: false },
        { value: "fable", displayName: "Fable", description: "Fable", efforts: [], supportsAutoMode: false },
      ];
    case "chats.setModel":
    case "chats.setMode":
    case "chats.setEffort": {
      const c = chats.find((x) => x.id === p.chatId);
      if (c && method === "chats.setModel") c.model = (p.model as string) || null;
      if (c && method === "chats.setMode") c.permissionMode = p.mode as Chat["permissionMode"];
      if (c && method === "chats.setEffort") c.effort = (p.effort as Chat["effort"]) || null;
      changed();
      return null;
    }
    case "chats.commands":
      return [
        { name: "compact", description: "Clear conversation history but keep a summary in context", argumentHint: "<optional instructions>" },
        { name: "context", description: "Show current context usage", argumentHint: "" },
        { name: "code-review", description: "Review the current diff for bugs", argumentHint: "[level] [target]" },
        { name: "init", description: "Initialize a CLAUDE.md file with codebase documentation", argumentHint: "" },
        { name: "simplify", description: "Review changed code for reuse and simplification", argumentHint: "" },
        { name: "deep-research", description: "Use this skill when the user's prompt requires researching a topic across multiple sources, comparing options or alternatives, analyzing trends or history, or reviewing literature, and synthesising it into a report.", argumentHint: "" },
        { name: "vercel:deploy", description: "Deploy the current project to Vercel. Pass prod for production.", argumentHint: "[prod]" },
        { name: "vercel:env", description: "Manage Vercel environment variables.", argumentHint: "<command>" },
        { name: "model", description: "Set the AI model", argumentHint: "", builtin: true },
      ];
    case "docs.vaults":
      return previewVaults();
    case "docs.link":
      previewVault = String(p.path);
      return previewVaults();
    case "docs.unlink":
      previewVault = null;
      return previewVaults();
    case "docs.list": {
      if (!previewVault) throw new Error("Link your Obsidian vault to open its notes here.");
      const dir = typeof p.dir === "string" ? p.dir : previewVault;
      const inProjects = dir.endsWith("/Projects");
      return {
        vault: { name: "Notes", path: previewVault },
        dir,
        entries: inProjects
          ? [{ name: "Kuroko", path: `${dir}/Kuroko.md`, kind: "note" }, { name: "Decisions", path: `${dir}/Decisions.md`, kind: "note" }]
          : [
              { name: "Projects", path: `${previewVault}/Projects`, kind: "folder" },
              { name: "Daily", path: `${previewVault}/Daily`, kind: "folder" },
              { name: "Home", path: `${previewVault}/Home.md`, kind: "note" },
              { name: "Plan", path: `${previewVault}/Plan.md`, kind: "note" },
            ],
      };
    }
    case "docs.search":
      return [
        { name: "Plan", path: `${previewVault}/Plan.md`, folder: "" },
        { name: "Planning notes", path: `${previewVault}/Projects/Planning notes.md`, folder: "Projects" },
      ].filter((n) => n.name.toLowerCase().includes(String(p.query).toLowerCase()));
    case "docs.read": {
      if (typeof p.since === "number") return null;
      // Before a vault is linked, a vault note asks to link one (as the daemon does).
      if (!previewVault && String(p.path).startsWith("obsidian:")) throw new Error("Link your Obsidian vault to open its notes here.");
      const path = String(p.path).replace(/^obsidian:\/\/open\?path=/, "").replace(/^file:\/\//, "");
      const title = decodeURIComponent(path).split("/").pop()!.replace(/\.md$/, "");
      return {
        path: decodeURIComponent(path),
        title,
        vault: "Notes",
        vaultPath: previewVault ?? "/Users/you/Notes",
        mtimeMs: 1,
        content: `---\ntags: [plan]\n---\n## Status\n\n#meeting #kuroko/notes and issue #42 (not a tag)\n\n**Presenter:** Sam\n**Attendees:** Alex, Jo\n**Status:** done\n\nShipping **v0.2** this week. See [[Decisions]] and [[Missing note]].\n\n> [!warning] Transcript gap\n> The transcript jumps from 1:14 to 46:11.\n\n> [!tip]- Folded tip\n> Hidden until opened.\n\n> A plain quote stays a quote.\n\n- [x] Side panel notes\n- [ ] Editing\n\n![[chart.png]]\n\n\`\`\`ts\nconst a = "[[not a link]]";\n\`\`\`\n`,
        links: { Decisions: "/Users/you/Notes/Decisions.md", "Missing note": null, "chart.png": "/Users/you/Notes/chart.png" },
      };
    }
    case "skills.list":
      return previewSkills;
    case "skills.remove":
      previewSkills = previewSkills.filter((x) => x.name !== p.name || (x.repoId ?? null) !== p.repoId);
      return null;
    case "skills.uninstallPlugin":
      previewSkills = previewSkills.filter((x) => x.pluginId !== p.pluginId);
      return null;
    case "chats.mcp":
    case "mcp.list": {
      const servers = previewMcp.map((x) => ({ ...x }));
      // The status line's dot turns amber/red with these; Settings shows the loading line at first.
      return method === "mcp.list" ? { servers, settling: Date.now() - previewStart < 6000 } : servers;
    }
    case "chats.mcpReconnect":
    case "mcp.reconnect": {
      const x = previewMcp.find((m) => m.name === p.name);
      if (x && x.status === "failed") Object.assign(x, { status: "connected", error: null, tools: 4 });
      return null;
    }
    case "chats.mcpToggle": {
      const x = previewMcp.find((m) => m.name === p.name);
      if (x) x.status = p.enabled ? "connected" : "disabled";
      return null;
    }
    case "mcp.add":
      previewMcp.push({ name: String(p.name), status: "pending", error: null, scope: "user", target: String(p.target), tools: 0 });
      return null;
    case "mcp.remove":
      previewMcp.splice(previewMcp.findIndex((m) => m.name === p.name), 1);
      return null;
    case "mcp.loginInTerminal":
      return null;
    case "side.ask": {
      // A short streamed answer, with a file read in between, like a real side chat.
      const sideId = String(p.sideId);
      const ev = (e: Record<string, unknown>) => void emit("daemon-event", { event: "side", sideId, ...e });
      const stopped = () => sideStops.has(sideId);
      sideStops.delete(sideId);
      const question = String(p.text);
      const words = `Here's what I can see. The **main chat** is working on the checkout total: it changed \`src/cart/total.ts\` to round once at the end instead of per line. You asked: _${question.slice(0, 60)}_.`.split(/(?<= )/);
      const after = "Nothing else is running right now, so it's safe to review the diff in **Changes**.".split(/(?<= )/);
      let t = 300;
      const at = (ms: number, f: () => void) => setTimeout(() => !stopped() && f(), ms);
      at(t, () => ev({ kind: "stream", stream: { type: "message_start" } }));
      at(t, () => ev({ kind: "stream", stream: { type: "content_block_start", index: 0, content_block: { type: "text" } } }));
      for (const w of words) at((t += 35), () => ev({ kind: "stream", stream: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: w } } }));
      // Like the real SDK: the finished message can come before the stream's "block stopped".
      at((t += 50), () => ev({ kind: "assistant", content: [{ type: "text", text: words.join("") }] }));
      at(t, () => ev({ kind: "stream", stream: { type: "content_block_stop", index: 0 } }));
      at((t += 300), () => ev({ kind: "assistant", content: [{ type: "tool_use", name: "Read", input: { file_path: `${findTask(p.taskId).folderPath}/web-app/src/cart/total.ts` } }] }));
      at((t += 500), () => ev({ kind: "stream", stream: { type: "message_start" } }));
      at(t, () => ev({ kind: "stream", stream: { type: "content_block_start", index: 0, content_block: { type: "text" } } }));
      for (const w of after) at((t += 35), () => ev({ kind: "stream", stream: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: w } } }));
      at((t += 50), () => ev({ kind: "stream", stream: { type: "content_block_stop", index: 0 } }));
      at(t, () => ev({ kind: "assistant", content: [{ type: "text", text: after.join("") }] }));
      at((t += 50), () => ev({ kind: "done", error: null }));
      return null;
    }
    case "side.stop": {
      const sideId = String(p.sideId);
      sideStops.add(sideId);
      setTimeout(() => void emit("daemon-event", { event: "side", sideId, kind: "done", error: null }), 50);
      return null;
    }
    case "side.close":
      return null;
    case "ship.status": {
      const t = findTask(p.taskId);
      return {
        gh: "ready",
        repos: t.repos.map((r, i) => {
          const name = repos.find((x) => x.id === r.repoId)?.name ?? r.repoId;
          // The first repo: a pull request open from the current branch, and an earlier one merged.
          const url = (n: number) => `https://github.com/you/${name}/pull/${n}`;
          const current = i === 0 && t.branch && gitState !== "noPr" && gitState !== "onMain" ? { number: 131, url: url(131), state: "open" as const, title: "Round the checkout total once", branch: t.branch, checks: PREVIEW_CHECKS, mergeState: "blocked" as const } : null;
          const earlier = i === 0 && t.branch && gitState !== "noPr" && gitState !== "onMain" ? { number: 128, url: url(128), state: "merged" as const, title: "Show cents in the cart", branch: "agent/show-cents" } : null;
          return {
            repoId: r.repoId, name, folder: name, branch: gitState === "onMain" ? r.baseBranch : t.branch || null, base: r.baseBranch,
            upstream: gitState === "onMain" ? `origin/${r.baseBranch}` : i === 0 && t.branch && gitState !== "uncommitted" && gitState !== "inMain" ? `origin/${t.branch}` : null,
            uncommitted: i === 0 && (gitState === "uncommitted" || gitState === "behindDirty") ? 3 : 0, commits: i === 0 ? 2 : 0,
            unpushed: i === 0 && (gitState === "uncommitted" || gitState === "unpushed" || gitState === "behindDirty") ? 2 : 0,
            uncommittedAdditions: i === 0 && gitState === "uncommitted" ? 7 : 0,
            uncommittedDeletions: i === 0 && gitState === "uncommitted" ? 2 : 0,
            behind: i === 0 && (gitState === "behind" || gitState === "behindDirty" || gitState === "onMain") ? 3 : 0,
            files: i === 0 && gitState !== "inMain" && gitState !== "onMain" ? 4 : 0, additions: i === 0 && gitState !== "inMain" && gitState !== "onMain" ? 11 : 0, deletions: i === 0 && gitState !== "inMain" && gitState !== "onMain" ? 5 : 0,
            remote: "git@github.com:you/" + name + ".git",
            pr: current,
            prs: [current, earlier].filter((x) => x !== null),
            error: null,
          };
        }),
      };
    }
    case "tasks.removeCheck":
      return findTask(p.taskId).branch ? [{ repo: "web-app", branch: findTask(p.taskId).branch, unpushed: 2 }] : [];
    case "editor.open":
      console.info("[preview] open in VS Code", JSON.stringify(p));
      return null;
    case "tasks.leaveOut":
      for (const f of p.paths as string[]) if (p.out) previewLeftOut.add(f);
      else previewLeftOut.delete(f);
      return null;
    case "tasks.changes": {
      const t = findTask(p.taskId);
      return t.repos.map((r, i) => ({
        repoId: r.repoId,
        name: repos.find((x) => x.id === r.repoId)?.name ?? r.repoId,
        base: r.baseBranch,
        folder: repos.find((x) => x.id === r.repoId)?.name ?? r.repoId,
        error: null,
        files: i > 0 ? [] : SAMPLE_DIFF.map((f) => ({ ...f, uncommitted: true, leftOut: previewLeftOut.has(f.path) })),
      }));
    }
    case "files.list": {
      const t = findTask(p.taskId);
      const path = String(p.path ?? "");
      return (SAMPLE_TREE[path] ?? []).map((e) => ({ ...e, path: path ? `${path}/${e.name}` : e.name, name: e.name }))
        .concat(path === "" ? t.repos.slice(1).map((r) => ({ name: repos.find((x) => x.id === r.repoId)?.name ?? r.repoId, path: repos.find((x) => x.id === r.repoId)?.name ?? r.repoId, dir: true })) : []);
    }
    case "files.read": {
      const path = String(p.path);
      if (path.endsWith(".png")) return { path, text: null, binary: true, truncated: false, size: 48213 };
      const text = SAMPLE_FILES[path] ?? `// ${path}\n` + Array.from({ length: 40 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join("\n") + "\n";
      return { path, text, binary: false, truncated: false, size: text.length };
    }
    case "files.readLinked": {
      // A file a chat linked: the same stand-in text, at a full path in the task's folder.
      const rel = String(p.path);
      const path = rel.startsWith("/") ? rel : `/Users/you/.agent-orchestrator/tasks/preview/${rel.replace(/^\.\//, "")}`;
      const text = SAMPLE_FILES[rel] ?? `// ${rel}\n` + Array.from({ length: 60 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join("\n") + "\n";
      return { path, text, binary: false, truncated: false, size: text.length };
    }
    case "files.image": {
      // A local image: a small drawn chart for any path with "chart" in it; otherwise missing.
      const path = String(p.path);
      if (!/chart/.test(path)) throw new Error(`No file at ${path}.`);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240"><rect width="480" height="240" fill="#1e293b"/>${[60, 120, 90, 180, 150].map((h, i) => `<rect x="${40 + i * 85}" y="${220 - h}" width="60" height="${h}" fill="#38bdf8"/>`).join("")}</svg>`;
      return { mediaType: "image/svg+xml", data: btoa(svg) };
    }
    case "chats.resultImage": {
      // What a step showed Claude: a drawn stand-in for a page.
      const c = document.createElement("canvas");
      [c.width, c.height] = Number(p.index) ? [300, 600] : [800, 500];
      const g = c.getContext("2d")!;
      g.fillStyle = "#f8fafc";
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = "#0ea5e9";
      g.fillRect(0, 0, c.width, 60);
      return { mediaType: "image/png", data: c.toDataURL("image/png").split(",")[1] };
    }
    case "script.run":
      // A command naming a missing file fails, as a real one would.
      if (/missing|does-not-exist/.test(String(p.command))) return { text: `zsh:1: no such file or directory: ${String(p.command)}`, ok: false };
      if (/pmset/.test(String(p.command))) return { text: "82%", ok: true };
      return { text: "\x1b[33mok\x1b[0m", ok: true };
    case "script.suggest":
      // Claude writing a command takes a moment.
      return new Promise((r) => setTimeout(() => r({
        name: "Battery",
        label: "⚡",
        labelColor: "yellow",
        color: "default",
        command: "pmset -g batt | grep -o '[0-9]*%'",
        everySec: 300,
        onClick: "open -a 'Activity Monitor'",
        note: "Reads the battery with pmset; clicking opens Activity Monitor.",
      }), 1200));
    case "terminals.run":
      return `${findTask(p.taskId).tmuxSession}__2`;
    case "app.log":
      // The app's timings (daemon.log in the app): here, the console.
      console.info(`[perf] ${String(p.line)}`);
      return null;
    case "chats.history":
    {
      // In pieces of about maxBytes, as the daemon answers.
      const after = (histories.get(String(p.chatId)) ?? []).filter((e) => e.seq > Number(p.afterSeq ?? 0));
      if (typeof p.maxBytes !== "number") return after;
      let size = 0;
      let n = 0;
      while (n < after.length && (n === 0 || size + JSON.stringify(after[n]).length <= p.maxBytes)) size += JSON.stringify(after[n++]).length;
      return after.slice(0, n);
    }
    case "chats.send": {
      // A turn: working for a few seconds, then done (to see buttons wait for it).
      const w = window as unknown as { __sends?: string[] };
      (w.__sends ??= []).push(String(p.text));
      const c = chats.find((x) => x.id === p.chatId);
      if (c) {
        // As the daemon does: the turn starts at the message (for "Working for 3m").
        c.status = "running";
        c.lastMessageAt = c.updatedAt = new Date().toISOString();
        changed();
        // The message, then a reply streamed a word or two at a time (as the SDK sends
        // it), then its stored copy: to see how a reply appears as it's written.
        const chatId = c.id;
        const log = histories.get(chatId) ?? [];
        histories.set(chatId, log);
        const add = (kind: ChatEntry["kind"], data: unknown) => {
          const entry = { seq: (log[log.length - 1]?.seq ?? 0) + 1, at: new Date().toISOString(), kind, data } as ChatEntry;
          log.push(entry);
          void emit("daemon-event", { event: "chat", chatId, entry });
        };
        const stream = (e: Record<string, unknown>) => void emit("daemon-event", { event: "chatStream", chatId, stream: e });
        add("user", { text: String(p.text) });
        const reply =
          "Here's what changed, and why it fixes the total.\n\n" +
          "The basket added up each line's **price**, but never multiplied it by the quantity, so two of the same item counted once. " +
          "I changed `checkout.ts` to multiply first, then round once at the end, which also stops a cent going missing on big baskets.\n\n" +
          "What I checked:\n\n- one item, quantity 3: total is 3 × the price\n- a mix of items with discounts\n- an empty basket still shows $0.00\n\n" +
          "The fix:\n\n```ts\nconst total = items.reduce((s, i) => s + i.price * i.quantity, 0);\nreturn Math.round(total * 100) / 100;\n```\n\n" +
          "Run the tests:\n\n```bash\nnpm test -- checkout   # 12 passed\n```\n\nOr check it in Python:\n\n```python\ndef total(items):\n    return round(sum(i[\"price\"] * i[\"qty\"] for i in items), 2)\n```\n\n" +
          "Here's a note you could send the team:\n\n" +
          "> The checkout total now counts quantities properly. Two of the same item used to be charged once; that's fixed and rounding happens once at the end.\n\n" +
          "And a longer one, set apart with rules (as Claude sometimes does):\n\n---\n\n" +
          "Hey team, the checkout fix is in. What changed:\n\n- quantities are counted\n- rounding happens once\n\n---\n\n" +
          // As a CLAUDE.md asking for plain text after a lead-in gets it (no quote, no rules).
          "Here's a message you can send:\n\n" +
          "Portkey is an AI gateway. It sits between your app and providers like Anthropic and Bedrock, so you call one API and it routes each request.\n\n" +
          "On top of that it logs every request and tracks cost.\n\n" +
          "Want me to add a test for the quantity case so it can't come back?";
        const pieces = reply.match(/\S+\s*/g) ?? [];
        const thought = "The user wants to know why the total was off. Checking how the basket sums each line, then whether rounding happens per line or once.";
        const started = Date.now();
        let t = 600;
        // First a thought (about 3 s), then the reply.
        setTimeout(() => {
          stream({ type: "message_start" });
          stream({ type: "content_block_start", index: 0, content_block: { type: "thinking" } });
        }, t);
        for (const w of thought.match(/\S+\s*/g) ?? []) {
          t += 120;
          setTimeout(() => stream({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: w } }), t);
        }
        t += 300;
        setTimeout(() => {
          stream({ type: "content_block_stop", index: 0 });
          stream({ type: "content_block_start", index: 1, content_block: { type: "text" } });
        }, t);
        for (const w of pieces) {
          t += 25 + Math.random() * 40;
          setTimeout(() => stream({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: w } }), t);
        }
        setTimeout(() => {
          stream({ type: "content_block_stop", index: 1 });
          add("sdk", { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "thinking", thinking: thought }, { type: "text", text: reply }] } });
          add("sdk", { type: "result", subtype: "success", is_error: false, duration_ms: Date.now() - started });
          c.status = "idle";
          changed();
        }, t + 200);
      }
      return null;
    }
    case "chats.taskOutput": {
      if (p.taskId !== "bg-dev") return null;
      const n = Math.floor(Date.now() / 1000) % 1000;
      const text = ["> web@0.1.0 dev", "> vite", "", "  VITE v6.0.0  ready in 412 ms", "", "  ➜  Local:   http://localhost:4102/", ...Array.from({ length: 6 }, (_, i) => `[vite] page reload src/App.tsx (${n - 5 + i})`)].join("\n") + "\n";
      return { text, size: text.length };
    }
    case "chats.stopTask": {
      // Stopped: its pending approval goes, and the SDK's "stopped" arrives as an entry.
      const c = chats.find((x) => x.id === p.chatId);
      const h = histories.get(String(p.chatId));
      if (!c || !h) return null;
      for (let i = approvals.length - 1; i >= 0; i--) if (approvals[i].chatId === c.id) approvals.splice(i, 1);
      c.background = (c.background ?? []).filter((b) => b.taskId !== p.taskId);
      c.backgroundTasks = c.background.length;
      const entry = { seq: h.length + 1, at: new Date().toISOString(), kind: "sdk" as const, data: { type: "system", subtype: "task_notification", task_id: p.taskId, tool_use_id: "ag-2", status: "stopped", summary: "zellij strengths" } };
      h.push(entry);
      setTimeout(() => {
        void emit("daemon-event", { event: "chat", chatId: c.id, entry });
        changed();
      }, 400);
      return null;
    }
    case "chats.interrupt":
    case "chats.rename":
      return null;
    case "chats.openInTerminal": {
      const c = chats.find((x) => x.id === p.chatId);
      const t = c && tasks.find((x) => x.id === c.taskId);
      if (!c || !t) throw new Error("Chat not found");
      c.terminal = `${t.tmuxSession}__2`;
      changed();
      return c.terminal;
    }
    case "chats.returnFromTerminal": {
      const c = chats.find((x) => x.id === p.chatId);
      if (c) c.terminal = null;
      changed();
      return { closeTerminal: null };
    }
    case "chats.handoff":
      // A made-up note after a moment, like the small model's.
      return new Promise((r) =>
        setTimeout(
          () =>
            r(
              "## Goal\nFix the checkout total so it multiplies each item's price by its quantity.\n\n## Decided so far\n- Fix it in `checkout()` (web/src/checkout.ts), not in the cart.\n\n## Done\n- Found the bug on line 14: the reduce adds `price` only.\n\n## What's left\n- Apply the edit (it was waiting for approval) and run `npm test -- checkout`.\n\n## Files changed\n- web-app: web/src/checkout.ts",
            ),
          1200,
        ),
      );
    case "chats.close":
    case "chats.remove":
      return null;
    case "chats.respond": {
      const i = approvals.findIndex((a) => a.requestId === p.requestId);
      if (i >= 0) approvals.splice(i, 1);
      const c = chats.find((x) => x.id === p.chatId);
      if (c) c.status = "idle";
      changed();
      return null;
    }
    case "tasks.createChat": {
      const t = task("New chat", null, [], "idle");
      tasks.unshift(t);
      return t;
    }
    case "tasks.create": {
      const t = task(String(p.title), (p.projectId as string) || null, (p.repoIds as string[]) ?? [], "idle");
      t.branch = ""; // like the daemon: no branch until there are changes
      t.repos.forEach((r) => (r.branched = false));
      // Like the daemon: a ticket from Issues is kept apart from the title.
      if (typeof p.ticketKey === "string" && p.ticketKey) t.ticketKey = p.ticketKey;
      tasks.unshift(t);
      return t;
    }
    case "tasks.rename":
      return Object.assign(findTask(p.taskId), { title: String(p.title) });
    case "tasks.setProject":
      return Object.assign(findTask(p.taskId), { projectId: (p.projectId as string) || null });
    case "tasks.addRepo": {
      const t = findTask(p.taskId);
      t.repos.push({ repoId: String(p.repoId), worktreePath: `${t.folderPath}/repo`, baseBranch: "main", branched: false, freed: false });
      return t;
    }
    case "tasks.remove":
      tasks.splice(tasks.indexOf(findTask(p.taskId)), 1);
      return null;
    case "tasks.syncBranches":
      return false;
    case "tasks.setCompleted": {
      // Marked at once; the copies are freed (or brought back) a moment later, like the daemon.
      const t = findTask(p.taskId);
      const done = p.completed === true;
      t.completedAt = done ? new Date().toISOString() : null;
      t.copyWork = t.repos.length ? (done ? "freeing" : "restoring") : null;
      setTimeout(() => {
        for (const r of t.repos) r.freed = done;
        t.copyWork = null;
        changed();
      }, 2000);
      return null;
    }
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
    case "projects.remove": {
      // As the daemon: its tasks kept (out of any project) or deleted with it.
      const own = tasks.filter((t) => t.projectId === p.projectId);
      if (own.length && !p.tasks) throw new Error("Remove this project's tasks first.");
      if (p.tasks === "delete") for (const t of own) tasks.splice(tasks.indexOf(t), 1);
      else for (const t of own) t.projectId = null;
      projects.splice(projects.findIndex((x) => x.id === p.projectId), 1);
      return null;
    }
    case "usage.stats":
      return previewUsage(String(p.range ?? "week"));
    case "usage.setPrice": {
      const model = String(p.model);
      previewPrices = previewPrices.filter((o) => o.model !== model);
      if (p.mapTo) previewPrices.push({ model, mapTo: String(p.mapTo) });
      else if (p.price) previewPrices.push({ model, price: p.price as { input: number; output: number } });
      return null;
    }
    case "storage.usage": {
      const MB = 1048576;
      return new Promise((r) => setTimeout(r, 600)).then(() => ({
        dataDir: "/Users/you/.agent-orchestrator",
        tasks: tasks.map((t, i) => ({
          taskId: t.id,
          title: t.title,
          completed: !!t.completedAt,
          folderPath: t.folderPath,
          repos: t.repos.map((r) => ({
            name: repos.find((x) => x.id === r.repoId)?.name ?? r.repoId,
            freed: !!t.completedAt,
            code: t.completedAt ? 0 : 1.9 * MB,
            build: t.completedAt ? 0 : [148, 612, 0, 37][i % 4] * MB,
            dependencies: t.completedAt ? 0 : 789 * MB,
          })),
          other: 0.02 * MB,
        })),
        database: 4.7 * MB,
        logs: 0.03 * MB,
        other: 0.4 * MB,
        clones: { path: "/Users/you/Repositories", bytes: 412 * MB },
        measuredAt: new Date().toISOString(),
      }));
    }
    case "tasks.notes.get":
      return taskNotes.get(String(p.taskId)) ?? "";
    case "tasks.notes.set":
      taskNotes.set(String(p.taskId), String(p.content ?? ""));
      return null;
    case "projects.getNotes":
      return "# Project notes\n\nShared instructions for every task in this project.\n";
    case "projects.setNotes":
      return null;
    case "claude.info":
      return { using: "yours", yours: { version: "2.1.338", path: "/Users/you/.local/bin/claude" }, bundled: "2.1.335", latest: "2.1.340" };
    case "claude.update":
      return new Promise((r) => setTimeout(() => r({ message: "Successfully updated from 2.1.338 to version 2.1.340", info: { using: "yours", yours: { version: "2.1.340", path: "/Users/you/.local/bin/claude" }, bundled: "2.1.335", latest: "2.1.340" } }), 1500));
    case "tasks.pullRequests": {
      // Sample: the task's pull request with a failing check, a review asking for changes and a line comment.
      const t = tasks.find((x) => x.id === p.taskId);
      const r = t?.repos[0];
      if (!t || !r) return { gh: "ready", prs: [] };
      const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
      return {
        gh: "ready",
        prs: [
          {
            repoId: r.repoId,
            repoName: repos.find((x) => x.id === r.repoId)?.name ?? "web-app",
            number: 142,
            url: "https://github.com/example/web-app/pull/142",
            title: t.title,
            body: "## What\n\nFixes the checkout total when a discount and a gift card are both used.\n\n## Testing\n\n- [x] Unit tests\n- [ ] Tried it on staging",
            state: "open",
            author: "you",
            base: "main",
            branch: t.branch || "fix-total",
            createdAt: at(30),
            additions: 184,
            deletions: 37,
            changedFiles: 6,
            review: "changes",
            mergeable: "yes",
            behind: true,
            mergeState: "behind",
            requiredKnown: true,
            autoMerge: false,
            checks: [
              ...PREVIEW_CHECKS,
            ],
            reviewRequests: ["jo-r"],
            reviews: [{ author: "sam-k", state: "CHANGES_REQUESTED", body: "Nearly there: one case left (see the line comment).", at: at(5) }],
            comments: [
              { author: "sam-k", body: "This rounds before the gift card is taken off; it should round after.", at: at(5.1), path: "src/checkout/total.ts", line: 48, url: "https://github.com/example/web-app/pull/142#discussion_r1" },
              { author: "you", body: "Good catch, fixing.", at: at(4), path: null, line: null, url: null },
              // A bot's report: icons in the line, line breaks kept, a warning box, a fold.
              {
                author: "quality-bot",
                body: "## Quality Gate passed\n**Issues**\n<img src=\"https://github.githubassets.com/images/icons/emoji/unicode/2705.png\" width=\"16\"> [0 New issues](https://example.com)\n<img src=\"https://github.githubassets.com/images/icons/emoji/unicode/1f527.png\" width=\"16\"> [0 Fixed issues](https://example.com)\n\n> [!WARNING]\n> One finding has no fix yet.\n\n<details><summary>21 findings</summary><ul><li><code>base-image</code></li></ul></details>\n\n| Policy | Policy value | Current value | Policy status | Approval |\n|---|---|---|---|---|\n| TestCoverage_Overall_Minimum | 70% | 93% | PASSED | [See the report](https://example.com) |\n| CodeQuality_QualityGate_Level | Medium_No_Coverage | Medium_No_Coverage | PASSED | [See the report](https://example.com) |",
                at: at(3), path: null, line: null, url: null,
              },
            ],
          },
        ],
      };
    }
    case "tasks.pullRequestAction":
      return undefined;
    case "github.pullRequest": {
      // Sample: the task tab's pull request, under the repo and number picked on the Pull requests page.
      const base = handle("tasks.pullRequests", { taskId: tasks.find((x) => x.repos.length)?.id }) as { gh: string; prs: Record<string, unknown>[] };
      const repo = String(p.repo);
      const number = Number(p.number);
      return { ...base, prs: base.prs.slice(0, 1).map((x) => ({ ...x, repoId: `gh:${repo}`, repoName: repo, number, url: `https://github.com/${repo}/pull/${number}` })) };
    }
    case "github.pullRequestAction":
      return undefined;
    case "github.prLinks":
      return { ...previewPrLinks };
    case "github.linkPr":
      if (typeof p.taskId === "string" && p.taskId) previewPrLinks[String(p.url)] = p.taskId;
      else delete previewPrLinks[String(p.url)];
      return null;
    case "github.myPullRequests": {
      // Sample: two waiting on your review, yours (one from a task's branch), one you commented on, one merged.
      const day = 86_400_000;
      const ago = (d: number) => new Date(Date.now() - d * day).toISOString();
      const t = tasks.find((x) => x.branch);
      const pr = (repo: string, number: number, rest: Record<string, unknown>) => ({ url: `https://github.com/${repo}/pull/${number}`, number, repo, branch: "", state: "open", review: null, checks: null, mergedAt: null, author: "you", updatedAt: ago(0.1), ...rest });
      return {
        gh: "ready",
        prs: [
          pr("example/payments", 512, { title: "PAY-447 Retry failed refunds with backoff", branch: "pay-447-refund-retry", author: "sam-k", review: "waiting", checks: "pass", group: "review", updatedAt: ago(0.05) }),
          pr("example/web-app", 148, { title: "Move the settings page to the new layout", branch: "settings-layout", author: "jo-r", review: "waiting", checks: "pending", group: "review", updatedAt: ago(1) }),
          pr("example/web-app", 142, { title: t?.title ?? "Fix the checkout total", branch: t?.branch ?? "fix-total", review: "changes", checks: "pass", group: "mine", updatedAt: ago(0.2) }),
          pr("example/payments", 509, { title: "PAY-431 Show card fees before paying", branch: "pay-431-card-fees", review: "approved", checks: "fail", group: "mine", updatedAt: ago(2) }),
          pr("example/web-app", 141, { title: "Bump the payments SDK", branch: "chore/bump-payments", state: "draft", group: "mine", updatedAt: ago(3) }),
          pr("example/platform", 77, { title: "Cache the feature flags per region", branch: "flags-cache", author: "alex-m", review: "approved", checks: "pass", group: "involved", updatedAt: ago(1.5) }),
          pr("example/web-app", 137, { title: "Tidy the order emails", branch: "order-emails", state: "merged", mergedAt: ago(2), group: "merged", updatedAt: ago(2) }),
        ],
      };
    }
    case "repos.pullRequests": {
      // Sample: the first two tasks on the repo have pull requests, plus two opened by hand.
      const on = tasks.filter((t) => t.repos.some((r) => r.repoId === p.repoId) && t.branch);
      const url = (n: number) => `https://github.com/example/web-app/pull/${n}`;
      const day = 86_400_000;
      const prs = [
        on[0] && { number: 142, url: url(142), title: on[0].title, branch: on[0].branch, state: "open", review: "changes", checks: "pass", mergedAt: null },
        on[1] && { number: 139, url: url(139), title: on[1].title, branch: on[1].branch, state: "open", review: "approved", checks: "pending", mergedAt: null },
        { number: 141, url: url(141), title: "Bump the payments SDK", branch: "chore/bump-payments", state: "open", review: "waiting", checks: "fail", mergedAt: null },
        { number: 135, url: url(135), title: "Draft: new receipts layout", branch: "receipts-layout", state: "draft", review: null, checks: null, mergedAt: null },
        { number: 131, url: url(131), title: "Fix flaky cart test", branch: "fix/flaky-cart", state: "merged", review: null, checks: null, mergedAt: new Date(Date.now() - 2 * day).toISOString() },
      ].filter(Boolean);
      return { gh: "ready", prs };
    }
    case "repos.info":
      return {
        branch: "main", changedFiles: 0, lastCommit: "Fix typo in README",
        webUrl: "https://github.com/example/web-app",
        description: "The shop's storefront: product pages, the basket and checkout, in Next.js.",
        descriptionFrom: "github",
      };
    case "repos.remove":
      repos.splice(repos.findIndex((x) => x.id === p.repoId), 1);
      return null;
    case "terminals.create":
      return `${findTask(p.taskId).tmuxSession}__2`;
    case "terminals.openExternal":
      console.info("[preview] open in Terminal app", JSON.stringify(p));
      return null;
    case "terminals.attach":
      throw new Error("Terminals don't run in the browser preview.");
    case "terminals.find":
      return null;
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

let previewPrices: { model: string; mapTo?: string; price?: { input: number; output: number; cacheRead?: number | null; cacheWrite?: number | null } }[] = [];

/** Settings → Usage's figures, made up but steady (the same range gives the same bars). */
function previewUsage(range: string) {
  const now = Date.now();
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const DAY = 86_400_000;
  const bucket = range === "day" ? "hour" : range === "all" ? "week" : "day";
  const count = range === "day" ? new Date(now).getHours() + 1 : range === "week" ? 7 : range === "month" ? 30 : range === "quarter" ? 90 : 15;
  const step = bucket === "hour" ? 3_600_000 : bucket === "week" ? 7 * DAY : DAY;
  const from = range === "day" ? day.getTime() : day.getTime() - (count - 1) * step;
  const t = (cost: number) => ({ cost, input: Math.round(cost * 20), output: Math.round(cost * 9000), cacheRead: Math.round(cost * 1.8e6), cacheWrite: Math.round(cost * 40000), replies: Math.round(cost * 6) });
  const wave = (i: number, k: number) => Math.max(0, Math.sin(i * 1.7 + k) * 0.5 + 0.6);
  const scale = bucket === "hour" ? 2 : bucket === "week" ? 120 : 30;
  const buckets = Array.from({ length: count }, (_, i) => {
    const quiet = bucket === "hour" && (i < 9 || i > 22);
    const byModel: Record<string, ReturnType<typeof t>> = {};
    if (!quiet) {
      byModel["Opus 5.5"] = t(+(scale * wave(i, 0)).toFixed(2));
      if (i % 3 === 0) byModel["Opus 5"] = t(+(scale * 0.4 * wave(i, 1)).toFixed(2));
      if (i % 4 === 1) byModel["Sonnet 5.5"] = t(+(scale * 0.1).toFixed(2));
      if (i % 5 === 2) byModel["Haiku 5.5"] = t(0.02);
    }
    return { start: new Date(from + i * step).toISOString(), byModel };
  });
  const sum = (f: (x: ReturnType<typeof t>) => number, model?: string) =>
    buckets.reduce((a, b) => a + Object.entries(b.byModel).filter(([m]) => !model || m === model).reduce((n, [, x]) => n + f(x), 0), 0);
  const totalsFor = (model?: string) => ({ cost: sum((x) => x.cost, model), input: sum((x) => x.input, model), output: sum((x) => x.output, model), cacheRead: sum((x) => x.cacheRead, model), cacheWrite: sum((x) => x.cacheWrite, model), replies: sum((x) => x.replies, model) });
  const totals = totalsFor();
  const models = ["Opus 5.5", "Opus 5", "Sonnet 5.5", "Haiku 5.5"].map((m) => ({ model: m, ...totalsFor(m) })).filter((m) => m.replies > 0);
  const share = (k: number) => ({ cost: totals.cost * k, input: Math.round(totals.input * k), output: Math.round(totals.output * k), cacheRead: Math.round(totals.cacheRead * k), cacheWrite: Math.round(totals.cacheWrite * k), replies: Math.round(totals.replies * k) });
  return {
    range,
    from: new Date(from).toISOString(),
    to: new Date(now).toISOString(),
    bucket,
    buckets,
    totals: { ...totals, sessions: Math.max(1, Math.round(count / 2)), unpricedReplies: 0 },
    previous: range === "all" ? null : { cost: totals.cost * 1.2, tokens: (totals.input + totals.output + totals.cacheRead + totals.cacheWrite) * 1.1 },
    models,
    projects: [
      { label: "kuroko-app", path: "/Users/you/.agent-orchestrator/projects/kuroko-app", where: "~/.agent-orchestrator/projects/kuroko-app", kuroko: true, ...share(0.45) },
      { label: "car-tracker", path: "/Users/you/projects/car-tracker", where: "~/projects/car-tracker", kuroko: false, ...share(0.3) },
      { label: "~ (home folder)", path: "/Users/you", where: "~", kuroko: false, ...share(0.25) },
    ],
    since: new Date(now - 100 * DAY).toISOString(),
    scanning: false,
    gateway: null,
    pricesAsOf: "2026-12-05",
    unpriced: [{ model: "work-opus-latest", replies: 214 }],
    overrides: previewPrices,
    pricedModels: [
      { id: "claude-opus-5-5", name: "Opus 5.5" },
      { id: "claude-opus-5", name: "Opus 5" },
      { id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
      { id: "claude-haiku-5-5", name: "Haiku 5.5" },
    ],
  };
}
