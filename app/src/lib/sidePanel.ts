// The side panel beside a task's workspace (⌘;): which of it is open per task,
// and the side chats' conversations. Changes, Files, Notes, Agents, terminal and
// browser tabs are remembered across restarts; side chats aren't saved anywhere,
// so they last until closed or the app restarts (the daemon ends an unused one
// after 30 minutes).

import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { daemon, errorText } from "@/lib/daemon";
import { closeBrowserTab } from "@/lib/browserPark";
import { SPOTIFY_PAGE, clearNowPlaying, spotifyEnabled } from "@/lib/spotify";
import { windowTask } from "@/lib/windowKind";
import { applyStream, type LiveBlock, type StreamEvent } from "@/hooks/useChat";
import type { DaemonEvent } from "@/types";

export type SideKind = "chat" | "changes" | "files" | "notes" | "agents" | "terminal" | "browser" | "past" | "previous" | "doc" | "vault" | "file" | "ticket" | "pr" | "spotify";
export interface SideTab {
  id: string;
  kind: SideKind;
  /** A terminal's tmux session. */
  session?: string;
  /** A browser's page (saved as it moves) and title. */
  url?: string;
  title?: string;
  /** An earlier chat of the task, shown read-only ("past"). */
  chatId?: string;
  /** A Markdown note ("doc"): the link it was opened from (obsidian://, file:// or a path). */
  doc?: string;
  /** A file a chat linked ("file"): its link (file://… or file:<relative path>, #L<line>). */
  file?: string;
}
export interface PanelState {
  open: boolean;
  tabs: SideTab[];
  active: string | null;
  /** Full screen: the panel covers the task's workspace (chat and terminals). Not remembered. */
  full?: boolean;
  /**
   * Split in two: the tab bar's tab in the main pane, and one more tab (`tab`) in the second,
   * below it ("down") or beside it ("right"), the main pane taking `size`% of the room.
   * `tab: null`: the second pane is picking what to show.
   */
  split?: { tab: string | null; dir: SplitDir; size: number };
}
export type SplitDir = "down" | "right";

/** Kinds that can be open more than once (⌘T in one opens another); the rest are one each. */
export const MULTI_KINDS: SideKind[] = ["chat", "terminal", "browser", "vault"];

const KEY = (taskId: string) => `kuroko.side:${taskId}`;
const WIDTH_KEY = "kuroko.side.width";

// ── Panel state per task ────────────────────────────────────────────────────

const panels = new Map<string, PanelState>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function load(taskId: string): PanelState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY(taskId)) ?? "null") as PanelState | null;
    if (s && Array.isArray(s.tabs)) {
      // Side chats don't outlive the app: only Changes, Files and Notes come back.
      const tabs = s.tabs.filter((t) => t.kind !== "chat" && !(windowTask && t.kind === "spotify"));
      return normal({ open: !!s.open, full: false, tabs, active: tabs.some((t) => t.id === s.active) ? s.active : (tabs[0]?.id ?? null), split: s.split });
    }
  } catch {
    // storage unavailable or damaged: start closed
  }
  return { open: false, tabs: [], active: null };
}

export function panelOf(taskId: string): PanelState {
  let p = panels.get(taskId);
  if (!p) {
    p = load(taskId);
    panels.set(taskId, p);
  }
  return p;
}

/**
 * A split that still makes sense: its tab is open and isn't the main pane's (else it closes),
 * and its size is in range. A split that was picking with nothing left to pick from closes too.
 */
function normal(p: PanelState): PanelState {
  const sp = p.split;
  if (!sp) return p;
  const ok = sp.tab === null ? p.tabs.length > 0 : sp.tab !== p.active && p.tabs.some((t) => t.id === sp.tab);
  if (!ok) return { ...p, split: undefined };
  const size = Math.min(80, Math.max(20, Number(sp.size) || 50));
  const dir: SplitDir = sp.dir === "right" ? "right" : "down";
  return size === sp.size && dir === sp.dir ? p : { ...p, split: { ...sp, size, dir } };
}

