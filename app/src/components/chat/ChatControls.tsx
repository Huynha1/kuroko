import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, FoldVertical, Loader2, MessageSquarePlus, Settings2, SquareTerminal, Star, Zap } from "lucide-react";
import { pickPrompt, promptFor, useQuickPrompts } from "@/lib/quickPrompts";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import { modelLabel, usePickerModels } from "@/lib/modelList";
import { usageWithPickedWindow } from "@/lib/contextWindows";
import { useStatusLine } from "@/lib/statusLine";
import type { Chat, ChatMode, ChatModel, Effort } from "@/types";

/** The modes in Claude's order, with what each means. */
export const MODES: { value: ChatMode; label: string; description: string }[] = [
  { value: "auto", label: "Auto", description: "Claude handles permission decisions" },
  { value: "default", label: "Manual", description: "Always ask before making changes" },
  { value: "acceptEdits", label: "Accept edits", description: "Automatically accept all file edits" },
  { value: "plan", label: "Plan", description: "Create a plan before making changes" },
];

export const EFFORT_LABELS: Record<Effort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/**
 * A model's name for labels: yours (Settings → Models), else "claude-opus-5-5" →
 * "Opus 5.5", "claude-haiku-4-5-20251001" → "Haiku 4.5", the same inside a gateway's
 * ID, aliases capitalised, and any other ID as it is.
 */
export function modelName(id: string): string {
  const yours = modelLabel(id);
  if (yours !== id) return yours;
  // Also inside a gateway's ID ("@bedrock-eus2/us.anthropic.claude-opus-5-5[1m]" → "Opus 5.5 (1M)").
  const m = /(?:^|[./])claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?![\d])/.exec(id);
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (m) return `${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ""}${/\[1m\]/i.test(id) ? " (1M)" : ""}`;
  return cap(id);
}

/**
 * Model, effort and permission mode for a chat, under the message box (like
 * Claude's desktop app). The lists come from Claude Code when first opened.
 * Mode switches straight away; model and effort apply from the next reply.
 */
