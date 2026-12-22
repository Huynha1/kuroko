// Wire protocol between the Tauri app and the daemon.
//
// Transport: a Unix domain socket (local only, no TCP port), one JSON object
// per line. The app sends requests; the daemon replies with a response carrying
// the same id, and pushes events at any time (state changes, later agent output).

import { homedir } from "node:os";
import { join } from "node:path";

export const STATE_DIR = process.env.AGENT_ORCHESTRATOR_HOME ?? join(homedir(), ".agent-orchestrator");
export const SOCKET_PATH = join(STATE_DIR, "daemon.sock");
export const PID_PATH = join(STATE_DIR, "daemon.pid");
export const DB_PATH = join(STATE_DIR, "state.db");
/** Tasks without a project: tasks/<task>/<repo>/ */
export const TASKS_DIR = join(STATE_DIR, "tasks");
/** Projects: projects/<project>/{CLAUDE.md, docs/, tasks/<task>/<repo>/} */
export const PROJECTS_DIR = join(STATE_DIR, "projects");

/** Our own tmux server (`tmux -L <name>`), so we never touch the user's tmux or ~/.tmux.conf. (Tests use one of their own.) */
export const TMUX_SOCKET = process.env.AGENT_ORCHESTRATOR_TMUX ?? "agent-orchestrator";

/**
 * Bump on every change the app relies on (a new request, event or field): the app
 * restarts a running daemon whose version differs. Without a bump an older daemon
 * keeps running and answers "unknown method".
 */
export const PROTOCOL_VERSION = 72;

/**
 * One piece of background work a chat's agent started and Claude Code says is still running:
 * a subagent ("local_agent"), a shell command ("local_bash"), a Monitor ("monitor"…) or other.
 */
export interface BackgroundTask {
  taskId: string;
  type: string;
  description: string;
  /** A shell command's output file (chats.taskOutput reads it); unknown for other kinds. */
  outputFile?: string;
  /** When it started (ms since 1970): Claude Code's task_started, else when it was first listed. */
  startedAt?: number;
}

/** The title of a task made with ⌘N; its first chat names it. */
export const NEW_CHAT_TITLE = "New chat";

/** Completed tasks delete themselves this long after being marked completed. */
export const COMPLETED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** "queued": an agent is waiting for a free slot (Settings → Claude caps how many run at once). */
export type TaskStatus = "running" | "needs_approval" | "queued" | "idle" | "done" | "error";

/** The user's workflow label for a task (separate from the agent's status). */
export const TASK_LABELS = ["in-progress", "in-review", "blocked", "done"] as const;
export type TaskLabel = (typeof TASK_LABELS)[number];

/** Optional icon and colour shown next to a project or task (names from the app's palette). */
export interface Appearance {
  icon: string | null;
  color: string | null;
}

/** A git repository registered with the app. */
export interface Repo {
  id: string;
  name: string;
  repoPath: string;
  createdAt: string;
}

/**
 * A group of related tasks (like an epic) sharing instructions and reference
 * files. Its CLAUDE.md sits above every task folder in it, so Claude Code
 * loads it automatically for each task's agent.
 */
export interface Project {
  id: string;
  name: string;
  title: string;
  folderPath: string;
  /** Repos pre-ticked when creating a task in this project. */
  defaultRepoIds: string[];
  icon: string | null;
  color: string | null;
  /** How its tasks' branches are named ("EEAC-{n}-{slug}", or a prefix); null: the repos' own rules, else agent/<task>. */
  branchTemplate: string | null;
  createdAt: string;
}

/** One repo's part of a task: a worktree on the task's branch. */
export interface TaskRepo {
  repoId: string;
  worktreePath: string;
  baseBranch: string;
  /**
   * Whether this worktree is on the task's branch yet. Worktrees start detached
   * (no branch); the daemon creates the branch once the repo has changes.
   */
  branched: boolean;
  /**
   * The copy's files were freed when the task was completed (its branch is kept);
   * reopening the task, or an agent using the repo, brings it back.
   */
  freed: boolean;
}