function setPanel(taskId: string, raw: PanelState) {
  const next = normal(raw);
  panels.set(taskId, next);
  try {
    localStorage.setItem(KEY(taskId), JSON.stringify({ ...next, full: undefined, tabs: next.tabs.filter((t) => t.kind !== "chat") }));
  } catch {
    // not remembered
  }
  notify();
}

export function usePanel(taskId: string): PanelState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => panelOf(taskId),
  );
}

/** Only whether a task's panel is open (no task: closed), so nothing else about it redraws the caller. */
export function usePanelOpen(taskId: string | null): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => !!taskId && panelOf(taskId).open,
  );
}

/** This tab in the main pane. The split pane's own: the two swap (the split stays). */
function showing(p: PanelState, id: string): PanelState {
  return p.split && p.split.tab === id && p.active ? { ...p, active: id, split: { ...p.split, tab: p.active } } : { ...p, active: id };
}

/** The last tab opened from each tab's links, so the next goes after it. */
const lastOpened = new Map<string, string>();

/**
 * Opens a tab of this kind. Changes, Files, Notes and Agents are one each (shown
 * again if open); side chats, terminals and browsers can be several: `fresh` opens
 * another (a terminal needs its `session`; a browser starts at `url`, blank by default).
 * `after`: the tab it was opened from (a link in a browser tab), placed after it and the
 * tabs already opened from it, as a browser does.
 */
export function openSideTab(
  taskId: string,
  kind: SideKind,
  opts: { fresh?: boolean; session?: string; url?: string; doc?: string; file?: string; background?: boolean; after?: string; intoSplit?: SplitDir } = {},
): string {
  // Into the split pane (a terminal dropped on its part of the panel, the split's picker).
  if (opts.intoSplit) {
    const id = openSideTab(taskId, kind, { ...opts, intoSplit: undefined, background: true });
    splitSideTab(taskId, id, opts.intoSplit);
    return id;
  }
  const p = panelOf(taskId);
  const existing =
    kind === "terminal" && opts.session
      ? p.tabs.find((t) => t.session === opts.session)
      : kind === "doc"
        ? p.tabs.find((t) => t.kind === "doc" && t.doc === opts.doc)
      : kind === "file"
        ? p.tabs.find((t) => t.kind === "file" && t.file?.split("#")[0] === opts.file?.split("#")[0])
      : !opts.fresh || !MULTI_KINDS.includes(kind)
        ? p.tabs.find((t) => t.kind === kind)
        : undefined;
  if (existing) {
    // The same file at another line: that tab goes to the new line.
    const tabs = kind === "file" && opts.file && existing.file !== opts.file ? p.tabs.map((t) => (t.id === existing.id ? { ...t, file: opts.file } : t)) : p.tabs;
    // In the background: left where it is (the split may be about to take it).
    if (opts.background && p.active) setPanel(taskId, { ...p, tabs });
    else setPanel(taskId, { ...showing(p, existing.id), tabs, open: true });
    return existing.id;
  }
  const tab: SideTab = { id: `${kind}-${crypto.randomUUID().slice(0, 8)}`, kind };
  if (kind === "terminal") tab.session = opts.session;
  if (kind === "browser") tab.url = opts.url ?? "";
  if (kind === "doc") tab.doc = opts.doc ?? "";
  if (kind === "file") tab.file = opts.file ?? "";
  const tabs = [...p.tabs];
  let at = tabs.length;
  if (opts.after) {
    const from = tabs.findIndex((t) => t.id === opts.after);
    const last = tabs.findIndex((t) => t.id === lastOpened.get(opts.after!));
    if (from >= 0) at = (last > from ? last : from) + 1;
    lastOpened.set(opts.after, tab.id);
  }
  tabs.splice(at, 0, tab);
  // In the background (⌘-click on a link): added without switching to it.
  if (opts.background) setPanel(taskId, { ...p, tabs, active: p.active ?? tab.id });
  else setPanel(taskId, { ...p, open: true, tabs, active: tab.id });
  return tab.id;
}

/**
 * Browser tabs moved over from a task's old layout (beside the chat, before browsers
 * lived here): added quietly, once each, without opening the panel.
 */
