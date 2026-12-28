import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Ban,
  Bot,
  Brain,
  Check,
  ChevronRight,
  FilePen,
  FileText,
  Globe,
  Image,
  ListChecks,
  Paperclip,
  Loader2,
  PanelRight,
  Search,
  ShieldAlert,
  Square,
  Type,
  SquareTerminal,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { TaskDetails, TaskRepos } from "@/components/TaskParts";
import { GitStrip } from "@/components/chat/GitStrip";
import { openSideTab, showAgent } from "@/lib/sidePanel";
import { Markdown } from "@/components/chat/Markdown";
import { McpDialog } from "@/components/chat/McpDialog";
import { SkillsDialog } from "@/components/chat/SkillsDialog";
import { CopyButton } from "@/components/chat/CopyButton";
import { MarkdownEditor, type MarkdownEditorHandle } from "@/components/chat/MarkdownEditor";
import { FormatBar, applyFormat, continueList, formatForKey, keepLineBreaks, looksLikeMarkdown, useFormattingMode } from "@/components/chat/Formatting";
import { QuestionCard } from "@/components/chat/QuestionCard";
import {
  MessageFiles,
  PendingFiles,
  TextWithRefs,
  filesFromClipboard,
  filesFromPaths,
  insertTag,
  removeTag,
  withLabels,
  type PendingFile,
} from "@/components/chat/Attachments";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ChatControls, MODES, modelName } from "@/components/chat/ChatControls";
import { gatewayIdFor, guessGatewayId, notAllowedModel } from "@/lib/fallbackModel";
import { StatusLine } from "@/components/chat/StatusLine";
import { ImageTaskContext, ResultImages } from "@/components/chat/ReplyImage";
import { perfLog, since } from "@/lib/perfLog";
import { allToolIds, buildTimeline, toolLabel, toolSummary, type Item } from "@/components/chat/timeline";
import { useChat, type LiveBlock } from "@/hooks/useChat";
import { daemon, errorText } from "@/lib/daemon";
import { backgroundLabel, singleBackground } from "@/lib/background";
import { ChatMinimap, type MinimapTurn } from "@/components/chat/ChatMinimap";
import { cn } from "@/lib/utils";
import { useCopyFeedback } from "@/components/chat/CopyFeedback";
import { formatDuration, formatElapsed, formatWhen, rememberThought, thoughtTime, useElapsed } from "@/lib/duration";
import type { ApprovalDecision, ApprovalRequest, BackgroundTask, Chat, ChatCommand, Repo, Task } from "@/types";
import { takeDraftSeed } from "@/lib/draftSeed";
import { countChanges, editRows, type DiffRow } from "@/lib/diff";
import { keepDraft, recallDraft } from "@/lib/composerDrafts";
import { elapsedSince, useNow } from "@/lib/elapsed";
import { FindBar, useDomFind, useFindRequest } from "@/components/FindBar";
import { useOpenLink } from "@/lib/links";

type ToolItem = Extract<Item, { kind: "tool" }>;

/**
 * A chat tab: the conversation with this tab's agent, tool cards with their
 * results, approval requests, and the message box. The agent runs in the
 * daemon, so it carries on while the tab (or the app) is closed.
 */