export function ChatControls({
  chat,
  activeModel,
  onOpenInTerminal,
  onContinue,
  onRunPrompt,
  handingOff = false,
  onError,
}: {
  chat: Chat;
  /** Sends a saved prompt (Settings → Prompts) as a message in this chat. */
  onRunPrompt?: (text: string) => void;
  /** Continue the chat in Claude Code in a terminal tab. */
  onOpenInTerminal?: () => void;
  /** Continue in a new chat, from a handoff note (one chat per task: it takes this one's place). */
  onContinue?: () => void;
  /** The handoff note is being written. */
  handingOff?: boolean;
  /** The model the session reported it's running (from its start message), if known. */
  activeModel: string | null;
  onError: (m: string) => void;
}) {
  const [models, setModels] = useState<ChatModel[] | null>(null);
  const loading = useRef(false);
  const loadModels = () => {
    if (models || loading.current) return;
    loading.current = true;
    daemon
      .chatModels(chat.id)
      .then(setModels)
      .catch((err) => onError(errorText(err)))
      .finally(() => (loading.current = false));
  };
  useEffect(() => setModels(null), [chat.id]);
  // Only the models ticked in Settings, plus this chat's own.
  const pickerModels = usePickerModels(models, chat.model ?? "default");

  const fail = (err: unknown) => onError(errorText(err));
  // Custom models (Settings → Claude → Models) are only in the picker's list.
  const current = [...(pickerModels ?? []), ...(models ?? [])].find((m) => m.value === (chat.model ?? "default"));
  const modelLabel = chat.model
    ? (current?.displayName ?? modelName(chat.model))
    : activeModel
      ? modelName(activeModel)
      : (models?.[0]?.description.split(" · ")[0] ?? "Default model");
  // A model without effort levels (e.g. Haiku) shows no effort control.
  const efforts = current?.efforts ?? models?.[0]?.efforts;
  const mode = MODES.find((m) => m.value === chat.permissionMode) ?? MODES[1];

  return (
    <div className="flex items-center justify-end gap-0.5 text-xs">
      <div className="mr-auto flex items-center gap-0.5">
      {onOpenInTerminal && (
        <button
          onClick={onOpenInTerminal}
          disabled={!chat.sessionId || ["running", "needs_approval", "queued"].includes(chat.status)}
          title={chat.sessionId ? "Open in terminal: continue this chat in Claude Code (/terminal)" : "Open in terminal (after the first message)"}
          aria-label="Open in terminal"
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          <SquareTerminal className="size-3.5" />
        </button>
      )}
      {onContinue && (
        <button
          onClick={onContinue}
          disabled={handingOff || !chat.sessionId || ["running", "needs_approval", "queued"].includes(chat.status)}
          title={
            chat.sessionId
              ? "Continue in a new chat: Claude writes a handoff (goal, decisions, what's left, changed files) for you to check, and this chat moves to Previous chats (/handoff)"
              : "Continue in a new chat (after the first message)"
          }
          aria-label="Continue in a new chat"
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          {handingOff ? <Loader2 className="size-3.5 animate-spin text-sky-400" /> : <MessageSquarePlus className="size-3.5" />}
        </button>
      )}
      {onRunPrompt && <PromptButton chat={chat} onRun={onRunPrompt} />}
      <CompactButton chat={chat} onError={onError} />
      </div>
      <ModelPicker
        models={pickerModels}
        loading={!models}
        onOpen={loadModels}
        model={chat.model ?? "default"}
        modelLabel={modelLabel}
        runningId={!chat.model ? activeModel : null}
        effort={chat.effort}
        currentEfforts={efforts}
        onPickModel={(v) => void daemon.setChatModel(chat.id, v === "default" ? null : v).catch(fail)}
        onPickEffort={(e) => void daemon.setChatEffort(chat.id, e).catch(fail)}
      />
      <Picker
        title="Mode"
        trigger={mode.label}
        // A mode other than Manual shows in colour (like Claude Code's mode line), not as a
        // filled chip: that looked like a button stuck pressed.
        triggerClassName={cn(
          chat.permissionMode === "acceptEdits" && "text-violet-300 hover:text-violet-200",
          chat.permissionMode === "plan" && "text-sky-300 hover:text-sky-200",
          chat.permissionMode === "auto" && "text-amber-300 hover:text-amber-200",
        )}
        onOpen={loadModels}
        options={MODES.map((m) => ({
          value: m.value,
          label: m.label,
          description: m.description,
          disabled: m.value === "auto" && current ? !current.supportsAutoMode : false,
        }))}
        value={chat.permissionMode}
        numbered
        footer="⇧Tab in the message box cycles modes"
        onPick={(v) => void daemon.setChatMode(chat.id, v as ChatMode).catch(fail)}
      />
    </div>
  );
}

interface Option {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

function Picker({
  title,
  trigger,
  triggerClassName,
  options,
  value,
  onPick,
  onOpen,
  loading,
  numbered,
  footer,
}: {
  title: string;
  trigger: ReactNode;
  triggerClassName?: string;
  options: Option[];
  value: string;
  onPick: (value: string) => void;
  onOpen?: () => void;
  loading?: boolean;
  /** Number the rows; pressing 1–9 picks one. */
  numbered?: boolean;
  footer?: string;
}) {
  const [open, setOpen] = useState(false);
  const pick = (o: Option) => {
    if (o.disabled) return;
    setOpen(false);
    if (o.value !== value) onPick(o.value);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) onOpen?.();
      }}
    >
      <PopoverTrigger asChild>
        <button
          title={title}
          className={cn(
            "flex h-6 items-center gap-1 rounded-md px-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground",
            triggerClassName,
          )}
        >
          {trigger}
          <ChevronDown className="size-3 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="w-72 gap-0 p-1"
        onKeyDown={(e) => {
          const n = Number(e.key);
          if (numbered && n >= 1 && n <= options.length) {
            e.preventDefault();
            pick(options[n - 1]);
          }
        }}
      >
        <div className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">{title}</div>
        <div className="max-h-80 overflow-y-auto">
          {options.map((o, i) => (
            <button
              key={o.value || "default"}
              disabled={o.disabled}
              onClick={() => pick(o)}
              // Keyboard focus shows as the same soft highlight as hover: the browser's own outline
              // was clipped by the scrolling list and drew a lopsided ring.
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-1 focus-visible:ring-sky-500/40 focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-40"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm">{o.label}</span>
                {o.description && <span className="block text-xs text-muted-foreground">{o.description}</span>}
              </span>
              {o.value === value && <Check className="mt-0.5 size-4 shrink-0 text-sky-400" />}
              {numbered && <span className="mt-0.5 w-3 shrink-0 text-right text-xs text-muted-foreground">{i + 1}</span>}
            </button>
          ))}
          {loading && options.length === 0 && (
            <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Loading…
            </div>
          )}
        </div>
        {footer && <div className="mt-1 border-t px-2 pt-1.5 pb-0.5 text-[10px] text-muted-foreground">{footer}</div>}
      </PopoverContent>
    </Popover>
  );
}

