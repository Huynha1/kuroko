import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { keepDraft, recallDraft } from "@/lib/composerDrafts";
import { ImageTaskContext } from "@/components/chat/ReplyImage";
import { ImageViewer } from "@/components/chat/ImageViewer";
import { filesFromClipboard, PendingFiles, type PendingFile } from "@/components/chat/Attachments";
import { ArrowUp, Eye, FileText, Globe, MessagesSquare, Search, Square, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/components/chat/Markdown";
import { Reply, UserBubble } from "@/components/chat/ChatView";
import { ModelPicker, modelName } from "@/components/chat/ChatControls";
import { askSide, setSideModel, stopSide, useSideChat, type SideBlock } from "@/lib/sidePanel";
import { usePickerModels } from "@/lib/modelList";
import { daemon } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { Chat, ChatModel, Task } from "@/types";

const PLACEHOLDER = "Ask about this task… (⇧↩ for a new line, ⌘V to paste an image)";
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const TOOL_ICONS: Record<string, typeof Wrench> = { Read: FileText, Grep: Search, Glob: Search, WebFetch: Globe, WebSearch: Globe };

/** Claude Code's model list, fetched once for every side chat. */
let modelsCache: Promise<ChatModel[]> | null = null;
function useModels(): ChatModel[] | null {
  const [models, setModels] = useState<ChatModel[] | null>(null);
  useEffect(() => {
    modelsCache ??= daemon.claudeModels().catch((err) => {
      modelsCache = null;
      throw err;
    });
    let cancelled = false;
    modelsCache.then((m) => !cancelled && setModels(m)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return models;
}

/**
 * A side chat: quick questions about the task while its chats keep working. It
 * sees what the task's open chats are doing (sent with each question), can read
 * the task's files, and can't change anything. Nothing is saved.
 */
export function SideChat({
  id,
  task,
  chats,
  defaultModel,
  active,
  zoom = 1,
}: {
  /** ⌘+ / ⌘− while the side panel has focus. */
  zoom?: number;
  id: string;
  task: Task;
  /** The task's open chats: their recent messages go with each question. */
  chats: Chat[];
  /** Settings → Claude → Side chat. */
  defaultModel: string | null;
  active: boolean;
}) {
  const state = useSideChat(id);
  const model = state.model ?? defaultModel ?? "default";
  const models = useModels();
  const pickerModels = usePickerModels(models, model);
  const label = models?.find((m) => m.value === model)?.displayName ?? modelName(model);
  // What was left in the box when you went to another task (until a restart).
  const [draft, setDraft] = useState(() => recallDraft(`side:${id}`).text);
  useEffect(() => keepDraft(`side:${id}`, draft), [id, draft]);
  // Images pasted into the box: sent with the next question (kept only until then).
  const [images, setImages] = useState<PendingFile[]>([]);
  /** A pasted picture opened full size. */
  const [big, setBig] = useState<string | null>(null);
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const paste = async (list: FileList) => {
    const { files, skipped } = await filesFromClipboard(list);
    const ok = files.filter((f) => IMAGE_TYPES.includes(f.mediaType) && (f.size ?? 0) <= MAX_IMAGE_BYTES);
    const notes: string[] = [];
    if (files.length > ok.length || skipped.length) notes.push("Only PNG, JPEG, GIF or WebP images up to 5 MB can go to a side chat.");
    setImages((had) => {
      const room = Math.max(0, MAX_IMAGES - had.length);
      if (ok.length > room) notes.push(`Up to ${MAX_IMAGES} images at a time.`);
      return [...had, ...ok.slice(0, room)];
    });
    setPasteNote(notes.length ? notes.join(" ") : null);
  };
  const input = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  // Focus the box when the tab is shown (opening the panel with ⌘; lands here).
  useEffect(() => {
    if (active) requestAnimationFrame(() => input.current?.focus());
  }, [active]);
  const sizer = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = sizer.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Follow the answer while it streams, unless scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [state.messages, state.live]);

  const send = () => {
    const text = draft.trim();
    if ((!text && !images.length) || state.busy) return;
    setDraft("");
    const sent = images.flatMap((f) => (f.preview ? [f.preview] : []));
    setImages([]);
    setPasteNote(null);
    atBottom.current = true;
    void askSide(id, task.id, text, chats.map((c) => c.id), model === "default" ? null : model, sent);
  };

  const typing = { fontSize: 14 * zoom, lineHeight: `${20 * zoom}px`, padding: 6 * zoom, minHeight: 32 * zoom };
  const live = state.live.filter((b) => b.type === "text" && b.text);
  const thinking = state.busy && !live.length && state.messages[state.messages.length - 1]?.role === "user";
  const names = chats.map((c) => c.title ?? (c.tabKey === "main" ? "Main chat" : "Untitled chat"));

  return (
    <ImageTaskContext.Provider value={task.id}>
    <div className="flex h-full min-h-0 flex-col">
      {/* What it can see, so its answers make sense. */}
      <div
        className="flex shrink-0 items-center gap-1.5 border-b px-3 py-1.5 text-[11px] text-muted-foreground"
        title="With each question it's sent what's new in these chats (their messages and the tools they used). It can also read the task's files."
      >
        <Eye className="size-3 shrink-0" />
        <span className="shrink-0">Sees</span>
        <span className="min-w-0 truncate text-foreground/80" title={names.join("\n")}>
          {names.length === 0 ? "no chats yet" : names.length <= 3 ? names.join(" · ") : `${names.slice(0, 3).join(" · ")} +${names.length - 3} more`}
        </span>
      </div>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="chat-timeline min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {state.messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center duration-200 animate-in fade-in-0">
            <MessagesSquare className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">Ask about this task</p>
            <p className="max-w-72 text-xs leading-relaxed text-muted-foreground">
              Quick questions while the chats keep working. It knows what they're doing and can read the task's files, but
              can't change anything. Not saved: closing the tab ends it.
            </p>
          </div>
        ) : (
          // The same column, spacing and zoom as a chat's.
          <div className="mx-auto max-w-3xl px-6 py-6" style={zoom !== 1 ? { zoom } : undefined}>
          <div className="chat-items space-y-3">
            {state.messages.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="flex flex-col items-end gap-1.5 pt-2 duration-200 animate-in fade-in-0 slide-in-from-bottom-1">
                  {m.images?.length ? (
                    <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
                      {m.images.map((src, j) => (
                        <button key={j} type="button" onClick={() => setBig(src)} title="Click to see it full size" className="cursor-zoom-in">
                          <img src={src} alt="Pasted image" className="max-h-40 max-w-56 rounded-lg border object-contain" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {m.text && <UserBubble text={m.text}>{m.text}</UserBubble>}
                </div>
              ) : m.role === "assistant" ? (
                <Reply
                  key={i}
                  text={m.blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n\n")}
                  copyable={!(state.busy && i === state.messages.length - 1) && m.blocks.some((b) => b.type === "text")}
                >
                  {m.blocks.map((b, j) => (
                    <Block key={j} block={b} root={task.folderPath} />
                  ))}
                </Reply>
              ) : (
                <p key={i} className={cn("text-center text-xs", m.error ? "text-red-400" : "text-muted-foreground")}>
                  {m.text}
                </p>
              ),
            )}
            {live.map((b) => (
              <Markdown key={b.index} text={b.text} />
            ))}
            {thinking && (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground duration-200 animate-in fade-in-0">
                <span className="shimmer-text">Thinking…</span>
              </div>
            )}
          </div>
          </div>
        )}
      </div>

      {/* The message box, like a chat's (zoomed with it; the textarea scales its text instead, see ChatView). */}
      <div className="shrink-0 border-t px-3 pt-3 pb-3" style={zoom !== 1 ? { zoom } : undefined}>
        <div className="relative mx-auto max-w-3xl rounded-xl border border-input bg-transparent transition-colors focus-within:border-sky-500/70 dark:bg-input/30">
          <PendingFiles files={images} onRemove={(fid) => setImages((had) => had.filter((f) => f.id !== fid))} />
          {pasteNote && <p className="px-3 pt-2 text-[11px] text-amber-400">{pasteNote}</p>}
          <div className="flex px-1.5 pt-1.5">
            <div
              ref={sizer}
              className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] overflow-hidden *:col-start-1 *:row-start-1"
              style={{ zoom: 1 / zoom, maxHeight: 240 * zoom }}
            >
              {/* The hidden copy that gives the box its height. Rebuilt when the width changes:
                  the panel stays mounted at zero width while closed, and WebKit keeps the
                  height measured then (every letter on its own line) once it opens. */}
              <div key={width} aria-hidden className="invisible whitespace-pre-wrap [overflow-wrap:anywhere]" style={typing}>
                {(draft || PLACEHOLDER) + " "}
              </div>
              <textarea
                ref={input}
                value={draft}
                rows={1}
                onChange={(e) => setDraft(e.target.value)}
                onPaste={(e) => {
                  // A screenshot or copied image: added above the box (text still pastes as text).
                  if (!e.clipboardData.files.length) return;
                  e.preventDefault();
                  void paste(e.clipboardData.files);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  } else if (e.key === "Escape" && state.busy) {
                    e.preventDefault();
                    stopSide(id);
                  }
                }}
                placeholder={PLACEHOLDER}
                style={typing}
                className="block h-full w-full min-w-0 resize-none overflow-x-hidden overflow-y-auto bg-transparent [overflow-wrap:anywhere] outline-none placeholder:text-muted-foreground"
              />
            </div>
          </div>
          <div className="flex items-center gap-1 px-1.5 pb-1.5">
            <span className="px-1.5 text-[11px] text-muted-foreground/80">Read-only · not saved</span>
            <div className="ml-auto min-w-0 text-xs">
              <ModelPicker
                noEffort
                models={pickerModels}
                loading={!models}
                onOpen={() => {}}
                model={model}
                modelLabel={label}
                effort={null}
                currentEfforts={[]}
                onPickModel={(v) => setSideModel(id, v)}
                onPickEffort={() => {}}
              />
            </div>
            {state.busy ? (
              <Button
                size="icon"
                className="size-7.5 shrink-0 rounded-full bg-red-500 text-white duration-150 animate-in fade-in-0 zoom-in-75 hover:bg-red-400"
                onClick={() => stopSide(id)}
                title="Stop (Esc)"
              >
                <Square className="size-3 fill-current" />
              </Button>
            ) : (
              <Button
                size="icon"
                className="size-7.5 shrink-0 rounded-full transition-[background-color,color,opacity,transform] duration-200 ease-out animate-in fade-in-0 zoom-in-75 active:scale-90 disabled:scale-95"
                onClick={send}
                disabled={!draft.trim() && !images.length}
                title="Send (↩)"
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
          </div>
        </div>
      </div>
      {big && <ImageViewer url={big} label="Pasted image" onClose={() => setBig(null)} />}
    </div>
    </ImageTaskContext.Provider>
  );
}

/** Part of an answer: text, or a tool it used (shown like a chat's tool cards, compact). */
function Block({ block, root }: { block: SideBlock; root: string }) {
  if (block.type === "text") return <Markdown text={block.text} />;
  const Icon = TOOL_ICONS[block.name] ?? Wrench;
  const target = block.target.startsWith(root + "/") ? block.target.slice(root.length + 1) : block.target;
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-muted/20 px-3 py-1.5 text-xs duration-200 animate-in fade-in-0">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-medium">{block.name}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">{target}</span>
    </div>
  );
}