export function ChatView({
  zoom = 1,
  onOpenInTerminal,
  onShowTerminal,
  task,
  repos,
  tabKey,
  chats,
  approvals,
  onError,
  readOnly = false,
  onContinue,
  handingOff = false,
  header,
}: {
  /** An earlier chat, shown to read (the side panel): no message box. */
  readOnly?: boolean;
  /** "Continue in new chat" (the message box's button, and /handoff). */
  onContinue?: (chat: Chat) => void;
  /** Its handoff note is being written. */
  handingOff?: boolean;
  /** Floats at the top of the conversation (the Previous chats button). */
  header?: React.ReactNode;
  /** ⌘+ / ⌘− zoom of the conversation and message box (1 = 100%). */
  zoom?: number;
  /** Continue this chat in the Claude Code CLI, in a terminal tab. */
  onOpenInTerminal: (chat: Chat) => void;
  /** Bring a terminal's tab into view. */
  onShowTerminal: (session: string) => void;
  task: Task;
  repos: Repo[];
  /** "main" for the task's first chat, otherwise the tab's own id. */
  tabKey: string;
  chats: Chat[];
  approvals: ApprovalRequest[];
  onError: (message: string) => void;
}) {
  const { chat, entries, live, loaded, error } = useChat(task.id, tabKey);
  // Status comes from the snapshot (kept current by the daemon); the hook's copy is from opening.
  const current = (chat && chats.find((c) => c.id === chat.id)) ?? chat;
  const status = current?.status ?? "idle";
  const waiting = useMemo(() => approvals.filter((a) => a.chatId === chat?.id), [approvals, chat?.id]);
  const items = useMemo(() => {
    const t = performance.now();
    const built = buildTimeline(entries);
    // A slow one goes in daemon.log (to find what makes a chat slow to open).
    if (performance.now() - t > 500) perfLog(`timeline built in ${since(t)} ms (${entries.length} entries)`);
    return built;
  }, [entries]);
  // The last message sent, to send again once the chat is on a model the gateway offers.
  const lastUserText = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.kind === "user") return it.text.trim() && !it.text.trim().startsWith("/") ? it.text.trim() : null;
    }
    return null;
  }, [items]);
  // The last turn ended in "412 Model claude-… is not allowed" (a refusal's fallback model the
  // gateway won't route): the model it named, to offer the gateway's own name for it.
  const refusedModel = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.kind === "user") return null;
      const named = it.kind === "turn" ? notAllowedModel(it.error) : it.kind === "text" || it.kind === "notice" ? notAllowedModel(it.text) : null;
      if (named) return named;
    }
    return null;
  }, [items]);
  // The turn rail: each message you sent, with the last thing Claude wrote after it.
  const turns = useMemo(() => {
    const out: MinimapTurn[] = [];
    for (const i of items) {
      if (i.kind === "user" && i.text.trim()) out.push({ key: i.key, user: i.text, reply: null });
      else if (i.kind === "text" && out.length) out[out.length - 1].reply = i.text;
    }
    return out;
  }, [items]);
  // What you've sent here, oldest first (a repeat in a row once), for ↑ in the message box.
  const sentPrompts = useMemo(
    () =>
      items
        .filter((i): i is Extract<typeof i, { kind: "user" }> => i.kind === "user" && !!i.text.trim())
        .map((i) => i.text)
        .filter((t, n, all) => t !== all[n - 1]),
    [items],
  );
  // Replies that arrive while the chat is open fade in (ones there on opening don't).
  // A reply that streamed in live was already showing, so its stored copy doesn't.
  const seen = useRef<{ chatId: string; keys: Set<string>; fresh: Set<string> } | null>(null);
  const hadLiveText = useRef(false);
  if (chat && loaded && seen.current?.chatId !== chat.id) seen.current = { chatId: chat.id, keys: new Set(items.map((i) => i.key)), fresh: new Set() };
  if (seen.current?.chatId === chat?.id) {
    for (const i of items) {
      if (seen.current!.keys.has(i.key)) continue;
      seen.current!.keys.add(i.key);
      if (i.kind === "text" && !hadLiveText.current) seen.current!.fresh.add(i.key);
    }
  }
  hadLiveText.current = live.some((b) => b.type === "text" && !!b.text);
  // Shared with every card below; kept stable so streaming doesn't redraw them.
  const backgroundActive = (current?.backgroundTasks ?? 0) > 0;
  // Which tasks Claude Code says are still running (by id), so a card can't be left "working".
  const liveKey = (current?.background ?? []).map((b) => b.taskId).join(",");
  const subagents = useMemo(
    () => ({
      waiting,
      backgroundActive,
      live: current?.background ? new Set(liveKey.split(",").filter(Boolean)) : null,
      liveStart: startsOf(current?.background),
      watch: (id: string) => showAgent(task.id, id),
      chatId: chat?.id,
    }),
    [waiting, backgroundActive, liveKey, task.id, chat?.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const paths = useMemo(() => ({ root: task.folderPath, repos }), [task.folderPath, repos]);
  // Every tool use with a card, subagents' included: an approval for any other shows on its own.
  const knownTools = useMemo(() => allToolIds(items), [items]);
  // The model the session reported when it started (its last start message).
  const activeModel = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i--) {
      const d = entries[i].data as { type?: string; subtype?: string; model?: string };
      if (entries[i].kind === "sdk" && d.type === "system" && d.subtype === "init" && d.model) return d.model;
    }
    return null;
  }, [entries]);
  // Waiting for a free slot counts as busy: Stop cancels it, and new messages join it.
  const busy = status === "running" || status === "needs_approval" || status === "queued";

  const scroller = useRef<HTMLDivElement>(null);
  // Where you'd scrolled to, when you come back from another task (until Kuroko restarts).
  const scrollKey = `${task.id}:${tabKey}`;
  const atBottom = useRef(SCROLLS.get(scrollKey)?.bottom ?? true);
  // A long chat opens showing only its latest items (drawing every message of a long chat
  // took seconds); earlier ones are added as you scroll up, and all of them for ⌘F.
  const [from, setFrom] = useState(0);
  const fromRef = useRef(0);
  fromRef.current = from;
  const windowedChat = useRef<string | null>(null);
  if (chat && loaded && windowedChat.current !== chat.id) {
    windowedChat.current = chat.id;
    // Back where you'd scrolled up to, with as much shown as then; else the latest.
    const saved = SCROLLS.get(scrollKey);
    const start = Math.min(items.length, saved && !saved.bottom ? saved.from : Math.max(0, items.length - CHAT_WINDOW));
    if (start !== from) setFrom(start);
  }
  /** Where the view was before earlier items were added above it: kept in place. */
  const keepView = useRef<{ height: number; top: number } | null>(null);
  const showEarlier = (all = false) => {
    const el = scroller.current;
    if (!fromRef.current) return;
    if (el) keepView.current = { height: el.scrollHeight, top: el.scrollTop };
    setFrom((f) => (all ? 0 : Math.max(0, f - CHAT_WINDOW)));
  };
  const shown = from > 0 ? items.slice(from) : items;
  const restored = useRef(false);
  const [showJump, setShowJump] = useState(false);
  // The message box floats over the bottom of the timeline (which scrolls under it,
  // showing faintly through, as in T3 Code): the timeline keeps room for it.
  const dock = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);
  // The timeline keeps room for a scrollbar on both sides (so its column stays centred);
  // the box is inset by as much, so its edges line up with the messages'. Zero with
  // macOS's floating scrollbars.
  const [gutter, setGutter] = useState(0);
  useLayoutEffect(() => {
    const el = dock.current;
    const sc = scroller.current;
    if (!el) return;
    const update = () => {
      setDockHeight(el.offsetHeight);
      if (sc) setGutter(Math.max(0, (sc.offsetWidth - sc.clientWidth) / 2));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (sc) ro.observe(sc);
    return () => ro.disconnect();
  }, []);

  // Follow new output while scrolled to the bottom; leave the view alone otherwise.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Back to a chat you'd scrolled up in: where you were, once its messages are in.
    if (!restored.current && loaded && items.length) {
      restored.current = true;
      const saved = SCROLLS.get(scrollKey);
      if (saved && !saved.bottom) {
        el.scrollTop = saved.top;
        setShowJump(true);
        return;
      }
    }
    if (atBottom.current) el.scrollTop = el.scrollHeight;
  }, [items, live, waiting.length, status, loaded]);

  // Stay at the bottom when the pane resizes (e.g. a link opens a browser pane beside the
  // chat): narrower text wraps taller, and the scroll position alone would leave the
  // latest reply below the fold. No scroll event fires for this, so watch the sizes.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    // Only the user scrolling leaves the bottom. A resize can also move the view
    // (the browser keeping a line in place, or the pane hidden and shown), and
    // that scroll event used to unpin the chat, which then stayed scrolled up.
    const mark = () => (userScrolledAt.current = Date.now());
    // Only a press on the scroller itself (its scrollbar), not on a link or text inside it.
    const down = (e: PointerEvent) => (pressing.current = e.target === el);
    const up = () => (pressing.current = false);
    el.addEventListener("wheel", mark, { passive: true });
    el.addEventListener("touchmove", mark, { passive: true });
    el.addEventListener("keydown", mark);
    el.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", mark);
      el.removeEventListener("touchmove", mark);
      el.removeEventListener("keydown", mark);
      el.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
    };
  }, []);
  const userScrolledAt = useRef(0);
  const pressing = useRef(false);

  const onScroll = () => {
    const el = scroller.current;
    if (!el || el.clientHeight === 0) return; // hidden tab
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    const byUser = pressing.current || Date.now() - userScrolledAt.current < 600;
    if (bottom || byUser) atBottom.current = bottom;
    else if (atBottom.current) el.scrollTop = el.scrollHeight; // moved by a resize: back down
    setShowJump(!atBottom.current);
    if (restored.current) SCROLLS.set(scrollKey, { top: el.scrollTop, bottom: atBottom.current, from: fromRef.current });
  };
  const jumpDown = () => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  // Stable, so the timeline's messages don't all redraw on every streamed word.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const respond = useCallback(
    (request: ApprovalRequest, decision: ApprovalDecision, message?: string, answers?: Record<string, string>) =>
      daemon.respondToApproval(request.chatId, request.requestId, decision, message, answers).catch((err) => onErrorRef.current(errorText(err))),
    [],
  );

  const [mcpOpen, setMcpOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const send = async (text: string) => {
    if (!chat) return false;
    atBottom.current = true;
    // Our own command: /rename <name>, or /rename alone to pick a name automatically.
    // A task has one chat, so this names the task (the chat keeps the name too, for
    // Previous chats).
    const rename = /^\/rename(?:\s+([\s\S]*))?$/.exec(text);
    if (/^\/skills\s*$/.test(text) && !files.length) {
      setSkillsOpen(true);
      return true;
    }
    if (/^\/mcp\s*$/.test(text) && !files.length) {
      setMcpOpen(true);
      return true;
    }
    if (/^\/terminal\s*$/.test(text) && !files.length) {
      if (current) onOpenInTerminal(current);
      return true;
    }
    if (/^\/handoff\s*$/.test(text) && !files.length) {
      if (current && onContinue) onContinue(current);
      return true;
    }
    if (rename && !files.length) {
      const name = rename[1]?.trim();
      try {
        const title = name ? (await daemon.renameChat(chat.id, name), name) : await daemon.regenerateChatTitle(chat.id);
        if (title) await daemon.renameTask(task.id, title);
      } catch (err) {
        onError(errorText(err));
      }
      return true;
    }
    try {
      // While Claude waits for an answer, a message declines it and says what to do instead.
      if (waiting.length && !files.length) await respond(waiting[0], "deny", text);
      else {
        await daemon.sendMessage(
          chat.id,
          text,
          files.map(({ name, mediaType, data, path, label }) => ({ name, mediaType, data, path, label })),
        );
        setFiles([]);
      }
      return true;
    } catch (err) {
      onError(errorText(err));
      return false;
    }
  };
  // The message being written, and files waiting to go with it (pasted, dropped
  // on the chat, or picked). Each file gets a tag, "[Image 1]" or "[File 1]",
  // put into the text where it was added, so the message can refer to it.
  // A new chat from "Continue in new chat" starts with its handoff note, to check and send.
  // Otherwise what was left in the box when you went to another task (until a restart).
  const draftKey = `chat:${task.id}:${tabKey}`;
  const [remembered] = useState(() => recallDraft<PendingFile>(draftKey));
  const [draft, setDraft] = useState(() => takeDraftSeed(task.id, tabKey) ?? remembered.text);
  const [files, setFiles] = useState<PendingFile[]>(remembered.files);
  useEffect(() => keepDraft(draftKey, draft, files), [draftKey, draft, files]);
  const filesRef = useRef(files);
  filesRef.current = files;
  const addFiles = (more: PendingFile[], at?: { start: number; end: number }) => {
    if (!more.length) return;
    const labelled = withLabels(filesRef.current, more);
    filesRef.current = [...filesRef.current, ...labelled];
    setFiles(filesRef.current);
    const tags = labelled.map((f) => `[${f.label}]`).join(" ");
    setDraft((d) => insertTag(d, tags, at));
  };
  const removeFile = (id: string) => {
    const f = filesRef.current.find((x) => x.id === id);
    setFiles((list) => list.filter((x) => x.id !== id));
    if (f?.label) setDraft((d) => removeTag(d, f.label!));
  };
  const pasteFiles = async (list: FileList, at: { start: number; end: number }) => {
    const { files: got, skipped } = await filesFromClipboard(list);
    addFiles(got, at);
    if (skipped.length) onError(`Too big to paste (over 30 MB): ${skipped.join(", ")}. Drag the file in instead.`);
  };
  const pickFiles = async () => {
    const picked = await openDialog({ multiple: true, title: "Attach files" }).catch(() => null);
    if (picked) addFiles(filesFromPaths(Array.isArray(picked) ? picked : [picked]));
  };

  // Files dragged from Finder: the app window gets them (with their paths), not the page,
  // so each chat checks whether the drop landed on it.
  const root = useRef<HTMLDivElement>(null);
  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;
  const [dragOver, setDragOver] = useState(false);
  useEffect(() => {
    if ((window as { __AO_PREVIEW__?: boolean }).__AO_PREVIEW__ || readOnly) return;
    const inside = (p: { x: number; y: number }) => {
      const el = root.current;
      if (!el || !el.getClientRects().length) return false;
      const r = el.getBoundingClientRect();
      const x = p.x / window.devicePixelRatio;
      const y = p.y / window.devicePixelRatio;
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const off = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "leave") setDragOver(false);
      else if (payload.type === "over") setDragOver(inside(payload.position));
      else if (payload.type === "enter") setDragOver(inside(payload.position));
      else if (payload.type === "drop") {
        setDragOver(false);
        if (inside(payload.position)) addFilesRef.current(filesFromPaths(payload.paths));
      }
    });
    return () => {
      void off.then((fn) => fn());
    };
  }, []);

  const stop = () => chat && void daemon.interruptChat(chat.id).catch((err) => onError(errorText(err)));

  // ⌘F: find in the conversation (a read-only one in the side panel is found from there).
  const [findOpen, closeFind, findNonce] = useFindRequest(readOnly ? null : `chat:${task.id}:${tabKey}`);
  // Finding searches what's drawn: the whole conversation, then.
  useEffect(() => {
    if (findOpen) showEarlier(true);
  }, [findOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // Earlier items added above: the view stays on what it showed.
  useLayoutEffect(() => {
    const el = scroller.current;
    const kept = keepView.current;
    if (!el || !kept) return;
    keepView.current = null;
    el.scrollTop = kept.top + (el.scrollHeight - kept.height);
  }, [from]);
  // Scrolled near the top: the next earlier items come in.
  const earlier = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = earlier.current;
    const root = scroller.current;
    if (!el || !root) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && showEarlier(), { root, rootMargin: "600px 0px 0px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [from > 0, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  // Jumping to a match is like scrolling up yourself: the chat stops following the bottom.
  const find = useDomFind(scroller, findOpen, () => {
    atBottom.current = false;
    userScrolledAt.current = Date.now();
  });

  const empty = loaded && entries.length === 0;
  const streamingText = live.some((b) => b.type === "text" && !b.done && b.text);
  // When the current turn began: your last message (for "Working for 12s").
  const turnStart = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i--) if (entries[i].kind === "user") return Date.parse(entries[i].at);
    return null;
  }, [entries]);

  return (
    <div ref={root} className="relative flex h-full flex-col bg-background">
      {chat && (
        <McpDialog chatId={chat.id} open={mcpOpen} onOpenChange={setMcpOpen} />
      )}
      {chat && <SkillsDialog chatId={chat.id} open={skillsOpen} onOpenChange={setSkillsOpen} onPick={(name) => setDraft(`/${name} `)} />}
      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-xl border-2 border-dashed border-sky-500/70 bg-sky-500/10 text-sm text-sky-200 duration-150 animate-in fade-in-0">
          Drop to attach to your message
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {findOpen && <FindBar engine={find} onClose={closeFind} nonce={findNonce} placeholder="Find in this chat" className="chat-find absolute top-2 right-3" />}
        {header && (
          <div className="chat-header-slot pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center">
            <div className="pointer-events-auto">{header}</div>
          </div>
        )}
        <ChatMinimap
          turns={turns}
          scroller={scroller}
          // Going to a turn is like scrolling up yourself: the chat stops following the bottom.
          onUserScroll={() => {
            atBottom.current = false;
            userScrolledAt.current = Date.now();
          }}
          onReveal={(key) => {
            const at = items.findIndex((i) => i.key === key);
            const el = scroller.current;
            if (at < 0 || at >= from) return;
            if (el) keepView.current = { height: el.scrollHeight, top: el.scrollTop };
            setFrom(at);
          }}
        />
        <div ref={scroller} onScroll={onScroll} className="chat-timeline mx-2.5 h-full overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]">
          {/* Dimmed while Claude Code has the chat in a terminal: this view is behind until it's back. */}
          <div
            className={cn("mx-auto max-w-3xl px-6 pt-6 transition-opacity duration-300", current?.terminal && "opacity-45")}
            style={{ ...(zoom !== 1 ? { zoom } : {}), paddingBottom: (dockHeight + 24) / zoom }}
          >
            {error && <p className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">{error}</p>}
            {empty && (
              <div className="space-y-4 duration-300 animate-in fade-in-0">
                {task.repos.length > 0 && <TaskRepos task={task} repos={repos} />}
                <TaskDetails task={task} />
                <p className="pt-2 text-center text-sm text-muted-foreground">
                  Ask anything to begin. When the work needs a repo, Claude gets this task its own copy of it.
                </p>
              </div>
            )}
            <ImageTaskContext.Provider value={task.id}>
            <TaskPaths.Provider value={paths}>
            <SubagentContext.Provider value={subagents}>
            <div className="chat-items space-y-3">
              {from > 0 && (
                <button
                  ref={earlier}
                  onClick={() => showEarlier()}
                  className="mx-auto block rounded-full px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  Show earlier messages
                </button>
              )}
              {shown.map((item) => (
                <TimelineItem
                  key={item.key}
                  chatId={chat?.id ?? ""}
                  item={item}
                  appear={!!seen.current?.fresh.has(item.key)}
                  root={task.folderPath}
                  busy={busy}
                  pending={item.kind === "tool" ? waiting.find((w) => w.toolUseId === item.toolUseId) : undefined}
                  onRespond={respond}
                />
              ))}
              {/* Approvals for tool uses we haven't seen yet (rare: the request arrived first). */}
              {waiting
                .filter((w) => !knownTools.has(w.toolUseId))
                .map((w) => (
                  <ToolCard
                    key={w.requestId}
                    item={{ kind: "tool", key: w.requestId, toolUseId: w.toolUseId, name: w.toolName, input: w.input, steps: 0 }}
                    root={task.folderPath}
                    busy={busy}
                    pending={w}
                    onRespond={respond}
                  />
                ))}
              {live.map((b) => (
                <LivePart key={b.index} block={b} />
              ))}
              {status === "running" && !streamingText && <Working since={turnStart} />}
              {status !== "running" && status !== "queued" && (current?.backgroundTasks ?? 0) > 0 && (
                <div className="flex items-center gap-3">
                  <BackgroundLine
                    tasks={current!.background}
                    count={current!.backgroundTasks!}
                    onOpen={() => openSideTab(task.id, "agents")}
                  />
                  {chat && current?.background?.length ? <StopAll chatId={chat.id} taskIds={current.background.map((b) => b.taskId)} onError={onError} /> : null}
                </div>
              )}
              {status === "queued" && <Working label="Waiting for a free slot…" />}
              {status === "error" && current?.error && !items.some((i) => i.kind === "turn" && i.error) && (
                <Notice tone="error">{current.error}</Notice>
              )}
              {refusedModel && chat && !readOnly && status !== "running" && <FallbackModelOffer chat={chat} plain={refusedModel} resend={lastUserText} onError={onError} />}
              {/* Where the task's work is (git), in the gap under the last reply. */}
              {!empty && chat && task.repos.length > 0 && !readOnly && (
                <GitStrip task={task} waiting={waiting.length > 0} working={status === "running" || status === "queued"} onSend={(text) => void daemon.sendMessage(chat.id, text, []).catch((err) => onError(errorText(err)))} />
              )}
            </div>
            </SubagentContext.Provider>
            </TaskPaths.Provider>
            </ImageTaskContext.Provider>
          </div>
        </div>
        {showJump && (
          <button
            onClick={jumpDown}
            title="Jump to the latest"
            style={{ bottom: dockHeight + 12 }}
            className="absolute left-1/2 z-30 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border bg-background/90 text-muted-foreground shadow-md backdrop-blur duration-150 animate-in fade-in-0 zoom-in-90 hover:text-foreground"
          >
            <ArrowDown className="size-4" />
          </button>
        )}
      </div>

      {!readOnly && (
      <div ref={dock} className="chat-dock absolute inset-x-0 bottom-0 z-20" style={gutter ? { paddingInline: gutter } : undefined}>
      {current?.terminal ? (
        <TerminalHandoff
          chat={current}
          zoom={zoom}
          onShow={() => onShowTerminal(current.terminal!)}
          onError={onError}
        />
      ) : (
      <Composer
        zoom={zoom}
        history={sentPrompts}
        autoFocus
        controls={
          current && (
            <ChatControls
              chat={current}
              activeModel={activeModel}
              onOpenInTerminal={() => onOpenInTerminal(current)}
              onContinue={onContinue && (() => onContinue(current))}
              onRunPrompt={(text) => {
                // Sent as it is, leaving what you've typed in the box alone.
                atBottom.current = true;
                void daemon.sendMessage(current.id, text, []).catch((err) => onError(errorText(err)));
              }}
              handingOff={handingOff}
              onError={onError}
            />
          )
        }
        status={current && <StatusLine chat={current} task={task} onShowTerminal={onShowTerminal} onOpenMcp={() => setMcpOpen(true)} />}
        onCycleMode={() => {
          if (!current) return;
          const i = MODES.findIndex((m) => m.value === current.permissionMode);
          void daemon.setChatMode(current.id, MODES[(i + 1) % MODES.length].value).catch((err) => onError(errorText(err)));
        }}
        chatId={chat?.id}
        draft={draft}
        setDraft={setDraft}
        files={files}
        onRemoveFile={removeFile}
        onPasteFiles={pasteFiles}
        onPickFiles={pickFiles}
        disabled={!chat}
        busy={busy}
        waiting={waiting.length > 0}
        onSend={send}
        onStop={stop}
      />
      )}
      </div>
      )}
    </div>
  );
}