export function adoptSideBrowsers(taskId: string, urls: string[]) {
  const p = panelOf(taskId);
  const have = new Set(p.tabs.filter((t) => t.kind === "browser").map((t) => t.url));
  const tabs = urls.filter((u) => !have.has(u)).map((url): SideTab => ({ id: `browser-${crypto.randomUUID().slice(0, 8)}`, kind: "browser", url }));
  if (tabs.length) setPanel(taskId, { ...p, tabs: [...p.tabs, ...tabs], active: p.active ?? tabs[0].id });
}

/** An earlier chat of the task, read-only in the panel (one tab each, shown again if open). */
export function openPastChat(taskId: string, chatId: string) {
  const p = panelOf(taskId);
  const existing = p.tabs.find((t) => t.kind === "past" && t.chatId === chatId);
  if (existing) return setPanel(taskId, { ...showing(p, existing.id), open: true });
  const tab: SideTab = { id: `past-${crypto.randomUUID().slice(0, 8)}`, kind: "past", chatId };
  setPanel(taskId, { ...p, open: true, tabs: [...p.tabs, tab], active: tab.id });
}

/** A browser tab's page moved or its title changed (remembered, so it comes back there). */
export function updateSideTab(taskId: string, id: string, patch: Partial<Pick<SideTab, "url" | "title">>) {
  const p = panelOf(taskId);
  const tab = p.tabs.find((t) => t.id === id);
  if (!tab || Object.entries(patch).every(([k, v]) => tab[k as keyof SideTab] === v)) return;
  setPanel(taskId, { ...p, tabs: p.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
}

/** The terminals open in this task's side panel (their tmux sessions). */
export function sideSessions(taskId: string): Set<string> {
  return new Set(panelOf(taskId).tabs.flatMap((t) => (t.kind === "terminal" && t.session ? [t.session] : [])));
}

/** Full screen on or off (closing the panel also leaves full screen). */
export function setPanelFull(taskId: string, full: boolean) {
  const p = panelOf(taskId);
  if (!!p.full === full) return;
  setPanel(taskId, { ...p, full, open: full ? true : p.open });
}

/** A diff asked for from outside the panel (the git strip), waiting for Changes to show it. */
const pendingDiff = new Map<string, string>();

/**
 * Opens Changes in the side panel at one file (its key: "<repoId>:<path>"), with
 * its diff expanded and scrolled into view.
 */
export function showDiff(taskId: string, key: string) {
  pendingDiff.set(taskId, key);
  openSideTab(taskId, "changes");
  window.dispatchEvent(new CustomEvent("ao:show-diff", { detail: { taskId } }));
}

/** A subagent asked for from its card in the chat, waiting for the Agents tab to show it. */
const pendingAgent = new Map<string, string>();

/** Opens the Agents tab at one subagent (its Agent tool use), opened and scrolled into view. */
export function showAgent(taskId: string, toolUseId: string) {
  pendingAgent.set(taskId, toolUseId);
  openSideTab(taskId, "agents");
  window.dispatchEvent(new CustomEvent("ao:show-agent", { detail: { taskId } }));
}

/** The subagent the Agents tab should show next, if any (taken: asked once). */
export function takePendingAgent(taskId: string): string | undefined {
  const id = pendingAgent.get(taskId);
  pendingAgent.delete(taskId);
  return id;
}

/** The file Changes should open next for this task, if any (taken: asked once). */
export function takePendingDiff(taskId: string): string | undefined {
  const key = pendingDiff.get(taskId);
  pendingDiff.delete(taskId);
  return key;
}

export function selectSideTab(taskId: string, id: string) {
  const p = panelOf(taskId);
  setPanel(taskId, showing(p, id));
}

// ── Split ────────────────────────────────────────────────────────────────────

/**
 * Shows a tab in the split pane (splitting the panel if it isn't). The main pane's own tab:
 * the main pane takes another (the one shown before, else the next). `tab: null` splits with
 * the second pane picking what to open (so does splitting with only one tab open). `dir`: where
 * the second pane goes (a split already there moves); left out, it stays where it is.
 */
export function splitSideTab(taskId: string, tab: string | null, dir?: SplitDir) {
  const p = panelOf(taskId);
  let active = p.active;
  if (tab !== null && tab === active) {
    const others = p.tabs.filter((t) => t.id !== tab);
    // One tab: it stays, and the second pane picks.
    if (!others.length) tab = null;
    else active = (p.split?.tab && p.split.tab !== tab ? p.split.tab : null) ?? others[0].id;
  }
  setPanel(taskId, { ...p, open: true, active, split: { tab, dir: dir ?? p.split?.dir ?? "down", size: p.split?.size ?? 50 } });
}

export function unsplitSide(taskId: string) {
  const p = panelOf(taskId);
  if (p.split) setPanel(taskId, { ...p, split: undefined });
}

/** Closes the split with this tab filling the panel (the split pane's, dragged back). */
export function fillSide(taskId: string, tab: string) {
  setPanel(taskId, { ...panelOf(taskId), active: tab, split: undefined });
}

export function setSplitSize(taskId: string, size: number) {
  const p = panelOf(taskId);
  if (p.split && Math.round(size) !== Math.round(p.split.size)) setPanel(taskId, { ...p, split: { ...p.split, size } });
}

export function flipSplit(taskId: string) {
  const p = panelOf(taskId);
  if (p.split) setPanel(taskId, { ...p, split: { ...p.split, dir: p.split.dir === "down" ? "right" : "down" } });
}

/** Moves a tab to another place in the bar (dragged there): `to` is its index once moved. */
export function moveSideTab(taskId: string, id: string, to: number) {
  const p = panelOf(taskId);
  const from = p.tabs.findIndex((t) => t.id === id);
  if (from < 0) return;
  const at = Math.max(0, Math.min(to, p.tabs.length - 1));
  if (at === from) return;
  const tabs = p.tabs.filter((t) => t.id !== id);
  tabs.splice(at, 0, p.tabs[from]);
  setPanel(taskId, { ...p, tabs });
}

// Closed tabs ⌘⇧T can bring back, newest last, per task (while the app runs). Not a side chat
// (it ends for good) or a terminal (closing one ends its shell).
const CLOSED_MAX = 20;
const closed = new Map<string, { tab: SideTab; index: number }[]>();

/** Opens the side tab closed last again, where it was (a page at the address it had). */
export function reopenSideTab(taskId: string): boolean {
  const p = panelOf(taskId);
  // Not one that's open again already (Changes, a note, Spotify…: one tab each), nor Spotify turned off.
  const same = (a: SideTab, b: SideTab) => a.kind === b.kind && a.kind !== "browser" && a.kind !== "vault" && a.chatId === b.chatId && a.doc === b.doc && a.file?.split("#")[0] === b.file?.split("#")[0];
  let entry = closed.get(taskId)?.pop();
  while (entry && (p.tabs.some((t) => same(t, entry!.tab)) || (entry.tab.kind === "spotify" && !spotifyEnabled()))) entry = closed.get(taskId)?.pop();
  if (!entry) return false;
  const tab: SideTab = { ...entry.tab, id: `${entry.tab.kind}-${crypto.randomUUID().slice(0, 8)}` };
  const tabs = [...p.tabs];
  tabs.splice(Math.min(entry.index, tabs.length), 0, tab);
  setPanel(taskId, { ...p, open: true, tabs, active: tab.id });
  return true;
}

/** Closes a tab; a side chat ends for good. */
export function closeSideTab(taskId: string, id: string) {
  const p = panelOf(taskId);
  const i = p.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  if (p.tabs[i].kind !== "chat" && p.tabs[i].kind !== "terminal") {
    const list = closed.get(taskId) ?? [];
    list.push({ tab: p.tabs[i], index: i });
    closed.set(taskId, list.slice(-CLOSED_MAX));
  }
  if (p.tabs[i].kind === "chat") endSideChat(id);
  if (p.tabs[i].kind === "browser") closeBrowserTab(`${taskId}:${id}`);
  // Spotify's tab closes, its page plays on (shared by every task): the player's ✕ stops it.
  const tabs = p.tabs.filter((t) => t.id !== id);
  // The main pane's tab closed with a split open: the split's tab takes the main pane (the split closes).
  const active = p.active === id ? (p.split?.tab ?? tabs[Math.min(i, tabs.length - 1)]?.id ?? null) : p.active;
  // The last one closed: the panel stays, showing what it can open.
  // Full screen stays while there's a tab to show in it.
  setPanel(taskId, { ...p, full: p.full && tabs.length > 0, tabs, active });
}

/**
 * The player's ✕ (or Spotify turned off in Settings): Spotify's tab closes in every task, and its
 * page with it, which stops the music.
 */
export function stopSpotify() {
  for (const [taskId, p] of panels) {
    if (p.tabs.some((t) => t.kind === "spotify")) {
      const tabs = p.tabs.filter((t) => t.kind !== "spotify");
      setPanel(taskId, { ...p, tabs, active: tabs.some((t) => t.id === p.active) ? p.active : (tabs[0]?.id ?? null) });
    }
  }
  // Tasks not opened since the app started: their remembered panels too.
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("kuroko.side:") || panels.has(key.slice("kuroko.side:".length))) continue;
      const s = JSON.parse(localStorage.getItem(key) ?? "null") as PanelState | null;
      if (s?.tabs?.some((t) => t.kind === "spotify")) localStorage.setItem(key, JSON.stringify({ ...s, tabs: s.tabs.filter((t) => t.kind !== "spotify") }));
    }
  } catch {
    // storage unavailable
  }
  closeBrowserTab(SPOTIFY_PAGE);
  clearNowPlaying();
}