/** A small Claude mark for the model picker (a generic eight-ray spark in Claude's orange). */
export function ClaudeMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-3.5 shrink-0", className)} aria-hidden>
      <g stroke="#D97757" strokeWidth="2.6" strokeLinecap="round">
        {[0, 45, 90, 135].map((a) => (
          <line key={a} x1="12" y1="2.5" x2="12" y2="21.5" transform={`rotate(${a} 12 12)`} />
        ))}
      </g>
    </svg>
  );
}

/**
 * Model and reasoning effort in one picker (like T3 Code): models on the left
 * (searchable, ⌘1–⌘9), the chosen model's effort levels on the right. Picking a
 * model keeps it open so the effort can follow; picking an effort closes it.
 */
export function ModelPicker({
  noEffort,
  models,
  loading,
  onOpen,
  model,
  modelLabel,
  runningId,
  effort,
  currentEfforts,
  onPickModel,
  onPickEffort,
}: {
  /** Models only, no reasoning column (e.g. the side chat). */
  noEffort?: boolean;
  models: (ChatModel & { favorite?: boolean })[] | null;
  loading: boolean;
  onOpen: () => void;
  model: string;
  modelLabel: string;
  /** On Default: the model's full ID as it's running (a gateway's), for the tooltip. */
  runningId?: string | null;
  effort: Effort | null;
  /** The chosen model's effort levels (empty: it has none, e.g. Haiku). */
  currentEfforts: string[] | undefined;
  onPickModel: (value: string) => void;
  onPickEffort: (effort: Effort | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const hasFavorites = !!models?.some((m) => m.favorite);
  // Favourites or every model switched on (Settings → Claude → Models); opens on favourites if there are any.
  const [tab, setTab] = useState<"favorites" | "all">("all");
  // The first open loads the models: once they arrive, go to favourites if there are
  // any, unless a tab was already clicked.
  const tabPicked = useRef(false);
  useEffect(() => {
    if (open && !tabPicked.current) setTab(hasFavorites ? "favorites" : "all");
  }, [open, hasFavorites]);
  const q = filter.trim().toLowerCase();
  const shown = (models ?? [])
    .filter((m) => tab === "all" || m.favorite)
    .filter((m) => !q || m.displayName.toLowerCase().includes(q) || m.value.toLowerCase().includes(q));
  const efforts = (currentEfforts ?? []) as Effort[];
  const row =
    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-1 focus-visible:ring-sky-500/40 focus-visible:ring-inset";
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setFilter("");
        if (o) {
          onOpen();
          tabPicked.current = false;
          setTab(hasFavorites ? "favorites" : "all");
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          title={runningId && runningId !== modelLabel ? `Model and reasoning effort\nRunning ${runningId}` : "Model and reasoning effort"}
          className="flex h-6 min-w-0 items-center gap-1.5 rounded-md px-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground"
        >
          <ClaudeMark />
          <span className="truncate">{modelLabel}</span>
          {effort && <span className="text-muted-foreground/70">{EFFORT_LABELS[effort]}</span>}
          <ChevronDown className="size-3 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className={cn("flex max-w-[calc(100vw-2rem)] flex-row items-stretch gap-0 p-0", noEffort ? "w-80" : "w-[32rem]")}
        // Focus the search box, not the first model (which showed a focus ring as if picked).
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          search.current?.focus();
        }}
        onKeyDown={(e) => {
          const n = Number(e.key);
          if (e.metaKey && n >= 1 && n <= 9 && shown[n - 1]) {
            e.preventDefault();
            if (shown[n - 1].value !== model) onPickModel(shown[n - 1].value);
          }
        }}
      >
        {/* Favourites or all, like T3 Code's rail. */}
        <div className="flex w-10 shrink-0 flex-col items-center gap-1 border-r py-2">
          {(
            [
              ["favorites", "Favourites", <Star key="s" className={cn("size-4", tab === "favorites" && "fill-amber-400 text-amber-400")} />],
              ["all", "All models switched on", <ClaudeMark key="c" className="size-4" />],
            ] as const
          ).map(([id, title, icon]) => (
            <button
              key={id}
              title={title}
              onClick={() => {
                tabPicked.current = true;
                setTab(id);
              }}
              className={cn(
                "relative flex size-8 items-center justify-center rounded-md transition-colors hover:bg-muted",
                tab === id && "bg-muted",
              )}
            >
              {icon}
            </button>
          ))}
        </div>
        <div className={cn("flex min-w-0 flex-1 flex-col", !noEffort && "border-r")}>
          <div className="flex h-10 items-center border-b px-2">
            <input
              ref={search}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search models…"
              className="h-7 w-full bg-transparent px-1 text-sm outline-none"
            />
          </div>
          <div className="max-h-72 overflow-y-auto p-1">
            {loading && !models && (
              <div className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Loading…
              </div>
            )}
            {shown.map((m, i) => (
              <button key={m.value} onClick={() => m.value !== model && onPickModel(m.value)} title={m.description} className={row}>
                <span className="min-w-0 flex-1 truncate">{m.displayName}</span>
                {m.value === model && <Check className="size-4 shrink-0 text-sky-400" />}
                {m.favorite && tab === "all" && <Star className="size-3 shrink-0 fill-amber-400 text-amber-400" />}
                {i < 9 && <kbd className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">⌘{i + 1}</kbd>}
              </button>
            ))}
            {models && shown.length === 0 && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {q ? (
                  "No models match."
                ) : (
                  <>
                    No favourites yet.{" "}
                    <button
                      onClick={() => {
                        setOpen(false);
                        openModelSettings();
                      }}
                      className="text-foreground underline-offset-2 hover:underline"
                    >
                      Star models in Settings
                    </button>
                  </>
                )}
              </p>
            )}
          </div>
          {/* Not under the empty favourites message, which already points there. */}
          {!(models && shown.length === 0 && !q) && (
            <button
              onClick={() => {
                setOpen(false);
                openModelSettings();
              }}
              className="mt-auto flex items-center gap-1 border-t px-3 py-1.5 text-left text-[10px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
            >
              <Settings2 className="size-3" /> Choose which models show here
              <ChevronRight className="ml-auto size-3" />
            </button>
          )}
        </div>
        {!noEffort && <div className="flex w-44 shrink-0 flex-col">
          <div className="flex h-10 items-center gap-1.5 border-b px-3 text-xs text-muted-foreground">
            <span className="shrink-0">Reasoning</span>
            <span className="truncate text-foreground/80">{modelLabel}</span>
          </div>
          <div className="p-1">
            {efforts.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">{loading ? "Loading…" : "This model has no effort levels."}</p>
            ) : (
              [null, ...efforts].map((e) => (
                <button
                  key={e ?? "default"}
                  onClick={() => {
                    setOpen(false);
                    if (e !== effort) onPickEffort(e);
                  }}
                  className={row}
                >
                  <span className="flex-1">{e ? EFFORT_LABELS[e] : "Default"}</span>
                  {e === effort && <Check className="size-4 shrink-0 text-sky-400" />}
                </button>
              ))
            )}
          </div>
        </div>}
      </PopoverContent>
    </Popover>
  );
}