/** A unit of work (e.g. a Jira ticket) spanning one or more repos. */
export interface Task {
  id: string;
  name: string;
  title: string;
  ticketKey: string | null;
  projectId: string | null;
  status: TaskStatus;
  branch: string;
  /** Every branch the task has worked on: `branch` first, then any later ones (a second pull request). */
  branches: string[];
  /** Where the agent and terminal run. Contains one worktree per repo. */
  folderPath: string;
  tmuxSession: string;
  port: number;
  sessionId: string | null;
  repos: TaskRepo[];
  label: TaskLabel | null;
  /** Flagged as urgent by the user: shown with a red "!" and listed first. */
  urgent: boolean;
  /** When the user marked it completed (it then deletes itself after a week); null = open. */
  completedAt: string | null;
  /** Disk work after completing or reopening: freeing the copies, or bringing them back (snapshot only). */
  copyWork?: "freeing" | "restoring" | null;
  /** Why the last of that failed, if it did (snapshot only). */
  copyError?: string | null;
  /** What's left to do in git, for the sidebar (snapshot only; read in the background). */
  git?: TaskGitSummary | null;
  /** Programs listening on a local port from inside the task's folder (snapshot only). */
  devServers?: DevServer[];
  icon: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What one chat's agent is doing. A task's status is worked out from its chats. */
/** "queued": a message is waiting for a free slot, because the cap on running agents is reached. */
export type ChatStatus = "idle" | "running" | "needs_approval" | "queued" | "error";

/**
 * One chat tab: its own Claude session, run through the Agent SDK in the task
 * folder. `tabKey` ties it to the app's tab ("main" for a task's first chat).
 */
export interface Chat {
  id: string;
  taskId: string;
  tabKey: string;
  /** null until named (Phase 4 auto titles) or renamed. */
  title: string | null;
  /** Set by hand: never overwritten by an automatic title. */
  titleByUser: boolean;
  /** The Claude session, once it has started (for resuming and "Open in terminal"). */
  sessionId: string | null;
  /** The model picked for this chat (an alias like "sonnet" or a full id); null = Claude Code's default. */
  model: string | null;
  /** How tool use is approved: ask (default), accept edits, plan first, or auto (Claude decides). */
  permissionMode: ChatMode;
  /** Reasoning effort; null = the model's default. */
  effort: Effort | null;
  status: ChatStatus;
  error: string | null;
  /** Tokens, cost and time so far, for the status line; null before the first turn ends. */
  usage: ChatUsage | null;
  /**
   * Set while the chat is handed over to the Claude Code CLI ("Open in terminal"):
   * the terminal (tmux session) it runs in. The app doesn't send to it meanwhile.
   */
  terminal: string | null;
  /** The terminal was opened just for this chat: the app closes its tab when the chat comes back. */
  terminalOwned?: boolean;
  /** Background subagents (or other background work) still running after its turn (snapshot only). */
  backgroundTasks?: number;
  /** Those tasks, as Claude Code lists them (snapshot only). */
  background?: BackgroundTask[];
  /** When it was last sent a message, since the daemon started: the current turn's start (snapshot only). */
  lastMessageAt?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * A chat's usage, from the SDK's figures at the end of each turn. Session
 * totals are for the current Claude session (a /clear starts a new one);
 * times and turns add up every turn of the chat. Costs are the SDK's estimate
 * at list prices, not a bill.
 */
export interface ChatUsage {
  /** The model of the last turn, as the API reports it (e.g. "claude-opus-5-5"). */
  model: string | null;
  /** Tokens in the context window now, and the window's size (null if unknown). */
  contextTokens: number | null;
  contextWindow: number | null;
  costUsd: number;
  turnCostUsd: number;
  /** Session totals: new input, output, and cache reads and writes. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** The last turn's input (new + cache) and output tokens. */
  turnInputTokens: number;
  turnOutputTokens: number;
  /** Finished turns in this chat. */
  turns: number;
  /** Time Claude spent working, and time waiting on the API, over all turns. */
  workMs: number;
  apiMs: number;
  lastTurnMs: number;
  /** When the last turn ended. */
  at: string;
}

/**
 * A chat history entry, stored in order:
 * - "user": what the user sent, `{ text }`
 * - "sdk": a message from the Agent SDK (assistant, tool results, result, init…)
 * - "approval": the agent asked to use a tool (an `ApprovalRequest`)
 * - "approval_result": how it was answered, `{ requestId, decision }`
 * - "error": the run failed, `{ message }`
 * - "notice": something the user should know, `{ message }` (e.g. stopped, daemon restarted)
 */
export type ChatEntryKind = "user" | "sdk" | "approval" | "approval_result" | "error" | "notice";

export interface ChatEntry {
  seq: number;
  at: string;
  kind: ChatEntryKind;
  data: unknown;
}

/** A tool use waiting for the user's answer. */
export interface ApprovalRequest {
  requestId: string;
  chatId: string;
  toolName: string;
  toolUseId: string;
  input: Record<string, unknown>;
  /** e.g. "Claude wants to edit src/app.ts", when the agent provides one. */
  title: string | null;
  description: string | null;
  /** Whether "always allow" can be offered. */
  canAlwaysAllow: boolean;
  /** Set when the agent was blocked by a path outside the task folder. */
  blockedPath: string | null;
}

export type ApprovalDecision = "allow" | "always" | "deny";

/** App-wide settings for how agents run (Settings → Claude). */
export interface AgentSettings {
  /**
   * Compact a conversation once its context reaches this many tokens (at least
   * 100k), so long chats stay cheaper per message. null = Claude Code's default,
   * close to the model's full window (about 1M for Opus).
   */
  compactAt: number | null;
  /** New chats start with these (null: Claude Code's own default). */
  defaultModel: string | null;
  defaultEffort: Effort | null;
  defaultMode: ChatMode;
  /** At most this many agents work at once; more wait their turn. null = no cap. */
  maxRunning: number | null;
  /** The side panel's chats use this model (null: Claude Code's default). */
  sideModel: string | null;
  /** Where repos Kuroko clones go (a folder of repos, one level). null = ~/Repositories. */
  cloneDir: string | null;
  /** The Obsidian vault linked in Settings → Obsidian: its notes open in the side panel (read-only). null: none linked. */
  obsidianVault: string | null;
  /**
   * Turning an MCP server off or on applies to: "task", that task only (Claude Code keeps it per
   * folder); "all", every task, new ones too (Kuroko keeps the list: `mcpOff`).
   */
  mcpScope: "task" | "all";
  /** The servers off in every task, when `mcpScope` is "all". */
  mcpOff: string[];
}

/** An MCP server as a chat's Claude Code sees it (/mcp). */
export interface McpServer {
  name: string;
  status: "connected" | "failed" | "needs-auth" | "pending" | "disabled";
  error: string | null;
  /** Where it's configured: user, project, local, plugin, … */
  scope: string | null;
  /** Its URL, or the command it runs. */
  target: string | null;
  tools: number;
}

/** The Claude login agents run with, as Claude Code reports it. */
export interface ClaudeAccount {
  /** e.g. "Claude Pro", "API key", "Amazon Bedrock". */
  method: string;
  email: string | null;
  organization: string | null;
  /** "pro", "max", ... when signed in with a Claude plan. */
  plan: string | null;
  at: string;
}

export interface Snapshot {
  projects: Project[];
  repos: Repo[];
  tasks: Task[];
  chats: Chat[];
  /** Tool uses waiting for an answer, across all chats. */
  approvals: ApprovalRequest[];
  /** Chat and task ids whose title is being generated right now. */
  naming: string[];
  /** The Claude plan's usage limits; null when unknown or not on a plan (e.g. an API key). */
  planLimits: PlanLimits | null;
  /** Portkey's budget for the gateway Claude Code uses (a Mac that goes through Portkey); null when unknown. */
  portkey: PortkeyBudget | null;
  /** The Portkey gateways in ~/.agent-orchestrator/gateways.json (none built in). */
  portkeyGateways: PortkeyGateway[];
  /** Claude Code's gateway address (ANTHROPIC_BASE_URL) when it isn't one of those yet: Settings offers to add it. */
  gatewayToAdd: string | null;
  /** Who agents run as; null until Claude Code has been asked (shortly after start). */
  account: ClaudeAccount | null;
  settings: AgentSettings;
}

/** One usage window of the Claude plan. */
export interface LimitWindow {
  /** Share of the window used, 0–100. */
  percent: number;
  /** When it resets (ISO time); null before the window has started. */
  resetsAt: string | null;
}

/** The plan's limits, account-wide (claude.ai, the CLI and this app all count). */
export interface PlanLimits {
  /** e.g. "pro", "max". */
  plan: string | null;
  fiveHour: LimitWindow | null;
  /** The weekly limit for all models. */
  weekly: LimitWindow | null;
  /** When they were read. */
  at: string;
}

/** Portkey's spend limit, when Claude Code goes through a Portkey gateway. */
export interface PortkeyBudget {
  /** "expired": Portkey refused the key (401: expired or revoked; 403: not allowed to read budgets); the figures are then null. */
  status: "ok" | "expired";
  /** How often it resets (null when expired). */
  period: "weekly" | "monthly" | null;
  /** The period's cap, in dollars. */
  limit: number | null;
  /** Spent this period, in dollars. */
  used: number | null;
  /** When it resets (ISO time). */
  resetsAt: string | null;
  /** When the period began (a week, or a calendar month, before the reset). */
  periodStart: string | null;
  /** The period's spend as Portkey's points (each its time and dollars), for a daily breakdown. */
  points: { at: string; cost: number }[];
  /** When it was read. */
  at: string;
}

/** A Portkey gateway of the person's own (gateways.json; Settings → Claude & chats → Gateway). The key itself never comes to the app. */
export interface PortkeyGateway {
  id: string;
  name: string;
  note: string;
  /** Where its keys are made. */
  keysUrl: string;
  baseUrl: string;
  /** Claude Code is set to use it (its ANTHROPIC_BASE_URL). */
  active: boolean;
  /** Its key in the Keychain: the last 4 characters, and when it was saved (null: not known). */
  key: { last4: string; savedAt: string | null } | null;
  /** Active, with a key in Claude Code's settings that isn't in the Keychain yet: can be saved there. */
  canImport: boolean;
  /** Active, with a key saved here, and Claude Code's settings now hold a different one (something outside Kuroko changed it). */
  keyChanged: boolean;
  /** Its budget, read with its own key; null when not read (no key) or unreadable. */
  budget: PortkeyBudget | null;
}

export const CHAT_MODES = ["auto", "default", "acceptEdits", "plan"] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

/** A file to attach to a message: its bytes (pasted) or a path on disk (dropped or picked). */
export interface AttachmentInput {
  /** Its tag in the message text, e.g. "Image 1". */
  label?: string;
  name?: string;
  mediaType?: string;
  /** base64 */
  data?: string;
  path?: string;
}

/** A file attached to a message, saved in the task's `.attachments/` folder. */
export interface Attachment {
  name: string;
  mediaType: string;
  path: string;
  /** Inside the task folder, e.g. ".attachments/20261126-195900-screenshot.png". */
  relPath: string;
  size: number;
  /** Its tag in the message text, e.g. "Image 1". */
  label?: string;
}

/** One of Claude Code's model settings, checked against the gateway in use (claude.checkModelSettings). */
export interface ModelSettingCheck {
  /** The env setting, e.g. "CLAUDE_CODE_SUBAGENT_MODEL". */
  setting: string;
  /** As written ("sonnet", "…[1m]"). */
  value: string;
  /** The model it sends to the gateway. */
  model: string;
  /** Set by the organisation (managed settings or MDM profile), which the user can't change. */
  managed: boolean;
  /** The gateway offers it (true), refuses it (false), or couldn't be asked (null). */
  ok: boolean | null;
  /** The gateway's answer, when not offered or not known. */
  detail?: string;
}

export interface ModelSettingsCheck {
  /** The gateway's name (from gateways.json) or host; null when Claude Code talks to Anthropic directly. */
  gateway: string | null;
  checks: ModelSettingCheck[];
}

/** A model the chat can use, as Claude Code lists them. */
/** The models the gateway Claude Code goes through offers (claude.gatewayModels). */
export interface GatewayModels {
  /** The gateway's host, or null when Claude Code talks to Anthropic directly. */
  gateway: string | null;
  /** As the gateway lists them: its ID, and its own name for it if it has one. */
  /** `alias`: Claude Code's own entry ("opus"…) that already uses this model. */
  models: { id: string; name: string | null; alias?: string }[];
  /** The gateway wouldn't list its models (then `models` are only those Claude Code's settings name). */
  error?: string;
  /** Claude Code's model settings (ANTHROPIC_DEFAULT_OPUS_MODEL…) → the gateway model each one names. */
  mapping: Record<string, string>;
  /** A setting given as a short name (ANTHROPIC_MODEL=sonnet), resolved in `mapping`: the name it was given as. */
  aliases?: Record<string, string>;
  /** Env settings the organisation sets (managed settings or an MDM profile): the user's own don't apply. */
  managed?: string[];
  /** The organisation's auto-compact window (tokens), which Kuroko's own setting can't change. */
  managedCompactWindow?: number | null;
}

export interface ChatModel {
  value: string;
  displayName: string;
  description: string;
  /** Effort levels it supports (none: no effort setting). */
  efforts: Effort[];
  /** Whether "auto" mode works with it. */
  supportsAutoMode: boolean;
}

/** A slash command the chat box can offer: Claude Code's (skills, custom and built-in commands). */
export interface ChatCommand {
  name: string;
  description: string;
  argumentHint: string;
  aliases?: string[];
  /** Claude Code's own command; others are skills (yours, a project's or a plugin's). */
  builtin?: boolean;
}

/** A skill as Settings → Skills shows it, with where it comes from. */
export interface SkillInfo {
  name: string;
  description: string;
  argumentHint: string;
  /**
   * yours: ~/.claude/skills or ~/.claude/commands (can be moved to the Trash);
   * claude.ai: synced from your claude.ai account; plugin: part of an installed
   * plugin (removed by uninstalling it); repo: in one of your repositories'
   * .claude folder (can be moved to the Trash, a change to commit there);
   * other: Claude Code didn't say.
   */
  source: "yours" | "claude.ai" | "plugin" | "repo" | "other";
  /** The plugin's name, for plugin skills. */
  plugin: string | null;
  /** The plugin's install id ("vercel@claude-plugins-official"), for uninstalling it. */
  pluginId: string | null;
  /** The repository's id and name, for a repo's own skills. */
  repoId?: string | null;
  repo?: string | null;
  /** The skill's folder, or the command's .md file. */
  path: string | null;
}

/** One of your pull requests in a repo (its page lists them, by task where one made it). */
export interface RepoPullRequest {
  number: number;
  url: string;
  title: string;
  /** The branch it is from. */
  branch: string;
  state: "open" | "draft" | "merged";
  /** Reviewers' verdict so far ("waiting": none yet). */
  review: "approved" | "changes" | "waiting" | null;
  /** Its checks taken together (null: it has none). */
  checks: "pass" | "fail" | "pending" | null;
  /** When it merged (merged ones show for a week). */
  mergedAt: string | null;
}

export interface RepoPullRequests {
  gh: GhState;
  prs: RepoPullRequest[];
}

/** The Pull request tab: a task's pull request in one repo, in full. */
/** GitHub's own verdict on merging: clean (all through), unstable (mergeable; optional checks not passing), blocked (a required check or review missing), behind, dirty (conflicts), draft, hooks (mergeable, with hooks), unknown (still working it out). */
export type MergeState = "clean" | "unstable" | "blocked" | "behind" | "dirty" | "draft" | "hooks" | "unknown";

export interface TaskPrCheck {
  name: string;
  workflow: string | null;
  /** fail: a real failure; blocked: waits for a person's approval; cancelled: cancelled or timed out. */
  state: "pass" | "fail" | "pending" | "skipped" | "blocked" | "cancelled";
  /** Its log or page (null: none). */
  url: string | null;
  /** A GitHub Actions job: its log can be read (gh run view), and it can be re-run. */
  actions: boolean;
  /** One the repo's rules require before merging (known from `gh pr checks --required`; missing: not known). */
  required?: boolean;
}

export interface TaskPrComment {
  author: string;
  body: string;
  at: string;
  /** A review comment on a line of a file (null: on the conversation). */
  path: string | null;
  line: number | null;
  url: string | null;
}

export interface TaskPr {
  repoId: string;
  repoName: string;
  number: number;
  url: string;
  title: string;
  body: string;
  state: "open" | "draft" | "merged" | "closed";
  author: string;
  base: string;
  branch: string;
  createdAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  review: "approved" | "changes" | "waiting" | null;
  mergeable: "yes" | "conflicts" | "unknown";
  /** Its base branch has moved on (and the repo wants it up to date). */
  behind: boolean;
  /** GitHub's verdict on merging it. */
  mergeState: MergeState;
  /** Which checks are required is known (each has `required`); false: gh couldn't say. */
  requiredKnown: boolean;
  autoMerge: boolean;
  checks: TaskPrCheck[];
  /** Asked for, no review yet. */
  reviewRequests: string[];
  reviews: { author: string; state: string; body: string; at: string }[];
  comments: TaskPrComment[];
}

export interface TaskPullRequests {
  gh: GhState;
  prs: TaskPr[];
}

export type TaskPrAction =
  | { kind: "ready" }
  | { kind: "draft" }
  | { kind: "comment"; body: string }
  | { kind: "reviewers"; reviewers: string[] }
  | { kind: "rerun" }
  | { kind: "updateBranch" }
  | { kind: "merge"; method: "squash" | "merge" | "rebase"; auto: boolean }
  | { kind: "cancelAutoMerge" }
  | { kind: "close" }
  | { kind: "reopen" };

/** The Pull requests page: one of yours, or one you're involved in, on any repo. */
export interface MyPullRequest extends RepoPullRequest {
  /** owner/name on GitHub. */
  repo: string;
  /** Who opened it (their GitHub login). */
  author: string;
  updatedAt: string;
  /** review: waiting on your review; mine: yours, open; involved: others' you've reviewed, commented on or been mentioned in; merged: yours, this week. */
  group: "review" | "mine" | "involved" | "merged";
}

export interface MyPullRequests {
  gh: GhState;
  prs: MyPullRequest[];
  /** Groups GitHub didn't answer for (asked twice); the rest are shown. */
  missed?: ("review" | "mine" | "involved" | "merged")[];
}

/** Settings → About: the Claude Code chats run (yours when it's at least as new as Kuroko's own). */
export interface ClaudeCodeInfo {
  using: "yours" | "bundled";
  /** Your installed `claude`, if any. */
  yours: { version: string; path: string } | null;
  /** The copy that comes with Kuroko (changes only when Kuroko updates). */
  bundled: string;
  /** The newest Claude Code out (null: couldn't ask). */
  latest: string | null;
}

export interface RepoInfo {
  branch: string;
  changedFiles: number;
  lastCommit: string;
  /** The repo's page on GitHub (from its "origin" remote), if it's there. */
  webUrl: string | null;
  /** What the repo is: GitHub's description, else package.json's, else the README's first paragraph. */
  description: string | null;
  /** Where the description came from. */
  descriptionFrom: "github" | "package" | "readme" | null;
}

export type Request = { id: number; method: string; params?: Record<string, unknown> };

export type Response =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

export type Event =
  | { event: "hello"; protocolVersion: number; pid: number; build?: string | null }
  | { event: "state"; snapshot: Snapshot }
  /** A new entry in a chat's history. */
  | { event: "chat"; chatId: string; entry: ChatEntry }
  /** Streaming output (not stored): an Anthropic stream event, e.g. a text delta. */
  | { event: "chatStream"; chatId: string; stream: unknown }
  /** Claude typed a command into one of a task's terminals (its terminal tool). */
  | { event: "terminalRan"; taskId: string; session: string; command: string }
  /** A side chat (side.ts): its streaming output, each finished message, the end of an answer, or of the chat. */
  | { event: "side"; sideId: string; kind: "stream"; stream: unknown }
  | { event: "side"; sideId: string; kind: "assistant"; content: unknown[] }
  | { event: "side"; sideId: string; kind: "done"; error: string | null }
  | { event: "side"; sideId: string; kind: "ended" };

// ── Repos' git state and pull requests, for the header (ship.ts) ──────────────────────────────

/** What fills a chat's context window (/context), by kind; sizes in tokens. */
export interface ContextUsage {
  model: string;
  totalTokens: number;
  /** The window it's measured against (where Claude Code compacts). */
  maxTokens: number;
  /** In Claude Code's order; empty kinds left out. */
  categories: { id: string | null; name: string; tokens: number; kind: "used" | "free" | "buffer" }[];
  /** MCP servers by how much of the window their tools take, most first. */
  mcpServers: { name: string; tokens: number }[];
}

/** gh: installed and logged in, not installed, or not logged in. */
export type GhState = "ready" | "missing" | "logged-out";

export interface PullRequest {
  number: number;
  url: string;
  state: "open" | "draft" | "merged" | "closed";
  title: string;
  /** The branch it is from. */
  branch: string;
  /** Its checks, open or draft only (the git bar's CI status); missing from older daemons. */
  checks?: TaskPrCheck[];
  /** GitHub's verdict on merging it (the git bar's CI badge); missing from older daemons. */
  mergeState?: MergeState;
}

/** A repo of a task, as Ship sees it. */
export interface ShipRepo {
  repoId: string;
  name: string;
  /** The worktree's folder in the task's folder. */
  folder: string;
  /** null: no branch yet (no changes). */
  branch: string | null;
  /** The GitHub branch it pushes to (e.g. "origin/agent/x"); null: not pushed yet. */
  upstream: string | null;
  base: string;
  /** Files with uncommitted changes (or new). */
  uncommitted: number;
  /** Commits on the branch since it left the base. */
  commits: number;
  /** Commits not pushed yet (on no remote branch at all). */
  unpushed: number;
  /** Lines added and removed in the changes not committed yet (new files count as files only). */
  uncommittedAdditions: number;
  uncommittedDeletions: number;
  /** Changed files the user left out (not in the counts above); missing: none. */
  leftOut?: string[];
  /** Commits on the base branch (on GitHub, as last fetched) that this branch doesn't have yet. */
  behind: number;
  /** Everything the branch changes compared with the base: files, lines added and removed. */
  files: number;
  additions: number;
  deletions: number;
  /** origin's URL; null: nowhere to push. */
  remote: string | null;
  pr: PullRequest | null;
  /** GitHub couldn't be asked about the current branch's pull request (an error, not "none"): don't offer to open one. */
  prUnknown?: boolean;
  /** The pull requests of every branch the task has worked on in this repo (the current one too). */
  prs: PullRequest[];
  error: string | null;
}

/** A dev server: a program listening on a local port, run from inside a task's folder. */
export interface DevServer {
  pid: number;
  ports: number[];
  /** The program, as macOS names it ("node", "dotnet"…). */
  command: string;
  /** The terminal it runs in, if one of the task's; else Claude started it in the background (or something else did). */
  terminal: { session: string; name: string } | null;
  /** When Kuroko first saw it listening. */
  since: string;
}

/** A repo's base commits that its branch doesn't have yet (newest first, capped; `total`: all of them). */
export interface IncomingCommits {
  repoId: string;
  name: string;
  base: string;
  total: number;
  commits: { sha: string; subject: string; author: string; at: string }[];
}

/** Jira (Settings → Jira): connected or not. The token itself is never sent: its last 4 characters only. */
/** A Jira site your Atlassian account can use (signed in with Atlassian). */
export interface JiraSite {
  id: string;
  url: string;
  name: string;
}

export interface JiraStatus {
  connected: boolean;
  /** How Kuroko signs in: your Atlassian account (in the browser) or an API token; null: not set up. */
  auth: "atlassian" | "token" | null;
  site: string | null;
  email: string | null;
  tokenLast4: string | null;
  savedAt: string | null;
  /** Jira refused the saved token last time (expired or revoked): connect again. */
  refused: boolean;
  /** Where a task's ticket moves on its own (Settings → Jira); all off by default. */
  moves: JiraMoves;
  /** Signed in with Atlassian: every Jira site the account can use (to switch between them). */
  sites: JiraSite[];
}

/**
 * Statuses a task's ticket moves to on its own, by name ("In Progress"); null: not moved then.
 * Only forward (start → review → done), never out of a done status.
 */
export interface JiraMoves {
  /** A task made for the ticket, or a task linked to it. */
  start: string | null;
  /** The task's pull request opened (not a draft). */
  review: string | null;
  /** Every pull request of the task merged. */
  done: string | null;
  /** Add the pull request to the ticket's links when it opens. */
  linkPr: boolean;
}

/** A move Jira allows a ticket to make from where it is now. */
export interface JiraTransition {
  id: string;
  /** The move's name ("Start progress"), often the status it goes to. */
  name: string;
  /** The status it goes to. */
  to: string;
  toCategory: "todo" | "doing" | "done";
}

/** A ticket's status now, and the moves it can make from it. */
export interface JiraTransitions {
  status: string;
  statusCategory: "todo" | "doing" | "done";
  transitions: JiraTransition[];
}

/** A Jira ticket, as the Issues page lists it. */
export interface JiraIssue {
  key: string;
  summary: string;
  /** The status's own name ("In Review"). */
  status: string;
  /** Jira's grouping of statuses. */
  statusCategory: "todo" | "doing" | "done";
  priority: string | null;
  type: string | null;
  project: string | null;
  updated: string | null;
  url: string;
  /** Its epic (or, for a subtask, its parent ticket). Missing from older daemons. */
  parent?: JiraParent | null;
}

/** A ticket's parent: its epic, or a subtask's story. */
export interface JiraParent {
  key: string;
  summary: string;
  /** An epic (not a subtask's parent). */
  epic: boolean;
  url: string;
}

/** One ticket's text, for "Start task": its description and acceptance criteria as plain text. */
export interface JiraIssueDetail extends JiraIssue {
  /** Who reported it (their name); null when Jira didn't send it. Missing from older daemons. */
  reporter?: string | null;
  description: string;
  acceptanceCriteria: string | null;
  /** Oldest first (the latest 50). */
  comments: JiraComment[];
}

/** A comment on a ticket, its text as Markdown-ish plain text. */
export interface JiraComment {
  id: string;
  author: string;
  created: string;
  body: string;
}

/** A task's repos at a glance: files not committed, commits not pushed, commits behind its base. */
export interface TaskGitSummary {
  uncommitted: number;
  unpushed: number;
  behind: number;
  base: string;
}

export interface ShipStatus {
  gh: GhState;
  repos: ShipRepo[];
}

// ── Side panel: changes and files (workspace.ts) ────────────────────────────

export interface DiffFile {
  /** Relative to the repo's worktree. */
  path: string;
  /** Before a rename. */
  oldPath: string | null;
  /** "untracked": a new file git doesn't track yet. */
  status: "added" | "modified" | "deleted" | "renamed" | "untracked";
  additions: number;
  deletions: number;
  binary: boolean;
  /** The patch was cut short (very large file). */
  truncated: boolean;
  /** The file's hunks (from its first "@@" line). */
  patch: string;
  /** Changed since the last commit (or new). Missing from older daemons, as is leftOut. */
  uncommitted?: boolean;
  /** Left out by the user: not counted, nor to be committed. */
  leftOut?: boolean;
}

export interface RepoChanges {
  repoId: string;
  name: string;
  /** The branch the task's worktree started from. */
  base: string;
  /** The worktree's folder, relative to the task's folder. */
  folder: string;
  files: DiffFile[];
  error: string | null;
}

export interface FileEntry {
  name: string;
  /** Relative to the task's folder. */
  path: string;
  dir: boolean;
}

export interface FileContent {
  path: string;
  /** null for a binary file. */
  text: string | null;
  binary: boolean;
  truncated: boolean;
  size: number;
}

// ── Storage (storage.ts) ─────────────────────────────────────────────────────

/** One repo copy of a task, in bytes. `dependencies` are shared with the user's checkout (cloned). */
export interface CopyStorage {
  name: string;
  /** Freed when the task was completed: no files. */
  freed: boolean;
  code: number;
  build: number;
  dependencies: number;
}
export interface TaskStorage {
  taskId: string;
  title: string;
  completed: boolean;
  folderPath: string;
  repos: CopyStorage[];
  /** The task folder's own files (notes, CLAUDE.md). */
  other: number;
}
/** Settings → Usage's time range: today (by hour), the last 7, 30 or 90 days (by day), or all of it. */
export type UsageRange = "day" | "week" | "month" | "quarter" | "all";

/** Your price for a model (USD per million tokens), or the priced model it counts as. */
export interface ModelPrice {
  /** The model id as Claude Code recorded it (e.g. a gateway's alias). */
  model: string;
  mapTo?: string;
  price?: { input: number; output: number; cacheRead?: number | null; cacheWrite?: number | null };
}

/** Tokens and estimated cost (list prices; null when no reply in it had a known price). */
export interface UsageTotals {
  cost: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Replies from Claude (API calls). */
  replies: number;
}

/** Claude Code's usage on this Mac, from its transcripts (Settings → Usage). */
export interface UsageStats {
  range: UsageRange;
  /** The range's start and end (ISO). */
  from: string;
  to: string;
  /** "hour", "day", "week" or "month": what each bar is. */
  bucket: "hour" | "day" | "week" | "month";
  buckets: { start: string; byModel: Record<string, UsageTotals> }[];
  totals: UsageTotals & { sessions: number; unpricedReplies: number };
  /** The same length of time just before, for "vs before". */
  previous: { cost: number; tokens: number } | null;
  /** Per model (by name, e.g. "Opus 5.5"), most expensive first. */
  models: (UsageTotals & { model: string })[];
  /** Per folder Claude Code ran in, most expensive first (top 12). */
  /** Grouped by git repo (a Kuroko task by its project); `where` is the folder, "~/…". */
  projects: (UsageTotals & { label: string; path: string; where: string; kuroko: boolean })[];
  /** The earliest reply on record (ISO), or null with none. */
  since: string | null;
  /** The transcripts are still being read the first time: the figures will grow. */
  scanning: boolean;
  /** Where Claude Code sends its requests, when not to Anthropic directly. */
  gateway: { host: string } | null;
  pricesAsOf: string;
  /** Models with no price (all time), to set one or map them; most replies first. */
  unpriced: { model: string; replies: number }[];
  /** Your prices and mappings. */
  overrides: ModelPrice[];
  /** The models with a list price, to map to. */
  pricedModels: { id: string; name: string }[];
}

/** What Kuroko keeps on disk (Settings → Storage), in bytes. */
export interface StorageUsage {
  dataDir: string;
  /** Biggest first. */
  tasks: TaskStorage[];
  /** Chats' history and everything else Kuroko remembers. */
  database: number;
  logs: number;
  /** Project folders and anything else in the data folder. */
  other: number;
  /** Repos Kuroko cloned for you (they're yours, not Kuroko's data). */
  clones: { path: string; bytes: number } | null;
  measuredAt: string;
}