/**
 * A kind's shortcut (⌘⇧; side chat, ⌘⇧G Changes, ⌘⇧F Files, ⌘⇧N Notes): shows its tab, opening
 * the panel; pressed again while it's showing, closes the panel.
 */
export function toggleSideKind(taskId: string, kind: SideKind): boolean {
  const p = panelOf(taskId);
  const showing = p.tabs.find((t) => t.id === p.active);
  if (p.open && showing?.kind === kind) {
    setPanelOpen(taskId, false);
    return false;
  }
  openSideTab(taskId, kind);
  return true;
}

export function setPanelOpen(taskId: string, open: boolean) {
  const p = panelOf(taskId);
  setPanel(taskId, { ...p, open, full: open ? p.full : false });
}

/** The panel's width, as a percentage of the task's area (half by default). */
export function savedPanelWidth(): string {
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY));
    return w >= 15 && w <= 85 ? `${w}%` : "50%";
  } catch {
    return "50%";
  }
}

export function savePanelWidth(percent: number) {
  if (percent < 15 || percent > 85) return;
  try {
    localStorage.setItem(WIDTH_KEY, String(Math.round(percent)));
  } catch {
    // not remembered
  }
}

// ── Zoom (⌘+ / ⌘− while the panel has focus) ─────────────────────────────────

