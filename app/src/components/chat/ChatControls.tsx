import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { Chat, ChatMode, ChatModel, Effort } from "@/types";

/** The modes in Claude's order, with what each means. */
export const MODES: { value: ChatMode; label: string; description: string }[] = [
  { value: "auto", label: "Auto", description: "Claude handles permission decisions" },
  { value: "default", label: "Manual", description: "Always ask before making changes" },
  { value: "acceptEdits", label: "Accept edits", description: "Automatically accept all file edits" },
  { value: "plan", label: "Plan", description: "Create a plan before making changes" },
];

const EFFORT_LABELS: Record<Effort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/** "claude-opus-5-5" → "Opus 5.5"; "claude-haiku-4-5-20251001" → "Haiku 4.5"; aliases capitalised. */
export function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?/.exec(id);
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (m) return `${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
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
  onError,
}: {
  chat: Chat;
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

  const fail = (err: unknown) => onError(errorText(err));
  const current = models?.find((m) => m.value === (chat.model ?? "default"));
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
      <Picker
        title="Model"
        trigger={modelLabel}
        onOpen={loadModels}
        loading={!models}
        options={(models ?? []).map((m) => ({ value: m.value, label: m.displayName, description: m.description }))}
        value={chat.model ?? "default"}
        onPick={(v) => void daemon.setChatModel(chat.id, v === "default" ? null : v).catch(fail)}
      />
      {(!efforts || efforts.length > 0) && (
        <Picker
          title="Effort"
          trigger={chat.effort ? EFFORT_LABELS[chat.effort] : "Default effort"}
          onOpen={loadModels}
          loading={!models}
          options={[
            { value: "", label: "Default", description: "The model's own default" },
            ...(efforts ?? []).map((e) => ({ value: e, label: EFFORT_LABELS[e] })),
          ]}
          value={chat.effort ?? ""}
          onPick={(v) => void daemon.setChatEffort(chat.id, (v || null) as Effort | null).catch(fail)}
        />
      )}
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
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-40"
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
