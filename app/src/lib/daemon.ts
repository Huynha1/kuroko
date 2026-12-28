import { invoke } from "@tauri-apps/api/core";
import { noteSent } from "@/lib/recent";
import type { AgentSettings, ApprovalDecision, AttachmentInput, Chat, ChatCommand, ChatEntry, ChatMode, ChatModel, Effort, FileContent, FileEntry, GatewayInput, GatewayModels, ModelSettingsCheck, McpServer, Project, SkillInfo, Doc, Vault, VaultEntry, VaultsInfo, Repo, ClaudeCodeInfo, RepoChanges, RepoInfo, RepoPullRequests, MyPullRequests, TaskPrAction, TaskPullRequests, ShipStatus, IncomingCommits, ContextUsage, JiraComment, JiraIssue, JiraIssueDetail, JiraMoves, JiraStatus, JiraTransitions, Snapshot, Task, TaskLabel, StorageUsage, UsageRange, UsageStats, ModelPrice } from "@/types";

/** Send one request to the daemon via the Rust bridge (src-tauri/src/daemon.rs). */
function request<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  return invoke<T>("daemon_request", { method, params });
}

export const daemon = {
  /** A question for a side chat (started if new); `chatIds`: the task's open chats, for context. Answers arrive as `side` events. */
  sideAsk: (sideId: string, taskId: string, text: string, chatIds: string[], model: string | null, images: { mediaType: string; data: string }[] = []) =>
    request<null>("side.ask", { sideId, taskId, text, chatIds, model, images }),
  sideStop: (sideId: string) => request<null>("side.stop", { sideId }),
  /** Ends a side chat for good (nothing is saved). */
  sideClose: (sideId: string) => request<null>("side.close", { sideId }),
  /** Each repo's changes since the task started (committed or not, plus new files). */
  /** Changed files that aren't part of the work: left out of the counts and commits, in every task of the repo (`out` false: back in). */
  leaveOut: (taskId: string, repoId: string, paths: string[], out: boolean) => request<null>("tasks.leaveOut", { taskId, repoId, paths, out }),
  taskChanges: (taskId: string) => request<RepoChanges[]>("tasks.changes", { taskId }),
  listFiles: (taskId: string, path: string) => request<FileEntry[]>("files.list", { taskId, path }),
  readFile: (taskId: string, path: string) => request<FileContent>("files.read", { taskId, path }),
  /** A file a chat linked or named (absolute, ~/, or relative to the task's folder or a repo). */
  readLinkedFile: (taskId: string, path: string) => request<FileContent>("files.readLinked", { taskId, path }),
  /** An image a reply shows by its path (relative: in the task's folder), as base64. */
  readImage: (taskId: string | null, path: string) => request<{ mediaType: string; data: string }>("files.image", { taskId, path }),
  /** An image a tool gave Claude (history comes without them): the `index`th in that result. */
  resultImage: (chatId: string, seq: number, toolUseId: string, index: number) =>
    request<{ mediaType: string; data: string }>("chats.resultImage", { chatId, seq, toolUseId, index }),
  /** Each repo's branch, what isn't pushed, and its pull request (for the header). */
  shipStatus: (taskId: string, prs = true) => request<ShipStatus>("ship.status", { taskId, prs }),
  /** The base branch's commits each repo hasn't got yet (what a rebase would bring in), newest first. */
  shipIncoming: (taskId: string) => request<IncomingCommits[]>("ship.incoming", { taskId }),
  // Jira. The token goes in once, to be checked and kept in the Keychain; it never comes back.
  jiraStatus: () => request<JiraStatus>("jira.status"),
  /** What fills the chat's context window, as /context shows it (Claude Code's estimate; sizes only). */
  chatContextUsage: (chatId: string) => request<ContextUsage>("chats.contextUsage", { chatId }),
  jiraConnect: (site: string, email: string, token: string) => request<JiraStatus>("jira.connect", { site, email, token }),
  jiraDisconnect: () => request<null>("jira.disconnect"),
  /** Opens Atlassian's approval page in the browser; resolves once you've approved (or it's cancelled). */
  jiraSignIn: (site?: string) => request<JiraStatus>("jira.signIn", { site }),
  jiraCancelSignIn: () => request<null>("jira.cancelSignIn"),
  jiraSetSite: (id: string) => request<JiraStatus>("jira.setSite", { id }),
  jiraIssues: () => request<JiraIssue[]>("jira.issues"),
  jiraIssue: (key: string) => request<JiraIssueDetail>("jira.issue", { key }),
  /** Posts a comment on the ticket, as you. */
  jiraComment: (key: string, text: string) => request<JiraComment>("jira.comment", { key, text }),
  /** The ticket's status, and the moves its workflow allows from it. */
  jiraTransitions: (key: string) => request<JiraTransitions>("jira.transitions", { key }),
  /** Moves the ticket (a move from jiraTransitions), as you; its status after. */
  jiraTransition: (key: string, id: string) => request<JiraTransitions>("jira.transition", { key, id }),
  /** Every status name the Jira site has (suggestions for the moves in Settings). */
  jiraStatuses: () => request<string[]>("jira.statuses"),
  jiraSetMoves: (moves: JiraMoves) => request<JiraStatus>("jira.setMoves", { moves }),
  /** Links a task to a ticket, or unlinks it (null). */
  setTaskTicket: (taskId: string, ticketKey: string | null) => request<Task>("tasks.setTicket", { taskId, ticketKey }),
  /** Stops a dev server running in the background (not one in a terminal). */
  stopDevServer: (taskId: string, pid: number) => request<null>("dev.stop", { taskId, pid }),
  /** Commit message and PR title/description per repo, drafted by a small model. */
  /** Commit, push and open (or update) the pull requests; steps arrive as `ship` events. */
  /** Opens a file of the task's folder (at a line) or a folder in VS Code. */
  openInEditor: (taskId: string, path: string, line?: number) => request<null>("editor.open", { taskId, path, line }),
  openRepoInEditor: (repoId: string) => request<null>("editor.open", { repoId }),
  state: () => request<Snapshot>("state"),
  addRepo: (repoPath: string) => request<Repo>("repos.add", { repoPath }),
  removeRepo: (repoId: string) => request<void>("repos.remove", { repoId }),
  /** Which Claude Code chats run, its versions, and the newest out. */
  claudeInfo: () => request<ClaudeCodeInfo>("claude.info"),
  /** Runs `claude update` on your own Claude Code. */
  updateClaude: () => request<{ message: string; info: ClaudeCodeInfo }>("claude.update"),
  repoInfo: (repoId: string) => request<RepoInfo>("repos.info", { repoId }),
  /** Your open pull requests in the repo, and ones merged this week (read with gh). */
  repoPullRequests: (repoId: string) => request<RepoPullRequests>("repos.pullRequests", { repoId }),
  myPullRequests: () => request<MyPullRequests>("github.myPullRequests"),
  /** Any pull request by repo ("owner/name") and number, shaped as a task's (one in prs). */
  pullRequest: (repo: string, number: number) => request<TaskPullRequests>("github.pullRequest", { repo, number }),
  pullRequestAction: (repo: string, number: number, action: TaskPrAction) => request<void>("github.pullRequestAction", { repo, number, action }),
  /** Pull requests linked to tasks by hand: URL → task id. */
  prLinks: () => request<Record<string, string>>("github.prLinks"),
  /** Links a pull request to a task (null: unlinks it). */
  linkPr: (url: string, taskId: string | null) => request<void>("github.linkPr", { url, taskId }),
  taskPullRequests: (taskId: string) => request<TaskPullRequests>("tasks.pullRequests", { taskId }),
  taskPullRequestAction: (taskId: string, repoId: string, number: number, action: TaskPrAction) => request<void>("tasks.pullRequestAction", { taskId, repoId, number, action }),
  createProject: (title: string, description: string, defaultRepoIds: string[]) =>
    request<Project>("projects.create", { title, description, defaultRepoIds }),
  updateProject: (projectId: string, changes: { title?: string; defaultRepoIds?: string[]; branchTemplate?: string }) =>
    request<Project>("projects.update", { projectId, ...changes }),
  /** With tasks: keep them (moved out of the project) or delete them with it. */
  removeProject: (projectId: string, opts: { tasks?: "keep" | "delete"; force?: boolean } = {}) =>
    request<void>("projects.remove", { projectId, ...opts }),
  /** Where cloned repos go (the setting, with ~ expanded) and whether that folder exists yet. */
  cloneDirInfo: () => request<{ path: string; exists: boolean }>("settings.cloneDir"),
  /** Stops one subagent a chat started (its task id from the SDK); the chat carries on. */
  stopTask: (chatId: string, taskId: string) => request<void>("chats.stopTask", { chatId, taskId }),
  /** The end of a background command's output while it runs (null: not known). */
  taskOutput: (chatId: string, taskId: string) => request<{ text: string; size: number } | null>("chats.taskOutput", { chatId, taskId }),
  /** What Kuroko keeps on disk (Settings → Storage); measured now, so takes a moment. */
  storageUsage: () => request<StorageUsage>("storage.usage"),
  usageStats: (range: UsageRange) => request<UsageStats>("usage.stats", { range }),
  /** Your price for a model, or the model it counts as; neither clears it. */
  setModelPrice: (model: string, change: { mapTo?: string; price?: ModelPrice["price"] }) => request<null>("usage.setPrice", { model, ...change }),
  getTaskNotes: (taskId: string) => request<string>("tasks.notes.get", { taskId }),
  setTaskNotes: (taskId: string, content: string) => request<void>("tasks.notes.set", { taskId, content }),
  getProjectNotes: (projectId: string) => request<string>("projects.getNotes", { projectId }),
  setProjectNotes: (projectId: string, content: string) => request<void>("projects.setNotes", { projectId, content }),
  createTask: (title: string, repoIds: string[], projectId: string | null, ticketKey?: string | null) =>
    request<Task>("tasks.create", { title, repoIds, projectId, ticketKey: ticketKey ?? null }),
  createChat: () => request<Task>("tasks.createChat"),
  renameTask: (taskId: string, title: string) => request<Task>("tasks.rename", { taskId, title }),
  setTaskLabel: (taskId: string, label: TaskLabel | null) => request<void>("tasks.setLabel", { taskId, label }),
  /** Create the task's branch in any repo that now has changes (done every 10 s anyway). */
  syncBranches: (taskId: string) => request<boolean>("tasks.syncBranches", { taskId }),
  /** Completed tasks move to the sidebar's Completed section and delete themselves after a week. */
  setTaskCompleted: (taskId: string, completed: boolean) => request<void>("tasks.setCompleted", { taskId, completed }),
  setTaskUrgent: (taskId: string, urgent: boolean) => request<void>("tasks.setUrgent", { taskId, urgent }),
  setAppearance: (kind: "task" | "project", id: string, icon: string | null, color: string | null) =>
    request<void>("appearance.set", { kind, id, icon, color }),
  setTaskProject: (taskId: string, projectId: string | null) => request<Task>("tasks.setProject", { taskId, projectId }),
  /** What deleting a task would lose: its branches' commits that aren't pushed. */
  removeCheck: (taskId: string) => request<{ repo: string; branch: string; unpushed: number }[]>("tasks.removeCheck", { taskId }),
  removeTask: (taskId: string, opts: { force?: boolean; deleteBranches?: boolean } = {}) =>
    request<void>("tasks.remove", { taskId, ...opts }),
  createTerminal: (taskId: string) => request<string>("terminals.create", { taskId }),
  attachTerminal: (taskId: string, session: string) => request<string[]>("terminals.attach", { taskId, session }),
  /** Opens that terminal in the Mac's Terminal app too (same live session). */
  openTerminalApp: (taskId: string, session: string) => request<void>("terminals.openExternal", { taskId, session }),
  closeTerminal: (taskId: string, session: string) => request<void>("terminals.close", { taskId, session }),
  /** ⌘F in a terminal: tmux's search through its scrollback. */
  terminalFind: (taskId: string, session: string, action: "find" | "next" | "prev" | "end", query = "") =>
    request<void>("terminals.find", { taskId, session, action, query }),
  /** The chat behind a tab ("main" for the task's first chat), created on first use. */
  openChat: (taskId: string, tabKey: string) => request<Chat>("chats.open", { taskId, tabKey }),
  /** A line for daemon.log (timings, to find what's slow). */
  appLog: (line: string) => request<null>("app.log", { line }),
  /** With maxBytes: only about that much (ask again from the last one until there's none). */
  chatHistory: (chatId: string, afterSeq = 0, maxBytes?: number) => request<ChatEntry[]>("chats.history", { chatId, afterSeq, maxBytes }),
  sendMessage: (chatId: string, text: string, attachments: AttachmentInput[] = []) => {
    // The sidebar lists the tasks you've been working with first (lib/recent.ts).
    noteSent(chatId);
    return request<void>("chats.send", { chatId, text, attachments });
  },
  /** An attached file's bytes (base64), by its path inside the task folder. */
  chatAttachment: (chatId: string, relPath: string) =>
    request<{ mediaType: string; data: string }>("chats.attachment", { chatId, relPath }),
  interruptChat: (chatId: string) => request<void>("chats.interrupt", { chatId }),
  /** `answers`: for Claude's questions, question text → the chosen option(s) or the user's own answer. */
  respondToApproval: (chatId: string, requestId: string, decision: ApprovalDecision, message?: string, answers?: Record<string, string>) =>
    request<void>("chats.respond", { chatId, requestId, decision, message, answers }),
  /** An empty title goes back to the automatic one. */
  renameChat: (chatId: string, title: string) => request<void>("chats.rename", { chatId, title }),
  /** Claude Code's slash commands for this chat (starts its process if needed; no tokens). */
  chatCommands: (chatId: string) => request<ChatCommand[]>("chats.commands", { chatId }),
  /** Models this chat can use (starts its process if needed; no tokens). */
  /** The status line's custom command, in the task's folder; `input` goes to its stdin as JSON. */
  /** Runs the status line's command (no task: from Settings, in the home folder). */
  /** Settings → Status line → "Describe it": a command Claude writes from what you ask. */
  suggestScript: (ask: string, current: unknown) =>
    request<{ name: string; label: string; labelColor: string; color: string; command: string; everySec: number; onClick: string; note: string }>("script.suggest", { request: ask, current }),
  runScript: (taskId: string | null, command: string, input: unknown) => request<{ text: string; ok: boolean }>("script.run", { taskId, command, input }),
  /** Runs a command in one of the task's terminals; returns that terminal's session. */
  runInTerminal: (taskId: string, command: string) => request<string>("terminals.run", { taskId, command }),
  /** Settings → MCP servers: Claude Code's servers outside any chat. */
  mcpList: () => request<{ servers: McpServer[]; settling: boolean }>("mcp.list"),
  /** "All tasks" (Settings → MCP): a server off or on in every task, new ones too. */
  mcpSetEverywhere: (name: string, enabled: boolean) => request<void>("mcp.setEverywhere", { name, enabled }),
  mcpSettingsReconnect: (name: string) => request<void>("mcp.reconnect", { name }),
  /** Adds a server for every project (`claude mcp add --scope user`). */
  mcpAdd: (server: { name: string; transport: "http" | "sse" | "stdio"; target: string; headers: string[]; env: string[] }) =>
    request<void>("mcp.add", server),
  mcpRemove: (name: string, scope: string | null) => request<void>("mcp.remove", { name, scope }),
  /** A Markdown note (obsidian:// link, file:// URL or path); with `since`, null if unchanged. */
  docRead: (path: string, since?: number) => request<Doc | null>("docs.read", { path, since }),
  /** Settings → Obsidian: the linked vault and the ones Obsidian knows. */
  vaults: () => request<VaultsInfo>("docs.vaults"),
  linkVault: (path: string) => request<VaultsInfo>("docs.link", { path }),
  unlinkVault: () => request<VaultsInfo>("docs.unlink"),
  /** One folder of the linked vault (its root without `dir`). */
  vaultList: (dir?: string) => request<{ vault: Vault; dir: string; entries: VaultEntry[] }>("docs.list", dir ? { dir } : {}),
  vaultSearch: (query: string) => request<{ name: string; path: string; folder: string }[]>("docs.search", { query }),
  /** Every skill outside a project, with where it comes from (Settings → Skills). */
  skillsList: () => request<SkillInfo[]>("skills.list"),
  /** The files in a skill (its folder's, SKILL.md first). */
  skillFiles: (path: string) => request<{ rel: string; size: number }[]>("skills.files", { path }),
  /** One of a skill's files as text; null when it's binary or too big to show. */
  skillReadFile: (path: string, rel: string) => request<string | null>("skills.readFile", { path, rel }),
  /** Moves one of your own skills, or a repo's (repoId), to the Trash. */
  skillRemove: (name: string, repoId?: string | null) => request<void>("skills.remove", { name, repoId: repoId ?? null }),
  /** Uninstalls a plugin, with all its skills (`claude plugin uninstall`). */
  pluginUninstall: (pluginId: string) => request<void>("skills.uninstallPlugin", { pluginId }),
  /** The chat's MCP servers and their state (/mcp). */
  chatMcp: (chatId: string) => request<McpServer[]>("chats.mcp", { chatId }),
  /** The same, but only if the chat's Claude process is already running (else null): for the status line. */
  chatMcpIfRunning: (chatId: string) => request<McpServer[] | null>("chats.mcp", { chatId, ifRunning: true }),
  /** Opens Claude Code's /mcp in Terminal, to log in to a server. */
  mcpLoginInTerminal: () => request<void>("mcp.loginInTerminal"),
  /**
   * Logs in to a server without a terminal: "start" (or "again", forgetting the old login)
   * gives the sign-in page to open; "callback" hands over the address the browser ended on.
   * With a chat, through that chat's Claude Code; without, Settings'.
   */
  mcpSignIn: (name: string, step: "start" | "again" | "callback", opts: { chatId?: string; callbackUrl?: string } = {}) =>
    request<{ url: string | null }>("mcp.signIn", { name, step, ...opts }),
  mcpReconnect: (chatId: string, name: string) => request<void>("chats.mcpReconnect", { chatId, name }),
  mcpToggle: (chatId: string, name: string, enabled: boolean) => request<void>("chats.mcpToggle", { chatId, name, enabled }),
  /** The models Claude Code offers, for the default in Settings. */
  claudeModels: () => request<ChatModel[]>("claude.models"),
  gatewayModels: () => request<GatewayModels>("claude.gatewayModels"),
  /** Claude Code's model settings, each asked of the gateway in use (answers kept 6 hours unless forced). */
  /** Whether the gateway in use offers a model (a one-token request; null: couldn't tell). */
  checkModel: (model: string) => request<{ ok: boolean | null; detail?: string }>("claude.checkModel", { model }),
  checkModelSettings: (force = false) => request<ModelSettingsCheck>("claude.checkModelSettings", { force }),
  /** Checks a Portkey key against its gateway, then saves it to the Keychain (the active gateway's: Claude Code's settings too). */
  saveGatewayKey: (id: string, key: string) => request<null>("gateways.saveKey", { id, key }),
  /** Points Claude Code at a gateway, with its saved key. */
  useGateway: (id: string) => request<null>("gateways.use", { id }),
  /** Saves the key Claude Code uses now to the active gateway's Keychain entry. */
  importGatewayKey: () => request<null>("gateways.importActive"),
  /** Claude Code's key was changed outside Kuroko: writes the active gateway's saved key back. */
  restoreGatewayKey: () => request<null>("gateways.restoreKey"),
  removeGatewayKey: (id: string) => request<null>("gateways.removeKey", { id }),
  /** Adds a gateway to ~/.agent-orchestrator/gateways.json (or replaces the one with its id). */
  addGateway: (gateway: GatewayInput) => request<null>("gateways.add", { gateway }),
  /** Removes a gateway from gateways.json (its key stays in the Keychain). */
  removeGateway: (id: string) => request<null>("gateways.remove", { id }),
  /** Google's search suggestions for what's typed in a browser tab's address bar. */
  searchSuggestions: (q: string) => request<string[]>("browser.suggest", { q }),
  /** A site's own icon, as a data: URL (null if it has none). */
  siteIcon: (url: string, hrefs?: string[]) => request<string | null>("browser.icon", { url, hrefs }),
  chatModels: (chatId: string) => request<ChatModel[]>("chats.models", { chatId }),
  /** null: Claude Code's default. */
  setChatModel: (chatId: string, model: string | null) => request<void>("chats.setModel", { chatId, model }),
  setChatMode: (chatId: string, mode: ChatMode) => request<void>("chats.setMode", { chatId, mode }),
  setChatEffort: (chatId: string, effort: Effort | null) => request<void>("chats.setEffort", { chatId, effort }),
  /** App-wide agent settings; running chats restart with them once idle. */
  setAgentSettings: (change: Partial<AgentSettings>) => request<AgentSettings>("settings.set", change),
  /** Continues the chat in the Claude Code CLI (claude --resume) in a new terminal; returns its tmux session. */
  openChatInTerminal: (chatId: string) => request<string>("chats.openInTerminal", { chatId }),
  /** Takes the chat back from the terminal, ending Claude Code there. `closeTerminal`: a terminal opened just for it, to close. */
  returnChatFromTerminal: (chatId: string) => request<{ closeTerminal: string | null }>("chats.returnFromTerminal", { chatId }),
  regenerateChatTitle: (chatId: string) => request<string | null>("chats.regenerateTitle", { chatId }),
  /** "Continue in new chat": a handoff note written from this chat (and the task's changes). */
  chatHandoff: (chatId: string) => request<string>("chats.handoff", { chatId }),
  regenerateTaskTitle: (taskId: string) => request<Task>("tasks.regenerateTitle", { taskId }),
  /** Its tab closed: stop the agent, keep the history. */
  closeChat: (chatId: string) => request<void>("chats.close", { chatId }),
  removeChat: (chatId: string) => request<void>("chats.remove", { chatId }),
};

export function errorText(err: unknown): string {
  const text = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
  // An older background process than this app: it's replaced when the app restarts.
  if (/^unknown method: /.test(text)) return "The background process is older than the app: quit and reopen Kuroko to update it.";
  return text;
}

/** Mirrors the daemon's naming: "PROJ-123 Fix checkout" → "PROJ-123-fix-checkout". */
export function previewTaskName(title: string): string {
  const slug = (s: string) =>
    s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  const m = title.match(/^\s*([A-Za-z][A-Za-z0-9]+-\d+)\b[\s:–-]*(.*)$/);
  if (m) {
    const key = m[1].toUpperCase();
    const rest = slug(m[2]);
    return (rest ? `${key}-${rest}` : key).slice(0, 60);
  }
  return slug(title);
}

/** Completed tasks delete themselves this long after being completed (mirrors the daemon). */
export const COMPLETED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** "Deletes in 6 days" / "Deletes today" for a completed task. */
export function deletesIn(completedAt: string): string {
  const left = Date.parse(completedAt) + COMPLETED_TTL_MS - Date.now();
  const days = Math.ceil(left / 86_400_000);
  if (left <= 0) return "Deletes soon";
  if (days <= 1) return "Deletes within a day";
  return `Deletes in ${days} days`;
}
