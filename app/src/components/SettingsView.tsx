import { Fragment, useEffect, useState, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { homeDir, join } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowDown, ArrowLeft, ArrowUp, Bot, FolderOpen, Gauge, Info, Keyboard, Palette, RotateCcw, Search, Settings } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DEFAULT_STATUS_LINE,
  SEGMENTS,
  resetStatusLine,
  setStatusLine,
  useStatusLine,
  type ContextFormat,
  type CostFormat,
  type SegmentId,
  GAUGE_SEGMENTS,
  type GaugeStyle,
} from "@/lib/statusLine";
import { cn } from "@/lib/utils";
import { daemon, errorText } from "@/lib/daemon";
import type { AgentSettings } from "@/types";
import type { Connection } from "@/hooks/useDaemonState";

type Section = "shortcuts" | "appearance" | "statusline" | "claude" | "about";

const SECTIONS: { id: Section; label: string; icon: typeof Keyboard }[] = [
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "statusline", label: "Status line", icon: Gauge },
  { id: "claude", label: "Claude & providers", icon: Bot },
  { id: "about", label: "About", icon: Info },
];

/** Every shortcut in the app, grouped. Keep in sync with the handlers (App.tsx, TaskWorkspace.tsx, browser.rs). */
const SHORTCUTS: { group: string; items: [keys: string, what: string][] }[] = [
  {
    group: "General",
    items: [
      ["⌘N", "New task"],
      ["⌘T", "New chat (when no task is open)"],
      ["⌘F", "Search tasks and repos"],
      ["⌘B", "Hide or show the sidebar"],
      ["⌘,", "Settings"],
      ["⌘/", "This shortcut guide"],
      ["⌘⇧R", "Reload the app's interface (agents keep running)"],
      ["⌘Q", "Quit"],
    ],
  },
  {
    group: "Tabs",
    items: [
      ["⌘T", "New tab like the focused one (chat, terminal or browser)"],
      ["⌘W", "Close the tab (the main chat can't be closed)"],
      ["⌘⇧T", "Reopen the chat closed last (with its history)"],
      ["⌘1 … ⌘8", "Go to that tab in the focused pane"],
      ["⌘9", "Go to the last tab"],
      ["⌘⇧[  ⌘⇧]", "Previous / next tab"],
    ],
  },
  {
    group: "Panes",
    items: [
      ["⌘⌥ ← → ↑ ↓", "Focus the pane in that direction"],
      ["⌘D", "Split right (new tab like the focused one)"],
      ["⌘⇧D", "Split down"],
      ["⌘⇧↩", "Maximize or restore the pane"],
      ["⌘J", "Hide or show terminals (opens one at the bottom if there's none)"],
      ["⌘+  ⌘−", "Zoom the focused tab in or out (chat, terminal or web page)"],
      ["⌘0", "Reset the zoom to 100%"],
    ],
  },
  {
    group: "Chat",
    items: [
      ["↩", "Send (while Claude works: queue a follow-up)"],
      ["⇧↩", "New line"],
      ["/", "Commands and skills"],
      ["⇧Tab", "Cycle the mode: Auto, Manual, Accept edits, Plan"],
      ["Esc", "Stop Claude (in an empty message box)"],
      ["Double-click", "On a chat tab: rename it"],
    ],
  },
  {
    group: "Browser tabs",
    items: [
      ["⌘⇧B", "New browser tab"],
      ["⌘L", "Go to the address bar"],
      ["⌘R", "Reload the page"],
    ],
  },
  {
    group: "Mouse",
    items: [
      ["Right-click", "Actions for a task, project heading or repo"],
      ["⌥-click", "In the project filter: show only that project"],
    ],
  },
  {
    group: "Dialogs and fields",
    items: [
      ["↩", "Confirm"],
      ["Esc", "Cancel, clear the search, or leave settings"],
    ],
  },
];