const ZOOM_KEY = "kuroko.side.zoom";
let zoom = (() => {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return z >= 0.5 && z <= 2 ? z : 1;
  } catch {
    return 1;
  }
})();
const zoomListeners = new Set<() => void>();

export function useSideZoom(): number {
  return useSyncExternalStore(
    (l) => {
      zoomListeners.add(l);
      return () => zoomListeners.delete(l);
    },
    () => zoom,
  );
}

/** One step in or out (`dir` ±1), or back to 100% (0), like a pane's zoom. Returns the new zoom. */
export function stepSideZoom(dir: 1 | -1 | 0): number {
  zoom = dir === 0 ? 1 : Math.min(2, Math.max(0.5, Math.round((zoom + dir * 0.1) * 10) / 10));
  try {
    localStorage.setItem(ZOOM_KEY, String(zoom));
  } catch {
    // not remembered
  }
  zoomListeners.forEach((l) => l());
  return zoom;
}

// ── Side chats ─────────────────────────────────────────────────────────────

export type SideBlock = { type: "text"; text: string } | { type: "tool"; name: string; target: string };
export type SideMessage =
  | { role: "user"; text: string; /** Pasted images (data: URLs), shown in the question. */ images?: string[] }
  | { role: "assistant"; blocks: SideBlock[] }
  | { role: "notice"; text: string; error?: boolean };

