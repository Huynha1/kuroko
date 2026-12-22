// Mirrors daemon/src/protocol.ts.

export type TaskStatus = "running" | "needs_approval" | "queued" | "idle" | "done" | "error";

export interface Repo {
  id: string;
  name: string;
  repoPath: string;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  title: string;
  folderPath: string;
  defaultRepoIds: string[];
  icon: string | null;
  color: string | null;
  /** How its tasks' branches are named ("EEAC-{n}-{slug}", or a prefix); null: the repos' own rules, else agent/<task>. */
  branchTemplate: string | null;
  createdAt: string;
}

export interface TaskRepo {
  repoId: string;
  worktreePath: string;
  baseBranch: string;
  /** On the task's branch yet? Worktrees start without one until they have changes. */
  branched: boolean;
  /** Freed when the task was completed (files gone, branch kept); reopening brings it back. */
  freed: boolean;
}

/** The user's workflow label for a task (separate from the agent's status). */
export type TaskLabel = "in-progress" | "in-review" | "blocked" | "done";

export interface Task {
  id: string;
  name: string;
  title: string;
  ticketKey: string | null;
  projectId: string | null;
  status: TaskStatus;
  branch: string;
  /** Every branch the task has worked on: `branch` first, then later ones (a second pull request). */
  branches: string[];
  folderPath: string;
  tmuxSession: string;
  port: number;
  sessionId: string | null;
  repos: TaskRepo[];
  label: TaskLabel | null;
  urgent: boolean;
  /** When marked completed (deleted a week later); null = open. */
  completedAt: string | null;
  /** Disk work after completing or reopening: freeing its copies, or bringing them back. */
  copyWork?: "freeing" | "restoring" | null;
  /** Why the last of that failed, if it did. */
  copyError?: string | null;
  /** What's left to do in git, for the sidebar (read in the background). */
  git?: TaskGitSummary | null;
  /** Programs listening on a local port from inside the task's folder. */
  devServers?: DevServer[];
  icon: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What one chat's agent is doing (mirrors daemon/src/protocol.ts). */
/** "queued": waiting for a free slot (the cap on running agents in Settings → Claude). */
export type ChatStatus = "idle" | "running" | "needs_approval" | "queued" | "error";

/** One chat tab: its own Claude session in the task folder. `tabKey` is "main" for a task's first chat. */
export interface Chat {
  id: string;
  taskId: string;
  tabKey: string;
  title: string | null;
  titleByUser: boolean;
  sessionId: string | null;
  /** null: Claude Code's default model. */
  model: string | null;
  permissionMode: ChatMode;
  /** null: the model's default effort. */
  effort: Effort | null;
  status: ChatStatus;
  error: string | null;
  /** For the status line; null before the first turn ends. */
  usage: ChatUsage | null;
  createdAt: string;
  updatedAt: string;
  /** Set while handed over to the Claude Code CLI in a terminal: that terminal's tmux session. */
  terminal: string | null;
  /** The terminal was opened just for this chat: its tab closes when the chat comes back. */
  terminalOwned?: boolean;
  /** Background subagents (or other background work) still running after its turn. */
  backgroundTasks?: number;
  /** Those tasks, as Claude Code lists them (snapshot only). */
  background?: BackgroundTask[];
  /** When it was last sent a message (since the daemon started): the current turn's start. */
  lastMessageAt?: string;
}

/** A chat's tokens, cost and time (mirrors daemon/src/protocol.ts, which documents each field). */
export interface ChatUsage {
  model: string | null;
  contextTokens: number | null;
  contextWindow: number | null;
  costUsd: number;
  turnCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  turnInputTokens: number;
  turnOutputTokens: number;
  turns: number;
  workMs: number;
  apiMs: number;
  lastTurnMs: number;
  at: string;
}

export type ChatEntryKind = "user" | "sdk" | "approval" | "approval_result" | "error" | "notice";

export interface ChatEntry {
  seq: number;
  at: string;
  kind: ChatEntryKind;
  data: unknown;
}

export interface ApprovalRequest {
  requestId: string;
  chatId: string;
  toolName: string;
  toolUseId: string;
  input: Record<string, unknown>;
  title: string | null;
  description: string | null;
  canAlwaysAllow: boolean;
  blockedPath: string | null;
}

export type ApprovalDecision = "allow" | "always" | "deny";

export interface Snapshot {
  projects: Project[];
  repos: Repo[];
  tasks: Task[];
  chats: Chat[];
  approvals: ApprovalRequest[];
  /** Chat and task ids whose title is being generated right now. */
  naming: string[];
  /** The Claude plan's 5-hour and weekly limits; null when unknown. */
  planLimits: PlanLimits | null;
  /** Portkey's budget for the gateway Claude Code uses (through Portkey); null when unknown. */
  portkey?: PortkeyBudget | null;
  /** The Portkey gateways in ~/.agent-orchestrator/gateways.json (none built in). */
  portkeyGateways?: PortkeyGateway[];
  /** Claude Code's gateway address when it isn't one of those yet: Settings offers to add it. */
  gatewayToAdd?: string | null;
  /** Who agents run as; null until Claude Code has been asked. */
  account: ClaudeAccount | null;
  /** App-wide agent settings (Settings → Claude). */
  settings: AgentSettings;
}

/** One usage window of the Claude plan (mirrors daemon/src/protocol.ts). */
export interface LimitWindow {
  /** 0–100 */
  percent: number;
  resetsAt: string | null;
}

/** Portkey's spend limit (daemon/src/portkey.ts): weekly or monthly. */
export interface PortkeyBudget {
  /** "expired": Portkey refused the key (expired or revoked); the figures are then null. */
  status: "ok" | "expired";
  period: "weekly" | "monthly" | null;
  /** Dollars. */
  limit: number | null;
  used: number | null;
  resetsAt: string | null;
  periodStart: string | null;
  points: { at: string; cost: number }[];
  at: string;
}

/** A gateway as Add gateway sends it (daemon/src/gatewayProfiles.ts checks it). */
export interface GatewayInput {
  id: string;
  name: string;
  note: string;
  keysUrl: string;
  baseUrl: string;
  controlPlane: string;
  keychainService: string;
}

/** A Portkey gateway of the person's own (gateways.json; daemon/src/portkeyGateways.ts). Its key never comes to the app. */
export interface PortkeyGateway {
  id: string;
  name: string;
  note: string;
  keysUrl: string;
  baseUrl: string;
  /** Claude Code is set to use it. */
  active: boolean;
  /** Its saved key: the last 4 characters, and when it was saved. */
  key: { last4: string; savedAt: string | null } | null;
  /** Claude Code uses a key for it that isn't saved yet: it can be saved from there. */
  canImport: boolean;
  /** Active, with a key saved here, and Claude Code's settings now hold a different one (something outside Kuroko changed it). */
  keyChanged: boolean;
  budget: PortkeyBudget | null;
}

export interface PlanLimits {
  plan: string | null;
  fiveHour: LimitWindow | null;
  weekly: LimitWindow | null;
  at: string;
}

/** A file to attach: its bytes (pasted, base64) or a path on disk (dropped or picked). */
export interface AttachmentInput {
  /** Its tag in the message, e.g. "Image 1". */
  label?: string;
  name?: string;
  mediaType?: string;
  data?: string;
  path?: string;
}

/** A file attached to a message, saved in the task's `.attachments/` folder. */
export interface Attachment {
  name: string;
  mediaType: string;
  path: string;
  /** Inside the task folder. */
  relPath: string;
  size: number;
  /** Its tag in the message text, e.g. "Image 1" (older messages have none). */
  label?: string;
}

/** How tool use is approved: Claude decides (auto), ask (default), accept edits, or plan first. */
export type ChatMode = "auto" | "default" | "acceptEdits" | "plan";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** A model the chat can use, as Claude Code lists them (the first is its default). */
/** One of Claude Code's model settings, checked against the gateway in use. */
export interface ModelSettingCheck {
  setting: string;
  value: string;
  model: string;
  /** Set by the organisation (managed settings or MDM profile): the user can't change it. */
  managed: boolean;
  /** The gateway offers it (true), refuses it (false), or couldn't be asked (null). */
  ok: boolean | null;
  detail?: string;
}

export interface ModelSettingsCheck {
  gateway: string | null;
  checks: ModelSettingCheck[];
}

/** The models the gateway Claude Code goes through offers (mirrors daemon/src/protocol.ts). */
export interface GatewayModels {
  /** The gateway's host, or null when Claude Code talks to Anthropic directly. */
  gateway: string | null;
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
  efforts: Effort[];
  supportsAutoMode: boolean;
}

/** A slash command Claude Code understands in this chat (skill, custom or built-in). */
export interface ChatCommand {
  name: string;
  description: string;
  argumentHint: string;
  aliases?: string[];
  /** Claude Code's own command; others are skills. */
  builtin?: boolean;
}

/** A Markdown note for the side panel (daemon/src/docs.ts). */
export interface Vault {
  name: string;
  path: string;
}

/** The linked vault, a linked one whose folder is gone (`missing`), and the ones Obsidian knows. */
export interface VaultsInfo {
  linked: Vault | null;
  missing: string | null;
  detected: Vault[];
}

export interface VaultEntry {
  name: string;
  path: string;
  kind: "folder" | "note";
}

export interface Doc {
  path: string;
  title: string;
  vault: string | null;
  /** The vault's folder, for the note's folders above it (null outside a vault). */
  vaultPath: string | null;
  content: string;
  mtimeMs: number;
  links: Record<string, string | null>;
}

/** A skill as Settings → Skills shows it, with where it comes from (see the daemon's protocol.ts). */
export interface SkillInfo {
  name: string;
  description: string;
  argumentHint: string;
  source: "yours" | "claude.ai" | "plugin" | "repo" | "other";
  plugin: string | null;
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

export type DaemonEvent =
  | { event: "hello"; protocolVersion: number; pid: number; build?: string | null }
  | { event: "state"; snapshot: Snapshot }
  | { event: "chat"; chatId: string; entry: ChatEntry }
  | { event: "chatStream"; chatId: string; stream: unknown }
  | { event: "terminalRan"; taskId: string; session: string; command: string }
  | { event: "side"; sideId: string; kind: "stream"; stream: unknown }
  | { event: "side"; sideId: string; kind: "assistant"; content: unknown[] }
  | { event: "side"; sideId: string; kind: "done"; error: string | null }
  | { event: "side"; sideId: string; kind: "ended" }
  | { event: "disconnected" };

// ── Repos' git state and pull requests (mirrors daemon/src/protocol.ts) ──

export type GhState = "ready" | "missing" | "logged-out";
/** A dev server: a program listening on a local port, run from inside a task's folder. */
export interface DevServer {
  pid: number;
  ports: number[];
  command: string;
  /** The terminal it runs in, if one of the task's; else it runs in the background. */
  terminal: { session: string; name: string } | null;
  since: string;
}

/** A repo's base commits that its branch doesn't have yet (mirrors daemon/src/protocol.ts). */
/** Jira (Settings → Jira): connected or not. The token itself never reaches the app: its last 4 characters only. */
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

/** Statuses a task's ticket moves to on its own, by name; null: not moved then. Only forward. */
export interface JiraMoves {
  /** A task made for the ticket, or linked to it. */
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

/** One ticket's text, for "Start task". */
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

export interface IncomingCommits {
  repoId: string;
  name: string;
  base: string;
  total: number;
  commits: { sha: string; subject: string; author: string; at: string }[];
}

/** A task's repos at a glance: files not committed, commits not pushed, commits behind its base. */
export interface TaskGitSummary {
  uncommitted: number;
  unpushed: number;
  behind: number;
  base: string;
}

export interface PullRequest {
  number: number;
  url: string;
  state: "open" | "draft" | "merged" | "closed";
  title: string;
  branch: string;
  /** Its checks, open or draft only (the git bar's CI status); missing from older daemons. */
  checks?: TaskPrCheck[];
  /** GitHub's verdict on merging it (the git bar's CI badge); missing from older daemons. */
  mergeState?: MergeState;
}
export interface ShipRepo {
  repoId: string;
  name: string;
  folder: string;
  branch: string | null;
  /** The GitHub branch it pushes to (e.g. "origin/agent/x"); null: not pushed yet. */
  upstream: string | null;
  base: string;
  uncommitted: number;
  commits: number;
  unpushed: number;
  uncommittedAdditions: number;
  uncommittedDeletions: number;
  /** Changed files the user left out (not in the counts above); missing: none. */
  leftOut?: string[];
  /** Commits on the base branch (as last fetched) this branch doesn't have yet. */
  behind: number;
  files: number;
  additions: number;
  deletions: number;
  remote: string | null;
  pr: PullRequest | null;
  /** GitHub couldn't be asked about the current branch's pull request (an error, not "none"): don't offer to open one. */
  prUnknown?: boolean;
  /** Every task branch's pull request in this repo (the current one too). */
  prs: PullRequest[];
  error: string | null;
}
export interface ShipStatus {
  gh: GhState;
  repos: ShipRepo[];
}

// ── Side panel (mirrors daemon/src/protocol.ts) ──

export interface DiffFile {
  /** Relative to the repo's worktree. */
  path: string;
  oldPath: string | null;
  status: "added" | "modified" | "deleted" | "renamed" | "untracked";
  additions: number;
  deletions: number;
  binary: boolean;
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
  text: string | null;
  binary: boolean;
  truncated: boolean;
  size: number;
}

export type Selection =
  | { kind: "task"; id: string }
  | { kind: "repo"; id: string }
  | { kind: "project"; id: string }
  | null;

/** Which tasks the sidebar shows: all, those without a project, or one project's. */
/** Projects shown in the sidebar: null = all, else ticked project ids (and "none" for no project). */
export type ProjectFilter = string[] | null;

/** App-wide settings for how agents run (mirrors daemon/src/protocol.ts). */
export interface AgentSettings {
  /** Compact a conversation at this many tokens (≥ 100k); null = Claude Code's default, near the model's full window. */
  compactAt: number | null;
  /** New chats start with these (null: Claude Code's own default). */
  defaultModel: string | null;
  defaultEffort: Effort | null;
  defaultMode: ChatMode;
  /** At most this many agents work at once; more wait their turn. null = no cap. */
  maxRunning: number | null;
  /** The side panel's chats use this model (null: Claude Code's default). */
  sideModel: string | null;
  cloneDir: string | null;
  /** The Obsidian vault linked in Settings → Obsidian (null: none). */
  obsidianVault: string | null;
  /** Turning an MCP server off or on applies to that task only ("task") or every task, new ones too ("all"). */
  mcpScope: "task" | "all";
  /** The servers off in every task, when `mcpScope` is "all". */
  mcpOff: string[];
}

/** An MCP server as a chat's Claude Code sees it (/mcp; mirrors daemon/src/protocol.ts). */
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

/** The Claude login agents run with (mirrors daemon/src/protocol.ts). */
export interface ClaudeAccount {
  method: string;
  email: string | null;
  organization: string | null;
  plan: string | null;
  at: string;
}

// ── Storage (mirrors daemon/src/protocol.ts) ──
export interface CopyStorage {
  name: string;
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
  other: number;
}
export interface StorageUsage {
  dataDir: string;
  tasks: TaskStorage[];
  database: number;
  logs: number;
  other: number;
  clones: { path: string; bytes: number } | null;
  measuredAt: string;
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

/** Background work a chat's agent started that's still running: a subagent ("local_agent"), a shell command ("local_bash"), a Monitor… */
export interface BackgroundTask {
  taskId: string;
  type: string;
  description: string;
  /** A shell command's output file (daemon.taskOutput reads it). */
  outputFile?: string;
  /** When it started (ms since 1970), for how long it's been running. */
  startedAt?: number;
}