/** One message or tool call. Memoized: while a reply streams, only the live part below changes. */
const TimelineItem = memo(function TimelineItem({
  chatId,
  item,
  appear,
  root,
  busy,
  pending,
  onRespond,
}: {
  chatId: string;
  item: Item;
  /** New since the chat opened (and not streamed in live): fades in. */
  appear?: boolean;
  root: string;
  busy: boolean;
  pending?: ApprovalRequest;
  onRespond: (r: ApprovalRequest, d: ApprovalDecision, message?: string, answers?: Record<string, string>) => void;
}) {
  switch (item.kind) {
    case "user":
      return (
        <div data-turn={item.key} className="flex flex-col items-end gap-1.5 pt-2 duration-200 animate-in fade-in-0 slide-in-from-bottom-1">
          {/* Files the text doesn't point to show above it; tagged ones show inline. */}
          <MessageFiles chatId={chatId} files={item.attachments.filter((a) => !a.label || !item.text.includes(`[${a.label}]`))} />
          {item.text.trim() && (
            <UserBubble text={item.text}>
              {/* Markdown you typed shows formatted; a message pointing to its files keeps its tags. */}
              {looksLikeMarkdown(item.text) && !item.attachments.some((a) => a.label && item.text.includes(`[${a.label}]`)) ? (
                <Markdown text={keepLineBreaks(item.text)} drafts={false} className="whitespace-normal text-foreground [&>:first-child]:mt-0 [&>:last-child]:mb-0" />
              ) : (
                <TextWithRefs chatId={chatId} text={item.text} files={item.attachments} />
              )}
            </UserBubble>
          )}
        </div>
      );
    case "text":
      return (
        <Reply text={item.text} appear={appear} />
      );
    case "thinking":
      return <Thinking text={item.text} />;
    case "tool":
      return <ToolCard item={item} root={root} busy={busy} pending={pending} onRespond={onRespond} />;
    case "output":
      return (
        <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/20 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words">
          {stripAnsi(item.text) || "(no output)"}
        </pre>
      );
    case "declined":
      return (
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-2xl rounded-br-md border border-dashed px-3.5 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
            <span className="mb-0.5 block text-[11px] text-muted-foreground">Declined, instead:</span>
            {item.text}
          </div>
        </div>
      );
    case "notice":
      return <Notice tone={item.tone}>{item.text}</Notice>;
    case "turn":
      // How long the turn took (the SDK's own timing) and when it ended: "1m 3s · 12:41 pm".
      return (
        <>
          {item.error && <Notice tone="error">{item.error}</Notice>}
          {item.durationMs > 0 && (
            <div className="text-xs text-muted-foreground/80 tabular-nums" title={new Date(item.at).toLocaleString()}>
              {item.stopped ? `Stopped after ${formatDuration(item.durationMs)}` : formatDuration(item.durationMs)}
              {formatWhen(item.at) && <span className="text-muted-foreground/60"> · {formatWhen(item.at)}</span>}
            </div>
          )}
        </>
      );
  }
});