/** Settings → Models. */
function openModelSettings() {
  window.dispatchEvent(new CustomEvent("ao:settings", { detail: "models" }));
}

/**
 * Compact: tells Claude to compact the conversation now (/compact), before Claude Code does it
 * itself near the limit. Shown once the context is as full as Settings → Status line says
 * (64% by default), with how full it is.
 */
function CompactButton({ chat, onError }: { chat: Chat; onError: (m: string) => void }) {
  const { compactButtonAt } = useStatusLine();
  const [sent, setSent] = useState(false);
  const u = usageWithPickedWindow(chat);
  // Each reply's figures are new: the button can be pressed again.
  useEffect(() => setSent(false), [u?.at]);
  const pct = u?.contextTokens != null && u.contextWindow ? Math.min(100, (u.contextTokens / u.contextWindow) * 100) : null;
  if (!chat.sessionId || compactButtonAt > 100 || (compactButtonAt > 0 && (pct == null || pct < compactButtonAt))) return null;
  const busy = ["running", "needs_approval", "queued"].includes(chat.status);
  return (
    <button
      onClick={() => {
        setSent(true);
        void daemon.sendMessage(chat.id, "/compact").catch((err) => {
          setSent(false);
          onError(errorText(err));
        });
      }}
      disabled={sent || busy}
      title={`Compact the conversation now (/compact): Claude summarises it to free up context${pct != null ? ` (${Math.round(pct)}% full)` : ""}`}
      className="flex h-6 items-center gap-1 rounded-md px-1.5 text-muted-foreground transition-colors duration-200 animate-in fade-in-0 hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
    >
      {sent ? <Loader2 className="size-3.5 animate-spin text-sky-400" /> : <FoldVertical className="size-3.5" />}
      {/* The word only where there's room: the model's name comes first. */}
      <span className="hidden @lg:inline">Compact</span>
      {pct != null && <span className="hidden text-muted-foreground/70 tabular-nums @sm:inline">{Math.round(pct)}%</span>}
    </button>
  );
}