export interface SideChatState {
  messages: SideMessage[];
  live: LiveBlock[];
  busy: boolean;
  /** Stop was pressed: the answer ends with a note. */
  stopping?: boolean;
  /** Its model (alias or id); null until first set from Settings. */
  model: string | null;
}

const EMPTY: SideChatState = { messages: [], live: [], busy: false, model: null };
const chats = new Map<string, SideChatState>();
const chatListeners = new Set<() => void>();

function setChat(id: string, change: (s: SideChatState) => SideChatState) {
  chats.set(id, change(chats.get(id) ?? EMPTY));
  chatListeners.forEach((l) => l());
}

export function useSideChat(id: string): SideChatState {
  return useSyncExternalStore(
    (l) => {
      chatListeners.add(l);
      return () => chatListeners.delete(l);
    },
    () => chats.get(id) ?? EMPTY,
  );
}

export function setSideModel(id: string, model: string | null) {
  setChat(id, (s) => ({ ...s, model }));
}

/** Sends a question; the answer streams in through the daemon's `side` events. */
/** `images`: pasted images as data: URLs (sent with the question, never saved). */
export async function askSide(id: string, taskId: string, text: string, chatIds: string[], model: string | null, images: string[] = []) {
  listenOnce();
  setChat(id, (s) => ({ ...s, busy: true, stopping: false, live: [], messages: [...s.messages, { role: "user", text, ...(images.length ? { images } : {}) }] }));
  try {
    const sent = images.flatMap((url) => {
      const m = /^data:([^;,]+);base64,(.*)$/.exec(url);
      return m ? [{ mediaType: m[1], data: m[2] }] : [];
    });
    await daemon.sideAsk(id, taskId, text, chatIds, model, sent);
  } catch (err) {
    setChat(id, (s) => ({ ...s, busy: false, messages: [...s.messages, { role: "notice", text: errorText(err), error: true }] }));
  }
}

export function stopSide(id: string) {
  setChat(id, (s) => ({ ...s, stopping: true }));
  void daemon.sideStop(id).catch(() => {});
}

function endSideChat(id: string) {
  chats.delete(id);
  void daemon.sideClose(id).catch(() => {});
}

/** One listener for every side chat's events, started with the first question. */
let listening = false;
function listenOnce() {
  if (listening) return;
  listening = true;
  void listen<DaemonEvent>("daemon-event", ({ payload }) => {
    if (payload.event === "disconnected") {
      for (const id of chats.keys()) setChat(id, (s) => (s.busy ? { ...s, busy: false, live: [], messages: [...s.messages, { role: "notice", text: "Lost the connection to the background process.", error: true }] } : s));
      return;
    }
    if (payload.event !== "side" || !chats.has(payload.sideId)) return;
    const id = payload.sideId;
    if (payload.kind === "stream") setChat(id, (s) => ({ ...s, live: applyStream(s.live, payload.stream as StreamEvent) }));
    else if (payload.kind === "assistant") {
      const blocks = toBlocks(payload.content);
      setChat(id, (s) => {
        const last = s.messages[s.messages.length - 1];
        // One answer's messages (text, then a tool, then more text…) read as one reply.
        const messages: SideMessage[] =
          last?.role === "assistant"
            ? [...s.messages.slice(0, -1), { role: "assistant", blocks: [...last.blocks, ...blocks] }]
            : [...s.messages, { role: "assistant", blocks }];
        // The finished message replaces everything streamed so far (it can arrive before the stream says it's done).
        return { ...s, messages, live: [] };
      });
    } else if (payload.kind === "done") {
      setChat(id, (s) => {
        // Stopped mid-answer: the text streamed so far stays, as part of the answer (it never arrives as a finished message).
        const partial: SideBlock[] = s.stopping ? s.live.filter((b) => b.type === "text" && b.text.trim()).map((b) => ({ type: "text", text: b.text })) : [];
        let messages = s.messages;
        if (partial.length) {
          const last = messages[messages.length - 1];
          messages =
            last?.role === "assistant"
              ? [...messages.slice(0, -1), { role: "assistant", blocks: [...last.blocks, ...partial] }]
              : [...messages, { role: "assistant", blocks: partial }];
        }
        if (payload.error) messages = [...messages, { role: "notice", text: payload.error, error: true }];
        else if (s.stopping) messages = [...messages, { role: "notice", text: "Stopped." }];
        return { ...s, busy: false, stopping: false, live: [], messages };
      });
    } else if (payload.kind === "ended") {
      setChat(id, (s) => ({
        ...s,
        busy: false,
        live: [],
        messages: s.messages.length
          ? [...s.messages, { role: "notice", text: "This side chat ended (unused for a while), so it won't remember the questions above. Ask again to start fresh." }]
          : s.messages,
      }));
    }
  });
}