function Notice({ tone, children }: { tone: "info" | "error"; children: ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-md px-3 py-2 text-xs whitespace-pre-wrap",
        tone === "error" ? "border border-destructive/40 bg-destructive/10 text-red-300" : "text-center text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}

/** Claude is busy. With `since` (when the turn began): "Working for 12s", counting up. */
/**
 * What's still running after the turn: the task named when there's one ("Running in the
 * background: pnpm dev"), else how many of each. Clicking opens the Agents tab, with each
 * one's output and Stop.
 */
function BackgroundLine({ tasks, count, onOpen }: { tasks: BackgroundTask[] | undefined; count: number; onOpen: () => void }) {
  const one = singleBackground(tasks);
  // How long: the one's, or for several the longest-running one's.
  const firstStart = tasks?.reduce<number | undefined>((min, t) => (t.startedAt && (!min || t.startedAt < min) ? t.startedAt : min), undefined);
  const elapsed = elapsedSince(firstStart, useNow(!!firstStart));
  return (
    <button
      onClick={onOpen}
      title={`${tasks?.map((t) => t.description).join("\n") ?? ""}\n\nOpen the Agents tab: their output, and Stop`.trim()}
      className="flex min-w-0 items-center gap-2 rounded-md py-1 text-left text-xs text-muted-foreground tabular-nums transition-colors duration-300 animate-in fade-in-0 hover:text-foreground"
    >
      <Loader2 className="size-3.5 shrink-0 animate-spin" />
      {one ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0">{one.lead}</span>
          <span className={cn("truncate text-foreground/90", one.mono && "rounded bg-muted px-1 font-mono text-[11px]")}>{one.what}</span>
          {elapsed && <span className="shrink-0">· {elapsed}</span>}
        </span>
      ) : (
        <span className="truncate">
          {backgroundLabel(tasks, count)}
          {elapsed && <> · longest {elapsed}</>}
        </span>
      )}
    </button>
  );
}

/** Stops every background task still running (a Monitor left watching, a stuck command); the chat carries on. */
function StopAll({ chatId, taskIds, onError }: { chatId: string; taskIds: string[]; onError: (m: string) => void }) {
  const [stopping, setStopping] = useState(false);
  return (
    <button
      disabled={stopping}
      onClick={() => {
        setStopping(true);
        void Promise.allSettled(taskIds.map((id) => daemon.stopTask(chatId, id))).then((results) => {
          setStopping(false);
          const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
          if (failed) onError(errorText(failed.reason));
        });
      }}
      title="Stop them all (the chat carries on, and Claude is told they stopped)"
      className="rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-red-500/10 hover:text-red-400 disabled:opacity-60"
    >
      {stopping ? "Stopping…" : taskIds.length === 1 ? "Stop it" : "Stop all"}
    </button>
  );
}

function Working({ label, since }: { label?: string; since?: number | null }) {
  const elapsed = useElapsed(since ?? null);
  return (
    <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground tabular-nums duration-300 animate-in fade-in-0">
      <Loader2 className="size-3.5 animate-spin" />
      {label ?? (since != null ? `Working for ${formatElapsed(elapsed)}` : "Working…")}
    </div>
  );
}

function LivePart({ block }: { block: LiveBlock }) {
  if (block.type === "text") return block.text ? <LiveText text={block.text} done={block.done} /> : null;
  if (block.type === "thinking") return <LiveThinking text={block.text} done={block.done} />;
  return null; // a tool call being written: its card appears once it's complete
}

/** Your message, in its bubble, with a copy button beside it (copying shows what it took). */
export function UserBubble({ text, children }: { text: string; children: ReactNode }) {
  const copy = useCopyFeedback();
  return (
    <div className="group/msg flex w-full items-center justify-end gap-1">
      <span {...copy.aimProps} className="flex">
        <CopyButton text={text} label="Copy message" onCopied={copy.onCopied} className="opacity-0 transition-opacity group-hover/msg:opacity-100" />
      </span>
      <div className={cn("max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]", copy.edge)}>
        <Clamped>{children}</Clamped>
      </div>
    </div>
  );
}

/** A long message's height while folded (px). Only clamped if it's a good deal taller. */
const CLAMP_HEIGHT = 220;

/**
 * Long messages (a pasted log, a big prompt) fold to their start, faded at the
 * bottom, with "Show full message" to open them: the height eases open and shut.
 */
function Clamped({ children }: { children: ReactNode }) {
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
  const long = height > CLAMP_HEIGHT + 80;
  return (
    <>
      <div
        style={long ? { maxHeight: open ? height : CLAMP_HEIGHT } : undefined}
        className={cn(
          long && "overflow-hidden transition-[max-height] duration-300 ease-in-out motion-reduce:transition-none",
          long && !open && "[mask-image:linear-gradient(to_bottom,black_55%,transparent)]",
        )}
      >
        <div ref={inner}>{children}</div>
      </div>
      {long && (
        <div className="mt-1.5 flex justify-end">
          <button
            onClick={() => setOpen((o) => !o)}
            className="rounded-md bg-background/40 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground"
          >
            {open ? "Show less" : "Show full message"}
          </button>
        </div>
      )}
    </>
  );
}

/** A tool's output in its card, with a copy button in the corner. */
function ToolOutput({ text, isError }: { text: string; isError?: boolean }) {
  const copy = useCopyFeedback();
  return (
    <div className="group/out relative">
      <pre
        className={cn(
          "max-h-64 overflow-auto rounded border bg-background/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words transition-colors duration-200",
          isError && "border-destructive/40 text-red-300",
          copy.aiming && "border-sky-500/70",
          copy.pulse,
        )}
      >
        {clip(text, 6000) || "(no output)"}
      </pre>
      <div {...copy.aimProps} className="absolute top-1 right-1">
        <CopyButton
          text={text}
          label="Copy output"
          onCopied={copy.onCopied}
          className="bg-background/80 opacity-0 backdrop-blur transition-opacity group-hover/out:opacity-100"
        />
      </div>
    </div>
  );
}

/** A finished reply, with its copy button below (copying shows what it took, like quotes and code). */
export function Reply({ text, appear, children, copyable = true }: { text: string; appear?: boolean; children?: ReactNode; copyable?: boolean }) {
  const copy = useCopyFeedback("-inset-x-3 -inset-y-2");
  return (
    <div className={cn("group/msg", appear && "duration-300 ease-out animate-in fade-in-0 slide-in-from-bottom-1")}>
      <div className="relative">
        {children ? (
          <div className={cn("space-y-3", copy.aiming && "copy-aim")}>{children}</div>
        ) : (
          <Markdown text={text} className={cn("transition-colors duration-200", copy.aiming && "text-foreground")} />
        )}
        {copy.flash}
      </div>
      {copyable && (
        <div className="mt-1 flex h-6 transform-gpu opacity-0 transition-opacity group-hover/msg:opacity-100">
          <span {...copy.aimProps} className="-ml-1.5 flex">
            <CopyButton text={text} label="Copy reply (Markdown)" onCopied={copy.onCopied} />
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * A reply being written. Rather than word by word as it streams, its text is revealed
 * in small chunks a few times a second (always ending on a whole word), and each chunk
 * fades softly in. Text already showing never changes.
 */
function LiveText({ text, done }: { text: string; done: boolean }) {
  const [view, setView] = useState<{ upto: number; bounds: number[] }>(() => ({ upto: wordEnd(text, done), bounds: [0] }));
  const latest = useRef({ text, done });
  latest.current = { text, done };
  useEffect(() => {
    const id = setInterval(() => {
      setView((v) => {
        const upto = wordEnd(latest.current.text, latest.current.done);
        return upto > v.upto ? { upto, bounds: [...v.bounds, v.upto] } : v;
      });
    }, 250);
    return () => clearInterval(id);
  }, []);
  return <Markdown text={text.slice(0, view.upto)} chunks={view.bounds} />;
}

/** Where the text's last whole word ends (all of it once the block is finished). */
function wordEnd(text: string, done: boolean): number {
  if (done) return text.length;
  const m = /\s\S*$/.exec(text);
  return m ? m.index : 0;
}

/** A thought being written: "Thinking 6s", counting up; its time is kept for "Thought for 6s". */
function LiveThinking({ text, done }: { text: string; done: boolean }) {
  const [start] = useState(() => Date.now());
  const elapsed = useElapsed(done ? null : start);
  useEffect(() => {
    if (done && text.trim()) rememberThought(text, Date.now() - start);
  }, [done, text, start]);
  return <Thinking text={text} live={!done} label={done ? undefined : `Thinking ${formatElapsed(elapsed)}`} />;
}

function Thinking({ text, live, label: liveLabel }: { text: string; live?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  const took = live ? undefined : thoughtTime(text);
  const label = liveLabel ?? (live ? "Thinking…" : took != null ? `Thought for ${formatDuration(took)}` : "Thought");
  // No text to show (the model's thinking came without it): a label, not a dropdown.
  if (!text.trim()) {
    return (
      <div className="flex items-center gap-1.5 py-0.5 pl-5 text-xs text-muted-foreground" title="Claude thought here; the thinking itself wasn't sent">
        <Brain className="size-3.5" />
        <span className="tabular-nums">{label}</span>
      </div>
    );
  }
  return (
    <div className="text-xs text-muted-foreground">
      <button onClick={() => setOpen(!open)} className="flex items-center gap-1.5 py-0.5 hover:text-foreground">
        <ChevronRight className={cn("size-3.5 transition-transform duration-150", open && "rotate-90")} />
        <Brain className="size-3.5" />
        <span className="tabular-nums">{label}</span>
      </button>
      {/* Under the arrow, lined up with the label; trimmed so the line ends with the text. */}
      {open && <div className="mt-1 ml-[7px] border-l border-border/70 pl-[19px] leading-relaxed whitespace-pre-wrap duration-150 animate-in fade-in-0">{text.trim()}</div>}
    </div>
  );
}

// ── Tool cards ──────────────────────────────────────────────────────────────

const TOOL_ICONS: Record<string, typeof Wrench> = {
  Bash: SquareTerminal,
  Read: FileText,
  Write: FilePen,
  Edit: FilePen,
  MultiEdit: FilePen,
  NotebookEdit: FilePen,
  Glob: Search,
  Grep: Search,
  WebFetch: Globe,
  WebSearch: Globe,
  Agent: Bot,
  Task: Bot,
  TodoWrite: ListChecks,
  ExitPlanMode: ListChecks,
};

function ToolCard({
  item,
  root,
  busy,
  pending,
  onRespond,
}: {
  item: ToolItem;
  root: string;
  busy: boolean;
  pending?: ApprovalRequest;
  onRespond: (r: ApprovalRequest, d: ApprovalDecision, message?: string, answers?: Record<string, string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const { watch, chatId } = useContext(SubagentContext);
  const Icon = TOOL_ICONS[item.name] ?? (item.name.startsWith("mcp__terminals__") ? SquareTerminal : Wrench);
  const summary = toolSummary(item.name, item.input, root);
  // An edit's changes, worked out once (its count shows on the line; the rows once opened).
  const diff = useMemo(() => editRows(item.name, item.input, item.patch), [item.name, item.input, item.patch]);
  const changes = useMemo(() => (diff ? countChanges(diff) : null), [diff]);
  const decision = item.approval?.decision;
  const denied = decision === "deny" || decision === "cancelled";
  const state = pending
    ? "pending"
    : item.result
      ? item.result.isError
        ? "error"
        : "done"
      : denied
        ? "denied"
        : busy
          ? "running"
          : "stopped";

  if (item.agent || item.name === "Agent" || item.name === "Task") return <AgentCard item={item} root={root} busy={busy} onRespond={onRespond} onWatch={watch ? () => watch(item.toolUseId) : undefined} />;
  if (item.name === "TodoWrite") return <Todos input={item.input} />;
  if (item.name === "AskUserQuestion") {
    return (
      <QuestionCard
        input={item.input}
        pending={pending}
        answered={item.approval?.answers ?? null}
        skipped={denied}
        result={item.result?.text}
        onAnswer={(answers) => pending && onRespond(pending, "allow", undefined, answers)}
        onSkip={() => pending && onRespond(pending, "deny", "The user skipped the question.")}
      />
    );
  }

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border text-xs transition-colors duration-200",
        pending ? "border-amber-500/60 bg-amber-500/5" : "bg-muted/20",
      )}
    >
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/40"
      >
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium">{toolLabel(item.name)}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">{summary}</span>
        {changes && (changes.added > 0 || changes.removed > 0) && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums" title={`${changes.added} line${changes.added === 1 ? "" : "s"} added, ${changes.removed} removed`}>
            {changes.added > 0 && <span className="text-emerald-400">+{changes.added}</span>}
            {changes.added > 0 && changes.removed > 0 && " "}
            {changes.removed > 0 && <span className="text-red-400">−{changes.removed}</span>}
          </span>
        )}
        {item.steps > 0 && <span className="shrink-0 text-muted-foreground">{item.steps} steps</span>}
        {!!item.result?.images && (
          <span title={`${item.result.images === 1 ? "An image" : `${item.result.images} images`} Claude saw: open the step to see ${item.result.images === 1 ? "it" : "them"}`} className="shrink-0">
            <Image className="size-3.5 text-muted-foreground" />
          </span>
        )}
        <ToolState state={state} />
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-150", (open || pending) && "rotate-90")} />
      </button>
      {(open || pending) && (item.result || !inputIsEmpty(item.name, item.input)) && (
        <div className="space-y-2 border-t px-3 py-2.5 duration-150 animate-in fade-in-0">
          {diff ? <Diff rows={diff} /> : <ToolInput name={item.name} input={item.input} />}
          {!!item.result?.images && chatId && <ResultImages chatId={chatId} seq={item.result.seq} toolUseId={item.toolUseId} count={item.result.images} />}
          {item.result && (item.result.text || !item.result.images) && (
            <ToolOutput text={item.result.text} isError={item.result.isError} />
          )}
          {denied && item.approval?.message && <p className="text-muted-foreground">Declined: {item.approval.message}</p>}
        </div>
      )}
      {pending && <ApprovalBar request={pending} onRespond={onRespond} />}
    </div>
  );
}

/** What a subagent's card needs from its chat: approvals waiting, and whether background work runs. */
/** Each chat's scroll position (by task and chat tab), kept while Kuroko is open. */
const SCROLLS = new Map<string, { top: number; bottom: boolean; from: number }>();

/** How many timeline items a chat shows at first, and adds each time you scroll to the top. */
const CHAT_WINDOW = 60;

export const SubagentContext = createContext<{
  waiting: ApprovalRequest[];
  backgroundActive: boolean;
  /** The task ids Claude Code says are still running (null: not known). */
  live?: Set<string> | null;
  /** When each of those started (ms since 1970), by task id. */
  liveStart?: Map<string, number>;
  watch?: (toolUseId: string) => void;
  chatId?: string;
}>({ waiting: [], backgroundActive: false });

/** When each background task started, by task id. */
export function startsOf(tasks: BackgroundTask[] | undefined): Map<string, number> {
  return new Map((tasks ?? []).flatMap((t) => (t.startedAt ? [[t.taskId, t.startedAt] as [string, number]] : [])));
}

const formatRunTime = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

/**
 * A subagent's card: what it was asked, what it's doing now, each step it takes
 * (its tools, with their results and any approval they need), and its report.
 * Background ones keep going after the turn: "Working…" until the SDK says done.
 */
export function AgentCard({
  item,
  root,
  busy,
  onRespond,
  defaultOpen = false,
  onWatch,
}: {
  item: ToolItem;
  root: string;
  busy: boolean;
  onRespond: (r: ApprovalRequest, d: ApprovalDecision, message?: string, answers?: Record<string, string>) => void;
  defaultOpen?: boolean;
  /** Follow it in the side panel's Agents tab (shown on cards in the chat). */
  onWatch?: () => void;
}) {
  const { waiting, backgroundActive, live, liveStart, chatId } = useContext(SubagentContext);
  const [open, setOpen] = useState(defaultOpen);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const run = item.agent;
  const steps = run?.steps ?? [];
  const toolCount = Math.max(run?.toolUses ?? 0, item.steps);
  const pendingIds = new Set(waiting.map((w) => w.toolUseId));
  const needsYou = steps.some((x) => x.kind === "tool" && pendingIds.has(x.toolUseId));
  // Working while the SDK hasn't said it ended, and something is still running it.
  // A background one is working only while Claude Code still lists it (when the list is known).
  const stillListed = run?.taskId && live ? live.has(run.taskId) : backgroundActive;
  const working = (run?.status ?? (item.result ? "completed" : "running")) === "running" && (busy || stillListed);
  const status = needsYou ? "waiting" : working ? "working" : (run?.status === "running" ? (item.result && !run.background ? "completed" : "stopped") : (run?.status ?? (item.result ? "completed" : "stopped")));
  const description = typeof item.input.description === "string" ? item.input.description : toolSummary(item.name, item.input, root);
  const brief = typeof item.input.prompt === "string" ? item.input.prompt : "";
  const lastTool = [...steps].reverse().find((x) => x.kind === "tool") as ToolItem | undefined;
  const now = run?.current || (lastTool ? `${toolLabel(lastTool.name)} ${toolSummary(lastTool.name, lastTool.input, root)}` : "Starting");
  const shownOpen = open || needsYou;
  // While it works, how long it's been going (its start: the SDK's task_started, else when
  // Claude Code first listed it).
  const startedAt = run?.startedAt ?? (run?.taskId ? liveStart?.get(run.taskId) : undefined);
  const elapsed = elapsedSince(startedAt, useNow(working && !!startedAt));

  return (
    <div data-agent-id={item.toolUseId} className={cn("overflow-hidden rounded-lg border text-xs transition-colors duration-200", needsYou ? "border-amber-500/60 bg-amber-500/5" : "bg-muted/20")}>
      <div className="flex items-center gap-1 pr-1.5 transition-colors hover:bg-muted/40">
      <button onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-2 py-2 pr-1 pl-3 text-left">
        {/* The icon says it's a subagent; the room goes to what it's doing. */}
        <Bot className={cn("size-3.5 shrink-0", working ? "text-sky-400" : "text-muted-foreground")} aria-label="Subagent" />
        <span className="min-w-0 shrink truncate font-medium text-foreground/90" title={description}>{description}</span>
        {run?.background && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">background</span>}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{working && !needsYou ? `· ${now}` : ""}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {toolCount} {toolCount === 1 ? "step" : "steps"}
          {status === "completed" && run?.durationMs ? ` · ${formatRunTime(run.durationMs)}` : ""}
          {working && elapsed ? ` · ${elapsed}` : ""}
        </span>
        {status === "waiting" ? (
          <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">Needs approval</span>
        ) : status === "working" ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-400" />
        ) : status === "completed" ? (
          <Check className="size-3.5 shrink-0 text-emerald-400" />
        ) : status === "failed" ? (
          <X className="size-3.5 shrink-0 text-red-400" />
        ) : (
          <span className="shrink-0 text-[10px] text-muted-foreground">stopped</span>
        )}
      </button>
      {/* Stop just this subagent (the chat carries on); needs the SDK's id for it. */}
      {(working || needsYou) && run?.taskId && chatId && (
        <button
          onClick={() => {
            setStopping(true);
            setStopError(null);
            void daemon
              .stopTask(chatId, run.taskId!)
              .catch((err) => {
                setStopError(errorText(err));
                setStopping(false);
              });
          }}
          disabled={stopping}
          title={stopping ? "Stopping…" : "Stop this subagent (the chat carries on, and Claude is told it stopped)"}
          aria-label="Stop this subagent"
          className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 text-muted-foreground transition-[background-color,border-color,color,transform] hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-400 active:scale-90 disabled:opacity-60"
        >
          {stopping ? <Loader2 className="size-3 animate-spin" /> : <Square className="size-2 fill-current" />}
        </button>
      )}
      <button
        onClick={() => setOpen(!open)}
        aria-label={shownOpen ? "Collapse" : "Open"}
        className="flex size-7 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform duration-150", shownOpen && "rotate-90")} />
      </button>
      {onWatch && (
        <button
          onClick={onWatch}
          title="Watch it in the side panel (Agents)"
          aria-label="Watch it in the side panel"
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <PanelRight className="size-3.5" />
        </button>
      )}
      </div>
      {shownOpen && (
        <div className="space-y-2 border-t px-3 py-2.5 duration-150 animate-in fade-in-0">
          {brief && (
            <details className="group/brief rounded border bg-background/40">
              <summary className="cursor-pointer list-none px-2 py-1.5 text-muted-foreground select-none hover:text-foreground">
                <ChevronRight className="mr-1 inline size-3 transition-transform group-open/brief:rotate-90" />
                What it was asked
              </summary>
              <div className="border-t px-2.5 py-2 text-[12px] leading-relaxed whitespace-pre-wrap text-foreground/80">{brief}</div>
            </details>
          )}
          {stopError && <p className="text-red-400">{stopError}</p>}
          {steps.length === 0 && <p className="text-muted-foreground">{working ? "Starting…" : "No steps."}</p>}
          <div className="space-y-1.5 border-l border-border/60 pl-3">
            {steps.map((x) =>
              x.kind === "tool" ? (
                <ToolCard
                  key={x.key}
                  item={x}
                  root={root}
                  busy={working}
                  pending={waiting.find((w) => w.toolUseId === x.toolUseId)}
                  onRespond={onRespond}
                />
              ) : x.text !== run?.report || working ? (
                <p key={x.key} className="text-[12px] leading-relaxed text-muted-foreground">{x.text}</p>
              ) : null,
            )}
          </div>
          {run?.report && !working && (
            <div className="rounded border bg-background/60 px-3 py-2.5">
              <div className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Its report</div>
              <Markdown text={run.report} className="text-[13px]" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ToolState({ state }: { state: "pending" | "running" | "done" | "error" | "denied" | "stopped" }) {
  switch (state) {
    case "pending":
      return <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">Needs approval</span>;
    case "running":
      return <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />;
    case "done":
      return <Check className="size-3.5 shrink-0 text-emerald-500" />;
    case "error":
      return <X className="size-3.5 shrink-0 text-red-400" />;
    case "denied":
      return <Ban className="size-3.5 shrink-0 text-muted-foreground" />;
    case "stopped":
      return null;
  }
}

/** Nothing to show for this tool's input beyond its one-line summary (e.g. a plain web search). */
function inputIsEmpty(name: string, input: Record<string, unknown>): boolean {
  return ["Read", "Glob", "Grep", "WebSearch", "WebFetch"].includes(name) && Object.keys(input).every((k) => ["file_path", "pattern", "query", "url"].includes(k));
}

function ToolInput({ name, input }: { name: string; input: Record<string, unknown> }) {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  const block = "max-h-72 overflow-auto rounded border bg-background/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words";
  if (name === "Bash") {
    return (
      <div className="space-y-1">
        {s("description") && <p className="text-muted-foreground">{s("description")}</p>}
        <pre className={block}>$ {s("command")}</pre>
      </div>
    );
  }
  if (name === "Read" || name === "Glob" || name === "Grep" || name === "WebSearch" || name === "WebFetch") {
    const extra = Object.entries(input).filter(([k]) => !["file_path", "pattern", "query", "url"].includes(k));
    return extra.length ? <pre className={block}>{JSON.stringify(Object.fromEntries(extra), null, 2)}</pre> : null;
  }
  if (name === "Agent" || name === "Task") return <pre className={block}>{s("prompt")}</pre>;
  if (name === "ExitPlanMode") return <Markdown text={s("plan")} className="max-h-[28rem] overflow-y-auto rounded border bg-background/60 p-3" />;
  return <pre className={block}>{JSON.stringify(input, null, 2)}</pre>;
}

/** The most rows an edit shows (a long new file: the rest is a count). */
const DIFF_ROWS = 2000;

/**
 * An edit's changes: lines kept plain, removed in red, added in green, each change by what it
 * replaced, with its line number in the file once the edit has run.
 */
function Diff({ rows }: { rows: DiffRow[] }) {
  const shown = rows.length > DIFF_ROWS ? rows.slice(0, DIFF_ROWS) : rows;
  const numbered = rows.some((r) => r.kind !== "gap" && r.line !== undefined);
  return (
    <div className="max-h-96 overflow-auto rounded border bg-background/60 py-1 font-mono text-[11px] leading-relaxed">
      {shown.map((r, i) =>
        r.kind === "gap" ? (
          <div key={i} className="my-0.5 border-y border-dashed border-border/60 px-2 text-center text-[10px] text-muted-foreground/60 select-none">
            ⋯
          </div>
        ) : (
          <div
            key={i}
            className={cn(
              "flex",
              r.kind === "add" && "bg-emerald-500/10 text-emerald-300",
              r.kind === "del" && "bg-red-500/10 text-red-300",
              r.kind === "same" && "text-muted-foreground",
            )}
          >
            {numbered && <span className="w-10 shrink-0 pr-2 text-right tabular-nums opacity-50 select-none">{r.line}</span>}
            <span className="w-4 shrink-0 text-center opacity-60 select-none">{r.kind === "add" ? "+" : r.kind === "del" ? "-" : ""}</span>
            <span className="min-w-0 flex-1 pr-2 whitespace-pre-wrap break-words">{r.text || " "}</span>
          </div>
        ),
      )}
      {shown.length < rows.length && <div className="px-2 pt-1 text-muted-foreground">… {rows.length - shown.length} more lines</div>}
    </div>
  );
}

function Todos({ input }: { input: Record<string, unknown> }) {
  const todos = Array.isArray(input.todos) ? (input.todos as { content?: string; status?: string; activeForm?: string }[]) : [];
  return (
    <div className="rounded-lg border bg-muted/20 px-3 py-2 text-xs">
      <div className="mb-1.5 flex items-center gap-2 font-medium">
        <ListChecks className="size-3.5 text-muted-foreground" /> Plan
      </div>
      <ul className="space-y-1">
        {todos.map((t, i) => (
          <li key={i} className="flex items-start gap-2">
            <span
              className={cn(
                "mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border",
                t.status === "completed" && "border-emerald-500 bg-emerald-500/20",
                t.status === "in_progress" && "border-sky-500",
              )}
            >
              {t.status === "completed" && <Check className="size-2.5 text-emerald-400" />}
              {t.status === "in_progress" && <span className="size-1.5 animate-pulse rounded-full bg-sky-400" />}
            </span>
            <span className={cn(t.status === "completed" && "text-muted-foreground line-through")}>
              {t.status === "in_progress" ? (t.activeForm ?? t.content) : t.content}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The task's folder and the app's repos, for spotting an edit outside the task (see ApprovalBar). */
const TaskPaths = createContext<{ root: string; repos: Repo[] }>({ root: "", repos: [] });

/**
 * An edit to a file outside the task's folder: Accept edits doesn't cover it (so it
 * asks), and it isn't part of the task's branch, Changes or Ship. Most often the
 * agent found the user's own checkout because the repo isn't attached to the task.
 */
function outsideNote(request: ApprovalRequest, root: string, repos: Repo[]): string | null {
  const path = (request.input as { file_path?: string; notebook_path?: string } | null)?.file_path ?? (request.input as { notebook_path?: string } | null)?.notebook_path;
  if (!path || !root || !/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(request.toolName)) return null;
  // Relative paths are inside the chat's working folder.
  if (!path.startsWith("/") || path === root || path.startsWith(root + "/")) return null;
  const repo = repos.find((r) => path === r.repoPath || path.startsWith(r.repoPath + "/"));
  return repo
    ? `This is your own checkout of ${repo.name}, outside the task. Accept edits doesn't cover it, and the change wouldn't be on the task's branch, in Changes or in Ship. To work on ${repo.name} in this task, deny this and add the repo to the task.`
    : "This file is outside the task's folder, so Accept edits doesn't cover it, and it won't be part of the task's branch, Changes or Ship.";
}

function ApprovalBar({ request, onRespond }: { request: ApprovalRequest; onRespond: (r: ApprovalRequest, d: ApprovalDecision) => void }) {
  const { root, repos } = useContext(TaskPaths);
  const outside = outsideNote(request, root, repos);
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-amber-500/30 px-3 py-2">
      <ShieldAlert className="size-3.5 shrink-0 text-amber-400" />
      <span className="min-w-0 flex-1 text-foreground">
        {request.toolName === "ExitPlanMode"
          ? "Claude has a plan. Start working on it?"
          : (request.title ?? `Allow ${toolLabel(request.toolName)}?`)}
        {request.blockedPath && !outside && <span className="block text-muted-foreground">Outside the task folder: {request.blockedPath}</span>}
        {outside && <span className="mt-0.5 block text-xs leading-relaxed text-amber-400/90">{outside}</span>}
      </span>
      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => onRespond(request, "deny")}>
        {request.toolName === "ExitPlanMode" ? "Keep planning" : "Deny"}
      </Button>
      {request.canAlwaysAllow && request.toolName !== "ExitPlanMode" && (
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onRespond(request, "always")} title="Don't ask again for this in this chat">
          Always allow
        </Button>
      )}
      <Button size="sm" className="h-7 text-xs" autoFocus onClick={() => onRespond(request, "allow")}>
        {request.toolName === "ExitPlanMode" ? "Approve plan" : "Allow"}
      </Button>
    </div>
  );
}

// ── Message box ─────────────────────────────────────────────────────────────

/** Commands the app handles itself, offered alongside Claude Code's. */
const APP_COMMANDS: ChatCommand[] = [
  { name: "rename", description: "Rename the task (on its own: pick a name from the conversation)", argumentHint: "[name]" },
  { name: "skills", description: "Browse the skills Claude can use, and pick one", argumentHint: "" },
  { name: "mcp", description: "MCP servers: their state, reconnect, turn on or off, log in", argumentHint: "" },
  { name: "terminal", description: "Continue this chat in Claude Code in a terminal tab (claude --resume)", argumentHint: "" },
  { name: "handoff", description: "Continue in a new chat: Claude writes a handoff for it, this one moves to Previous chats", argumentHint: "" },
];

/**
 * In place of the message box while the chat continues in the terminal: where
 * it is, and taking it back. Taking it back while Claude still runs there would
 * put two processes on one session, so that asks first.
 */
function TerminalHandoff({
  chat,
  zoom,
  onShow,
  onError,
}: {
  chat: Chat;
  zoom: number;
  onShow: () => void;
  onError: (m: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const takeBack = async () => {
    setBusy(true);
    try {
      // A terminal opened just for this chat closes itself (TaskWorkspace sees the chat come back).
      await daemon.returnChatFromTerminal(chat.id);
    } catch (err) {
      onError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const n = chat.terminal?.split("__")[1];
  // Same place and shape as the message box it stands in for.
  return (
    <div className="shrink-0 px-6 pt-3 pb-3" style={zoom !== 1 ? { zoom } : undefined}>
      <div className="mx-auto flex max-w-[45rem] items-center gap-3 rounded-xl border border-input py-2 pr-2 pl-3 text-sm duration-200 animate-in fade-in-0 chat-box">
        <SquareTerminal className="size-4 shrink-0 text-sky-400" />
        <div className="min-w-0 flex-1">
          <div className="truncate">Continuing in Claude Code · Terminal{n ? ` ${n}` : ""}</div>
          <div className="truncate text-xs text-muted-foreground" title="If Claude asks whether you trust the folder, choose Yes (once per task).">
            Exit Claude there (/exit) or return here: what you did comes back to this chat.
          </div>
        </div>
        <Button size="sm" variant="ghost" className="h-7 shrink-0 text-xs" onClick={onShow}>
          Show terminal
        </Button>
        <Button size="sm" className="h-7 shrink-0 text-xs" disabled={busy} onClick={() => void takeBack()}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Return to chat
        </Button>
      </div>
    </div>
  );
}

function Composer({
  zoom,
  draft,
  setDraft,
  files,
  onRemoveFile,
  onPasteFiles,
  onPickFiles,
  controls,
  status,
  onCycleMode,
  chatId,
  disabled,
  busy,
  waiting,
  onSend,
  onStop,
  autoFocus,
  history = [],
}: {
  /** Focus the box when it appears, if nothing else has focus (a new task, ⌘T). */
  autoFocus?: boolean;
  /** Messages sent in this chat, oldest first: ↑ and ↓ go back and forth through them. */
  history?: string[];
  /** Model, effort and mode, in the box's bottom row. */
  controls?: ReactNode;
  /** The status line, under the box. */
  status?: ReactNode;
  onCycleMode: () => void;
  chatId?: string;
  disabled: boolean;
  busy: boolean;
  waiting: boolean;
  onSend: (text: string) => Promise<boolean>;
  zoom: number;
  draft: string;
  setDraft: (d: string) => void;
  files: PendingFile[];
  onRemoveFile: (id: string) => void;
  /** Where the cursor was, so the files' tags go there. */
  onPasteFiles: (files: FileList, at: { start: number; end: number }) => void;
  onPickFiles: () => void;
  onStop: () => void;
}) {
  const ref = useRef<MarkdownEditorHandle>(null);
  // Links in the box open as links do elsewhere: in the task's side panel (Settings → Browser).
  const openLink = useOpenLink();
  // ↑ / ↓ through what you've sent, as in a terminal. `at`: how far back (null: your own draft,
  // kept in `saved` while you look back). Typing makes the recalled text your draft.
  const recall = useRef<{ at: number | null; saved: string; shown: string | null }>({ at: null, saved: "", shown: null });
  if (recall.current.at !== null && draft !== recall.current.shown) recall.current = { at: null, saved: "", shown: null };
  // Formatting on (Teams-style): a toolbar over the text, ↩ a new line, ⌘↩ or the button sends.
  const [formatting, toggleFormatting] = useFormattingMode();

  // The "/" menu: open while the box holds just "/word".
  const [commands, setCommands] = useState<ChatCommand[] | null>(null);
  const [loadingCommands, setLoadingCommands] = useState(false);
  const [picked, setPicked] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const slash = /^\/(\S*)$/.exec(draft);
  const menuOpen = !!slash && dismissed !== draft && !disabled;
  const q = slash?.[1].toLowerCase() ?? "";
  const matches = useMemo(() => {
    if (!menuOpen) return [];
    const all = [...APP_COMMANDS, ...(commands ?? []).filter((c) => !APP_COMMANDS.some((a) => a.name === c.name))];
    const score = (c: ChatCommand) => {
      const names = [c.name, ...(c.aliases ?? [])].map((n) => n.toLowerCase());
      if (names.some((n) => n.startsWith(q))) return 0;
      if (names.some((n) => n.includes(q))) return 1;
      return c.description.toLowerCase().includes(q) ? 2 : -1;
    };
    return all
      .map((c) => ({ c, s: q ? score(c) : 0 }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s)
      .map((x) => x.c);
  }, [menuOpen, commands, q]);

  // Ask Claude Code for its commands the first time the menu opens.
  useEffect(() => {
    if (!menuOpen || commands || loadingCommands || !chatId) return;
    setLoadingCommands(true);
    daemon
      .chatCommands(chatId)
      .then(setCommands)
      .catch(() => setCommands([]))
      .finally(() => setLoadingCommands(false));
  }, [menuOpen, commands, loadingCommands, chatId]);
  useEffect(() => setPicked(0), [q]);

  const choose = (c: ChatCommand, run: boolean) => {
    if (run && !c.argumentHint) void submit(`/${c.name}`);
    else setDraft(`/${c.name} `);
    ref.current?.focus();
  };


  const submit = async (override?: string) => {
    const text = (override ?? draft).trim();
    if ((!text && !files.length) || disabled) return;
    setDraft("");
    if (!(await onSend(text))) setDraft(text);
  };

  // Keep focus in the box after sending, like a messenger.
  useEffect(() => {
    if (!busy) return;
    const el = ref.current;
    if (el && document.activeElement === document.body) el.focus();
  }, [busy]);

  const showStop = busy && !draft.trim() && !files.length;
  // Text metrics for the typing area, scaled by zoom (see the grid below).
  const typing = { fontSize: 14 * zoom, lineHeight: `${20 * zoom}px`, padding: 6 * zoom, minHeight: 32 * zoom };
  const placeholder = waiting
    ? "Tell Claude what to do instead (declines the request)…"
    : busy
      ? "Add a follow-up (sent when Claude is ready)…"
      : formatting
        ? "Message Claude… (Markdown works; ⌘↩ to send)"
        : "Message Claude… (/ for commands, ⇧↩ for a new line)";
  return (
    <div className="shrink-0 px-6 pt-3 pb-2" style={zoom !== 1 ? { zoom } : undefined}>
      {/* One box, like Claude's apps: files on top, the text, then a row with attach, the chat's settings and send. */}
      <div
        className={cn(
          // Ever so slightly see-through, with what's behind blurred (index.css, .chat-box).
          // As wide as the messages above (their 48rem column less its 1.5rem padding each side), so the edges line up.
          "chat-box relative mx-auto max-w-[45rem] rounded-xl border border-input transition-colors focus-within:border-sky-500/70",
          disabled && "opacity-50",
        )}
      >
        {menuOpen && (
          <CommandMenu
            commands={matches}
            picked={Math.min(picked, Math.max(0, matches.length - 1))}
            loading={loadingCommands}
            onPick={(c) => choose(c, true)}
            onHover={setPicked}
          />
        )}
        {formatting && <FormatBar disabled={disabled} onFormat={(f) => {
            const t = ref.current?.target();
            if (t) applyFormat(t, f);
          }} />}
        <PendingFiles files={files} onRemove={onRemoveFile} />
        {/* The text, full width, with a gap below it: long text scrolls inside the box, and its
            cut-off edge sat right on the buttons. */}
        <div className="flex px-1.5 pt-1.5 pb-2">
        {/* Markdown shows formatted as you type (MarkdownEditor). It grows with the text and
            scrolls past about 15 lines. WebKit lays text editing out wrongly under CSS zoom,
            so this part cancels the box's zoom and scales its text and spacing directly. */}
        <MarkdownEditor
          ref={ref}
          value={draft}
          onChange={setDraft}
          onPasteFiles={onPasteFiles}
          placeholder={placeholder}
          disabled={disabled}
          focusKey={autoFocus ? (chatId ?? null) : null}
          onOpenLink={openLink}
          className="flex-1 [overflow-wrap:anywhere]"
          style={{ ...typing, zoom: 1 / zoom, maxHeight: 240 * zoom }}
          onKeyDown={(e, t) => {
            const handled = () => {
              e.preventDefault();
              return true;
            };
            if (menuOpen && matches.length) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                const n = matches.length;
                setPicked((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return handled();
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                choose(matches[Math.min(picked, matches.length - 1)], e.key === "Enter");
                return handled();
              }
            }
            // ↑ at the top of the box: the message sent before; ↓ at the bottom: back towards your draft.
            if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && t && t.selectionStart === t.selectionEnd && history.length) {
              const r = recall.current;
              const up = e.key === "ArrowUp";
              const onEdge = up ? !t.value.slice(0, t.selectionStart).includes("\n") : !t.value.slice(t.selectionEnd).includes("\n");
              const next = up ? (r.at === null ? history.length - 1 : r.at - 1) : r.at === null ? null : r.at + 1;
              if (onEdge && (up ? next !== null && next >= 0 : r.at !== null)) {
                const saved = r.at === null ? t.value : r.saved;
                const text = next !== null && next < history.length ? history[next] : saved;
                recall.current = { at: next !== null && next < history.length ? next : null, saved, shown: text };
                t.replace(0, t.value.length, text, text.length, text.length);
                return handled();
              }
            }
            if (e.key === "Tab" && e.shiftKey) {
              // Like Claude Code: ⇧Tab cycles the permission mode.
              onCycleMode();
              return handled();
            }
            if (menuOpen && e.key === "Escape") {
              setDismissed(draft);
              return handled();
            }
            const f = formatting ? formatForKey(e) : null;
            if (f) {
              // Here ⌘B bolds rather than folding the sidebar.
              e.stopPropagation();
              applyFormat(t, f);
              return handled();
            }
            if (e.key !== "Enter" || e.isComposing) {
              if (e.key === "Escape" && busy && !draft) {
                onStop();
                return handled();
              }
              return false;
            }
            if (e.metaKey || e.ctrlKey) {
              // ⌘↩ sends, formatting on or off.
              void submit();
              return handled();
            }
            if (formatting || e.shiftKey) {
              // A new line (with formatting on, carrying on a list or quote).
              if (!(formatting && !e.shiftKey && continueList(t))) t.newline();
              return handled();
            }
            void submit();
            return handled();
          }}
        />
        </div>
        {/* Attach on the left; model, effort and mode, then send, on the right. A container, so
            the controls can drop words where the box is narrow (the Compact button's). */}
        <div className="@container flex items-center gap-1 px-1.5 pb-1.5">
          <button
            onClick={onPickFiles}
            disabled={disabled}
            title="Attach files (or paste, or drag them onto the chat)"
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Paperclip className="size-4" />
          </button>
          <button
            onClick={() => {
              toggleFormatting();
              ref.current?.focus();
            }}
            disabled={disabled}
            aria-pressed={formatting}
            title={formatting ? "Hide formatting (↩ sends again)" : "Formatting: a toolbar, and ↩ makes a new line (send with ⌘↩ or the button)"}
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              formatting && "bg-muted text-foreground",
            )}
          >
            <Type className="size-4" />
          </button>
          <div className="ml-auto min-w-0">{controls}</div>
          {showStop ? (
            // Round, like the send button; red so it reads as "stop" at a glance. Swapping
            // between the two pops in rather than jumping.
            <Button
              size="icon"
              className="size-7.5 shrink-0 rounded-full bg-red-500 text-white duration-150 animate-in fade-in-0 zoom-in-75 hover:bg-red-400"
              onClick={onStop}
              title="Stop (Esc)"
            >
              <Square className="size-3 fill-current" />
            </Button>
          ) : (
            <Button
              size="icon"
              // Fades between its "nothing to send" and ready looks as you type or clear the box.
              className="size-7.5 shrink-0 rounded-full transition-[background-color,color,opacity,transform] duration-200 ease-out animate-in fade-in-0 zoom-in-75 active:scale-90 disabled:scale-95"
              onClick={() => void submit()}
              disabled={(!draft.trim() && !files.length) || disabled}
              title={formatting ? "Send (⌘↩)" : "Send (↩)"}
            >
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </div>
      {/* Under the box: the status line, with the whole row to itself. */}
      {status && <div className="mx-auto mt-1.5 max-w-[45rem] px-1">{status}</div>}
    </div>
  );
}

/** The "/" menu above the message box. */
function CommandMenu({
  commands,
  picked,
  loading,
  onPick,
  onHover,
}: {
  commands: ChatCommand[];
  picked: number;
  loading: boolean;
  onPick: (c: ChatCommand) => void;
  onHover: (i: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${picked}"]`)?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  return (
    <div className="absolute inset-x-0 bottom-full z-30 mb-2 overflow-hidden rounded-lg border bg-popover shadow-lg duration-150 animate-in fade-in-0 slide-in-from-bottom-1">
      <div ref={list} className="max-h-72 overflow-y-auto p-1">
        {commands.map((c, i) => (
          <button
            key={c.name}
            data-index={i}
            // mousedown, so the box keeps focus
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(c);
            }}
            onMouseMove={() => i !== picked && onHover(i)}
            className={cn(
              "flex w-full min-w-0 items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-xs",
              i === picked && "bg-muted",
            )}
          >
            <span className="shrink-0 font-mono text-foreground">/{c.name}</span>
            {c.argumentHint && <span className="shrink-0 font-mono text-muted-foreground/70">{c.argumentHint}</span>}
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.description}</span>
          </button>
        ))}
        {loading && (
          <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Loading Claude's commands and skills…
          </div>
        )}
        {!loading && commands.length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">No matching commands.</div>}
      </div>
      <div className="border-t px-2.5 py-1 text-[10px] text-muted-foreground">↑↓ to choose · ↩ to run · Tab to add arguments · Esc to close</div>
    </div>
  );
}

/** Built-in commands' output may carry terminal colour codes. */
function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… (${(text.length - max).toLocaleString()} more characters)` : text;
}

/**
 * After a safeguards refusal Claude Code fell back to a model by its plain ID, and the gateway
 * refused it (412): offers the gateway's own name for that model, saved as the chat's model
 * (so it lasts across restarts).
 */
function FallbackModelOffer({ chat, plain, resend, onError }: { chat: Chat; plain: string; resend: string | null; onError: (m: string) => void }) {
  // The gateway's name for it: from its list (or gateways.json's, or Claude Code's settings);
  // else built from the chat's own model's prefix and checked with a one-token request.
  const [found, setFound] = useState<{ id: string | null; guessed: boolean; refused?: string } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let ids: string[] = [];
      try {
        const g = await daemon.gatewayModels();
        ids = [...g.models.map((m) => m.id), ...Object.values(g.mapping ?? {})];
      } catch {
        // no list: the chat's own model can still give the prefix
      }
      const id = gatewayIdFor(plain, ids);
      if (id) return !cancelled && setFound({ id, guessed: false });
      const guess = guessGatewayId(plain, ids, chat.model);
      if (!guess) return !cancelled && setFound({ id: null, guessed: false });
      const r = await daemon.checkModel(guess).catch(() => ({ ok: null as boolean | null }));
      if (cancelled) return;
      // Refused: say so (offering it would only fail the same way). Couldn't tell: offer it anyway.
      setFound(r.ok === false ? { id: null, guessed: true, refused: guess } : { id: guess, guessed: r.ok !== true });
    })();
    return () => {
      cancelled = true;
    };
    // The chat's model only matters for the first guess: not re-asked when it changes to the switch's result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plain]);
  if (!found || (found.id && chat.model === found.id)) return null;
  const { id, guessed, refused } = found;
  const name = modelName(plain);
  return (
    <div className="flex items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2.5 text-xs">
      <span className="min-w-0 flex-1">
        This chat was flagged, and its fallback model ({name}) isn't on your gateway under that name.{" "}
        {id
          ? guessed
            ? `Switch this chat to ${id}? That's ${name} under your gateway's naming (Kuroko couldn't check it's offered).`
            : `Switch this chat to ${name}?`
          : refused
            ? `Your gateway doesn't offer it as ${refused} either: pick another model below.`
            : `Your gateway doesn't list ${name} (${plain}) either: pick another model below.`}
        {id && resend ? " Your last message is sent again." : ""}
      </span>
      {id && (
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          title={id}
          onClick={() => {
            setBusy(true);
            daemon
              .setChatModel(chat.id, id)
              .then(() => (resend ? daemon.sendMessage(chat.id, resend, []) : undefined))
              .catch((err) => onError(errorText(err)))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? <Loader2 className="animate-spin" /> : null}
          Switch to {name}
          {resend ? " and resend" : ""}
        </Button>
      )}
    </div>
  );
}