/** The settings page. The first version: the shortcut guide and app info; agent settings come with Phase 4. */
export function SettingsView({
  connection,
  agentSettings,
  section: requested,
  closing,
  onBack,
}: {
  connection: Connection;
  agentSettings: AgentSettings;
  section?: string;
  /** Playing the closing animation. */
  closing?: boolean;
  /** Back to where you were before opening settings. */
  onBack: () => void;
}) {
  const [section, setSection] = useState<Section>("shortcuts");
  // Help → Keyboard Shortcuts (or another link) can ask for a section.
  useEffect(() => {
    if (requested && SECTIONS.some((s) => s.id === requested)) setSection(requested as Section);
  }, [requested]);

  // Esc leaves settings, unless it's clearing a field (e.g. the shortcut search).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      const el = document.activeElement as HTMLInputElement | null;
      if (el?.tagName === "INPUT" && el.value) return;
      onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  const current = SECTIONS.find((x) => x.id === section)!;
  return (
    // Covers the whole window (like Linear or VS Code); the left column takes the sidebar's place.
    // data-covers-app: browser views (native, drawn above the page) hide while this is up.
    <div
      data-covers-app
      className={cn(
        "absolute inset-0 z-40 flex bg-background",
        closing
          ? "duration-150 ease-in animate-out fade-out-0 fill-mode-forwards"
          : "duration-200 ease-out animate-in fade-in-0",
      )}
    >
      <aside
        className={cn(
          "flex w-60 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground",
          !closing && "duration-200 ease-out animate-in slide-in-from-left-4",
        )}
      >
        <div className="flex h-11 shrink-0 items-center border-b px-2">
          <button
            onClick={onBack}
            title="Back (Esc)"
            className="flex h-7 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            Back to app
          </button>
        </div>
        <div className="flex items-center gap-2 px-4 pt-4 pb-2 text-xs font-semibold text-muted-foreground">
          <Settings className="size-3.5" /> Settings
        </div>
        <nav className="space-y-0.5 px-2">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setSection(id)}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-sidebar-accent",
                section === id ? "bg-sidebar-accent font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              <Icon className="size-4 shrink-0" />
              {label}
            </button>
          ))}
        </nav>
      </aside>
      <div className={cn("flex min-w-0 flex-1 flex-col", !closing && "duration-200 ease-out animate-in slide-in-from-bottom-2")}>
        <header className="flex h-11 shrink-0 items-center border-b px-6 text-sm font-medium">{current.label}</header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-2xl p-6 pb-16">
            {section === "shortcuts" && <ShortcutGuide />}
            {section === "appearance" && <AppearanceSection />}
            {section === "statusline" && <StatusLineSection />}
            {section === "claude" && <ClaudeSection agentSettings={agentSettings} />}
            {section === "about" && <AboutSection connection={connection} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The section's name is in the page header, so only its description shows here. */
function SectionTitle({ description }: { title: string; description?: string }) {
  return description ? <p className="mb-4 text-sm text-muted-foreground">{description}</p> : null;
}

function ShortcutGuide() {
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const groups = SHORTCUTS.map((g) => ({
    ...g,
    items: g.items.filter(([k, w]) => !q || w.toLowerCase().includes(q) || k.toLowerCase().includes(q)),
  })).filter((g) => g.items.length);

  return (
    <>
      <SectionTitle
        title="Keyboard shortcuts"
        description="They work everywhere in the app, including while a terminal or a web page has focus."
      />
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          autoFocus
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Find a shortcut…"
          className="h-8 w-full rounded-md border border-input bg-transparent pr-2 pl-8 text-sm outline-none transition-colors focus:border-sky-500/70 dark:bg-input/30"
        />
      </div>
      <div className="space-y-5">
        {groups.map((g) => (
          <section key={g.group}>
            <h3 className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">{g.group}</h3>
            <div className="divide-y rounded-lg border">
              {g.items.map(([keys, what]) => (
                <div key={keys + what} className="flex items-center gap-4 px-3 py-2 text-sm">
                  <span className="flex-1">{what}</span>
                  <Keys combo={keys} />
                </div>
              ))}
            </div>
          </section>
        ))}
        {groups.length === 0 && <p className="text-sm text-muted-foreground">No shortcuts match.</p>}
      </div>
    </>
  );
}

/** "⌘⇧[  ⌘⇧]" → key caps; words like "Right-click" stay as one cap. */
function Keys({ combo }: { combo: string }) {
  return (
    <span className="flex shrink-0 flex-wrap justify-end gap-1">
      {combo.split(/\s{2,}| … /).map((part, i, all) => (
        <span key={i} className="flex items-center gap-1">
          <kbd className="rounded border border-b-2 bg-muted/50 px-1.5 py-0.5 font-sans text-xs text-foreground">{part}</kbd>
          {i < all.length - 1 && combo.includes(" … ") && <span className="text-xs text-muted-foreground">to</span>}
        </span>
      ))}
    </span>
  );
}

function AppearanceSection() {
  return (
    <>
      <SectionTitle title="Appearance" />
      <div className="divide-y rounded-lg border text-sm">
        <Row label="Theme" value="Dark" note="A light theme and following the system theme come later." />
        <Row
          label="Animations"
          value="On"
          note="Short, and never in your way. They turn off when macOS Reduce Motion is on (System Settings → Accessibility → Display)."
        />
      </div>
    </>
  );
}

/** Where conversations compact: Claude Code's default (near the model's full window) or sooner. */
const COMPACT_OPTIONS: [string, string][] = [
  ["default", "Default"],
  ["500000", "500k"],
  ["300000", "300k"],
  ["200000", "200k"],
  ["120000", "120k"],
];

function ClaudeSection({ agentSettings }: { agentSettings: AgentSettings }) {
  const [error, setError] = useState<string | null>(null);
  const compact = agentSettings.compactAt === null ? "default" : String(agentSettings.compactAt);
  return (
    <>
      <SectionTitle title="Claude & providers" description="How agents run in every chat." />
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Saving tokens</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <ChoiceRow<string>
          label="Compact chats at"
          value={COMPACT_OPTIONS.some(([v]) => v === compact) ? compact : "default"}
          options={COMPACT_OPTIONS}
          onChange={(v) => {
            setError(null);
            void daemon
              .setAgentSettings({ compactAt: v === "default" ? null : Number(v) })
              .catch((err) => setError(errorText(err)));
          }}
        />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          Every reply re-reads the whole conversation, so a long chat uses more of your plan with each message. Opus has a
          1M-token window and by default compacts only near 970k. Compacting sooner (Claude summarises the conversation and
          carries on from the summary) keeps each message cheaper, at the cost of detail from earlier in the chat. Measured
          2026-11-27: Claude Code's own setup is only about 15k tokens, so the conversation itself is what fills the context.
          Chats pick up a change once they're idle.
          {error && <span className="mt-1 block text-red-400">{error}</span>}
        </p>
      </div>
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Coming later</h3>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
        <li>Claude login status, default model and permission mode</li>
        <li>Which skills, plugins and MCP servers agents load</li>
        <li>Portkey gateway, with the key kept in the macOS Keychain; a provider per project</li>
        <li>Usage per day, task and project; how many agents may run at once</li>
      </ul>
    </>
  );
}

function StatusLineSection() {
  const s = useStatusLine();
  // Shown segments first (in their order), then the hidden ones.
  const order: SegmentId[] = [...s.segments, ...SEGMENTS.map((x) => x.id).filter((id) => !s.segments.includes(id))];
  const toggle = (id: SegmentId, on: boolean) =>
    setStatusLine({ segments: on ? order.filter((x) => x === id || s.segments.includes(x)) : s.segments.filter((x) => x !== id) });
  const move = (id: SegmentId, by: -1 | 1) => {
    const list = [...s.segments];
    const i = list.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setStatusLine({ segments: list });
  };
  const isDefault = JSON.stringify(s) === JSON.stringify(DEFAULT_STATUS_LINE);

  return (
    <>
      <SectionTitle
        title="Status line"
        description="The line under each chat's message box. Chat figures update when Claude finishes a turn; the plan limits (account-wide) every few minutes. Costs are the SDK's estimate at API list prices, not what a Claude plan charges. Right-click the line to come back here."
      />
      <div className="mb-6 flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm">
        <Checkbox id="statusline-visible" checked={s.visible} onCheckedChange={(v) => setStatusLine({ visible: v === true })} />
        <label htmlFor="statusline-visible" className="min-w-0 flex-1 cursor-pointer">
          <div>Show the status line</div>
          <p className="text-xs text-muted-foreground">
            {s.visible ? "Under every chat's message box." : "Hidden in every chat. The settings below are kept for when you turn it back on."}
          </p>
        </label>
      </div>
      {/* Everything below only matters while the line is shown. */}
      <div className={cn("transition-opacity duration-200", !s.visible && "pointer-events-none opacity-40")} aria-disabled={!s.visible}>
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Segments</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        {order.map((id) => {
          const seg = SEGMENTS.find((x) => x.id === id)!;
          const on = s.segments.includes(id);
          const i = s.segments.indexOf(id);
          return (
            <div key={id} className="flex items-center gap-3 px-3 py-2">
              <Checkbox id={`seg-${id}`} checked={on} onCheckedChange={(v) => toggle(id, v === true)} />
              <label htmlFor={`seg-${id}`} className="min-w-0 flex-1 cursor-pointer">
                <div className={cn(!on && "text-muted-foreground")}>{seg.label}</div>
                <p className="text-xs text-muted-foreground">{seg.description}</p>
              </label>
              {on && (
                <div className="flex shrink-0 gap-0.5">
                  <IconButton label={`Move ${seg.label} left`} disabled={i === 0} onClick={() => move(id, -1)}>
                    <ArrowUp className="size-3.5" />
                  </IconButton>
                  <IconButton label={`Move ${seg.label} right`} disabled={i === s.segments.length - 1} onClick={() => move(id, 1)}>
                    <ArrowDown className="size-3.5" />
                  </IconButton>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Format and warnings</h3>
      <div className="divide-y rounded-lg border text-sm">
        <ChoiceRow<ContextFormat>
          label="Context shows"
          value={s.contextFormat}
          options={[
            ["both", "% and tokens"],
            ["percent", "%"],
            ["tokens", "Tokens"],
          ]}
          onChange={(v) => setStatusLine({ contextFormat: v })}
        />
        <ChoiceRow<CostFormat>
          label="Cost shows"
          value={s.costFormat}
          options={[
            ["session", "Session"],
            ["both", "Session + last turn"],
          ]}
          onChange={(v) => setStatusLine({ costFormat: v })}
        />
        <div className="flex gap-4 px-3 py-2.5">
          <span className="w-32 shrink-0 pt-1 text-muted-foreground">Gauges</span>
          <div className="grid min-w-0 flex-1 grid-cols-[auto_auto] items-center justify-start gap-x-4 gap-y-1.5">
            {GAUGE_SEGMENTS.map((g) => (
              <Fragment key={g.id}>
                <span className="text-xs">{g.label}</span>
                <Segmented<GaugeStyle>
                  value={s.gauges[g.id]}
                  options={[
                    ["bar", "Bar"],
                    ["ring", "Ring"],
                    ["none", "None"],
                  ]}
                  onChange={(v) => setStatusLine({ gauges: { ...s.gauges, [g.id]: v } })}
                />
              </Fragment>
            ))}
          </div>
        </div>
        <div className="flex gap-4 px-3 py-2.5">
          <span className="w-32 shrink-0 text-muted-foreground">Gauge colours</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
              <span className="text-emerald-400">● under 35%</span>
              <span className="text-yellow-400">● 35%</span>
              <span className="text-orange-400">● 60%</span>
              <span className="text-red-400">● 85%+</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">For the context, 5-hour and weekly gauges (bar or ring), like the CLI's status line. With "None", the % keeps the colour.</p>
          </div>
        </div>
        <NumberRow
          label="Cost warning"
          prefix="$"
          note="The session's cost turns orange from here. 0 turns it off."
          value={s.costWarn}
          min={0}
          max={1000}
          onChange={(v) => setStatusLine({ costWarn: v })}
        />
      </div>
      {!isDefault && (
        <button
          onClick={resetStatusLine}
          className="mt-4 flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors hover:bg-muted"
        >
          <RotateCcw className="size-3.5" /> Reset to defaults
        </button>
      )}
      </div>
    </>
  );
}

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/** A small segmented control: one of a few options. */
function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex w-fit rounded-md border p-0.5">
      {options.map(([v, text]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={cn(
            "rounded px-2.5 py-1 text-xs transition-colors",
            v === value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function ChoiceRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <div className="flex rounded-md border p-0.5">
        {options.map(([v, text]) => (
          <button
            key={v}
            onClick={() => onChange(v)}
            className={cn(
              "rounded px-2.5 py-1 text-xs transition-colors",
              v === value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function NumberRow({
  label,
  value,
  min,
  max,
  prefix,
  suffix,
  note,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  prefix?: string;
  suffix?: string;
  note?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 pt-1 text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-sm">
          {prefix}
          <input
            type="number"
            value={value}
            min={min}
            max={max}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
            }}
            className="w-20 rounded-md border bg-transparent px-2 py-1 text-sm tabular-nums outline-none focus:border-sky-500/70"
          />
          {suffix && <span className="text-muted-foreground">{suffix}</span>}
        </div>
        {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
      </div>
    </div>
  );
}

function AboutSection({ connection }: { connection: Connection }) {
  const [version, setVersion] = useState<string | null>(null);
  const [dataDir, setDataDir] = useState<string | null>(null);
  useEffect(() => {
    getVersion().then(setVersion).catch(() => setVersion("Unknown"));
    homeDir()
      .then((h) => join(h, ".agent-orchestrator"))
      .then(setDataDir)
      .catch(() => setDataDir(null));
  }, []);

  return (
    <>
      <SectionTitle title="About" />
      <div className="divide-y rounded-lg border text-sm">
        <Row label="Version" value={version ?? "…"} />
        <Row
          label="Daemon"
          value={connection === "connected" ? "Connected" : connection === "connecting" ? "Connecting…" : "Unreachable"}
          note="Runs the tasks in the background; it starts with the app and keeps running if the window closes."
        />
        <div className="flex items-center gap-4 px-3 py-2.5">
          <span className="w-32 shrink-0 text-muted-foreground">Data</span>
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{dataDir ?? "~/.agent-orchestrator"}</span>
          {dataDir && (
            <button
              onClick={() => void revealItemInDir(dataDir).catch(() => {})}
              className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
            >
              <FolderOpen className="size-3.5" /> Show in Finder
            </button>
          )}
        </div>
      </div>
    </>
  );
}

function Row({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1">
        <div>{value}</div>
        {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
      </div>
    </div>
  );
}