// ── Moving to another window ────────────────────────────────────────────────

/** A task's panel as it is now, with its side chats' conversations (kept in memory only). */
export interface PanelHandover {
  panel: PanelState;
  chats: [string, SideChatState][];
}

/** Takes the task's panel out of this window's memory. Null: it was never shown here (it's as saved). */
export function takePanel(taskId: string): PanelHandover | null {
  const panel = panels.get(taskId);
  if (!panel) return null;
  panels.delete(taskId);
  const mine = panel.tabs.filter((t) => t.kind === "chat" && chats.has(t.id)).map((t): [string, SideChatState] => [t.id, chats.get(t.id)!]);
  for (const [id] of mine) chats.delete(id);
  notify();
  return { panel, chats: mine };
}

export function putPanel(taskId: string, { panel, chats: mine }: PanelHandover) {
  for (const [id, s] of mine) chats.set(id, s);
  if (mine.length) listenOnce();
  // Spotify is one page, in the main window (it plays on there).
  const tabs = windowTask ? panel.tabs.filter((t) => t.kind !== "spotify") : panel.tabs;
  setPanel(taskId, { ...panel, tabs, active: tabs.some((t) => t.id === panel.active) ? panel.active : (tabs[0]?.id ?? null) });
}

function toBlocks(content: unknown[]): SideBlock[] {
  const out: SideBlock[] = [];
  for (const b of content as { type: string; text?: string; name?: string; input?: Record<string, unknown> }[]) {
    if (b.type === "text" && b.text?.trim()) out.push({ type: "text", text: b.text });
    else if (b.type === "tool_use") {
      const v = b.input?.file_path ?? b.input?.pattern ?? b.input?.path ?? b.input?.url ?? b.input?.query ?? "";
      out.push({ type: "tool", name: b.name ?? "Tool", target: typeof v === "string" ? v : "" });
    }
  }
  return out;
}

/** Folders asked of an Obsidian tab (by tab id, from a note's crumbs), until the tab shows it. */
const vaultFolderAsked = new Map<string, string | null>();
const VAULT_FOLDER_EVENT = "kuroko:vault-folder";

/** Opens the task's Obsidian tab at a vault folder (null: the vault's root). */
export function showVaultFolder(taskId: string, dir: string | null) {
  // The Obsidian tab showing, else the first one, else a new one.
  const p = panelOf(taskId);
  const showing = p.tabs.find((t) => t.id === p.active && t.kind === "vault");
  const tabId = showing ? (setPanel(taskId, { ...p, open: true }), showing.id) : openSideTab(taskId, "vault");
  vaultFolderAsked.set(tabId, dir);
  window.dispatchEvent(new CustomEvent(VAULT_FOLDER_EVENT, { detail: tabId }));
}

/** The folder asked of this Obsidian tab, once (undefined: none). */
export function takeVaultFolder(tabId: string): string | null | undefined {
  if (!vaultFolderAsked.has(tabId)) return undefined;
  const dir = vaultFolderAsked.get(tabId)!;
  vaultFolderAsked.delete(tabId);
  return dir;
}

/** Calls back when a folder is asked of this Obsidian tab. */
export function onVaultFolder(tabId: string, cb: () => void): () => void {
  const listener = (e: Event) => (e as CustomEvent<string>).detail === tabId && cb();
  window.addEventListener(VAULT_FOLDER_EVENT, listener);
  return () => window.removeEventListener(VAULT_FOLDER_EVENT, listener);
}