/**
 * Sends this chat's saved prompt in one click ("Start dev app", "Address PR comments"). The
 * arrow beside it picks which prompt; with none picked yet, the button opens that list.
 */
function PromptButton({ chat, onRun }: { chat: Chat; onRun: (text: string) => void }) {
  const store = useQuickPrompts();
  const picked = promptFor(chat.id, store);
  const [open, setOpen] = useState(false);
  const editPrompts = () => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent("ao:settings", { detail: "prompts" }));
  };
  const button = "flex h-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="flex items-center">
        <button
          onClick={() => (picked ? onRun(picked.text) : setOpen(true))}
          title={picked ? `Send "${picked.name}"` : "Send a saved prompt: pick one for this chat"}
          aria-label={picked ? `Send ${picked.name}` : "Pick a saved prompt"}
          className={cn(button, "gap-1 px-1.5", picked && "text-amber-300/90 hover:text-amber-200")}
        >
          <Zap className="size-3.5" />
          {picked && <span className="max-w-28 truncate">{picked.name}</span>}
        </button>
        <PopoverTrigger asChild>
          <button title="Pick this chat's prompt" aria-label="Pick this chat's prompt" className={cn(button, "w-4")}>
            <ChevronDown className="size-3" />
          </button>
        </PopoverTrigger>
      </div>
      <PopoverContent align="start" side="top" className="w-64 gap-0 p-1 text-xs">
        <div className="px-2 pt-1 pb-1.5 text-[11px] text-muted-foreground">This chat's button sends</div>
        {store.prompts.length === 0 && <div className="px-2 py-1.5 text-muted-foreground">No saved prompts yet.</div>}
        {store.prompts.map((p) => (
          <button
            key={p.id}
            onClick={() => {
              pickPrompt(chat.id, p.id);
              setOpen(false);
            }}
            title={p.text}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted"
          >
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            {picked?.id === p.id && <Check className="size-3.5 shrink-0" />}
          </button>
        ))}
        <div className="-mx-1 my-1 border-t" />
        {picked && (
          <button
            onClick={() => {
              pickPrompt(chat.id, null);
              setOpen(false);
            }}
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            None
          </button>
        )}
        <button onClick={editPrompts} className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-muted-foreground hover:bg-muted hover:text-foreground">
          <Settings2 className="size-3.5" /> Edit prompts…
        </button>
      </PopoverContent>
    </Popover>
  );
}
