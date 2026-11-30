import { useEffect, useState } from "react";
import { ChoiceRow, Toggle } from "@/components/SettingsList";
import { getVersion } from "@tauri-apps/api/app";
import { homeDir, join } from "@tauri-apps/api/path";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowLeft, Bot, FolderOpen, HardDrive, Gauge, Globe, Plug, Info, Keyboard, Palette, RefreshCw, Search, Settings } from "lucide-react";
import { checkForUpdate, restartToUpdate, updatesEnabled, useUpdate } from "@/lib/updates";
import { setProjectSort, useProjectSort } from "@/lib/projectOrder";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { setStatusLine, useStatusLine } from "@/lib/statusLine";
import { cn } from "@/lib/utils";
import { LINK_TARGETS, setLinkTarget, useLinkTarget, type LinkTarget } from "@/lib/links";
import { usePickerModels } from "@/lib/modelList";
import { ModelSettings } from "@/components/ModelSettings";
import { daemon, errorText } from "@/lib/daemon";
import type { AgentSettings, ChatMode, ChatModel, ClaudeAccount, Effort } from "@/types";
import { EFFORT_LABELS, MODES, modelName } from "@/components/chat/ChatControls";
import type { Connection } from "@/hooks/useDaemonState";
import { McpSection } from "@/components/McpSettings";
import { StorageSection } from "@/components/StorageSettings";
import { StatusLineEditor } from "@/components/StatusLineEditor";
import { chime, setSoundOn, useSoundOn } from "@/lib/unread";

type Section = "shortcuts" | "appearance" | "statusline" | "browser" | "mcp" | "claude" | "storage" | "about";

const SECTIONS: { id: Section; label: string; icon: typeof Keyboard }[] = [
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "statusline", label: "Status line", icon: Gauge },
  { id: "browser", label: "Browser", icon: Globe },
  { id: "mcp", label: "MCP servers", icon: Plug },
  { id: "claude", label: "Claude & providers", icon: Bot },
  { id: "storage", label: "Storage", icon: HardDrive },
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
      ["⌘;", "Open or close the side panel (in it, ⌘T adds a tab, ⌘W closes one, ⌘⇧[ ⌘⇧] move between them)"],
      ["⌘⇧;", "Side chat in the side panel (again: close it)"],
      ["⌘⇧G", "Changes in the side panel (again: close it)"],
      ["⌘⇧F", "Files in the side panel (again: close it)"],
      ["⌘⇧N", "Notes in the side panel (again: close it)"],
      ["⌘⇧A", "Agents in the side panel: follow the subagents (again: close it)"],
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
  account,
  section: requested,
  closing,
  onBack,
}: {
  connection: Connection;
  agentSettings: AgentSettings;
  account: ClaudeAccount | null;
  section?: string;
  /** Playing the closing animation. */
  closing?: boolean;
  /** Back to where you were before opening settings. */
  onBack: () => void;
}) {
  const [section, setSection] = useState<Section>("shortcuts");
  // Help → Keyboard Shortcuts (or another link) can ask for a section.
  // "claude#models" opens the section and scrolls to that part of it (id "settings-models"), briefly lit.
  useEffect(() => {
    if (!requested) return;
    const [id, anchor] = requested.split("#");
    if (!SECTIONS.some((s) => s.id === id)) return;
    setSection(id as Section);
    if (!anchor) return;
    let tries = 0;
    const find = () => {
      const el = document.getElementById(`settings-${anchor}`);
      if (!el) return void (tries++ < 20 && requestAnimationFrame(find));
      el.scrollIntoView({ block: "start", behavior: "smooth" });
      el.animate([{ color: "rgb(56 189 248)" }, { color: getComputedStyle(el).color }], { duration: 1400, easing: "ease-out" });
    };
    requestAnimationFrame(find);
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
          {/* Status line is wider: its preview is as wide as the line under a chat's message box. */}
          <div className={cn("mx-auto p-6 pb-16", section === "statusline" ? "max-w-[844px]" : "max-w-2xl")}>
            {section === "shortcuts" && <ShortcutGuide />}
            {section === "appearance" && <AppearanceSection />}
            {section === "statusline" && <StatusLineSection />}
            {section === "browser" && <BrowserSection />}
            {section === "mcp" && <McpSection />}
            {section === "claude" && <ClaudeSection agentSettings={agentSettings} account={account} />}
            {section === "storage" && <StorageSection />}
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
  const sound = useSoundOn();
  const projectSort = useProjectSort();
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

      <h3 className="mt-6 mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Sidebar</h3>
      <div className="rounded-lg border text-sm">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div>Sort projects A to Z</div>
            <p className="text-xs text-muted-foreground">
              Off: projects stay in the order you drag them to (drag a project's name in the sidebar). New projects go at the end.
            </p>
          </div>
          <Toggle on={projectSort === "alphabetical"} onChange={(on) => setProjectSort(on ? "alphabetical" : "manual")} label="Sort projects A to Z" />
        </div>
      </div>

      <h3 className="mt-6 mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Replies you haven't seen</h3>
      <div className="rounded-lg border text-sm">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div>Play a sound</div>
            <p className="text-xs text-muted-foreground">
              When a chat finishes a reply, or stops to ask you something, while you're looking elsewhere. Its tab and task
              get a blue dot either way, until you open it.
            </p>
          </div>
          <button onClick={() => chime(true)} className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            Play
          </button>
          <Toggle on={sound} onChange={setSoundOn} label="Play a sound" />
        </div>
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

function BrowserSection() {
  const target = useLinkTarget();
  return (
    <>
      <SectionTitle title="Browser" description="The browser tabs inside a task." />
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Links</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <ChoiceRow<LinkTarget> label="A click opens" value={target} options={LINK_TARGETS} onChange={setLinkTarget} />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {target === "beside"
            ? "In the task's browser pane, or a new pane to the right, so the chat stays in view."
            : target === "samePane"
              ? "As a new tab in the same pane as the chat or terminal, covering it."
              : "In your default browser, outside Kuroko."}{" "}
          A page that's already open in the task is switched to rather than opened twice. ⌘-click opens it in the background.
          In a terminal, links need ⌘-click (hold ⌘ to see them), so a plain click can still select text. Right-click a link
          in a chat to open it in your default browser or copy it.
        </p>
      </div>
    </>
  );
}

/** How many agents may work at once; the rest wait for a free slot. */
const CAP_OPTIONS: [string, string][] = [
  ["none", "No limit"],
  ["1", "1"],
  ["2", "2"],
  ["3", "3"],
  ["4", "4"],
  ["6", "6"],
];

function ClaudeSection({ agentSettings, account }: { agentSettings: AgentSettings; account: ClaudeAccount | null }) {
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<ChatModel[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    daemon
      .claudeModels()
      .then((list) => !cancelled && setModels(list))
      .catch((err) => !cancelled && setError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, []);
  const save = (change: Partial<AgentSettings>) => {
    setError(null);
    void daemon.setAgentSettings(change).catch((err) => setError(errorText(err)));
  };

  const compact = agentSettings.compactAt === null ? "default" : String(agentSettings.compactAt);
  const model = agentSettings.defaultModel ?? "default";
  const current = models?.find((m) => m.value === model) ?? models?.[0];
  const pickerModels = usePickerModels(models, model);
  const modelOptions: [string, string][] = pickerModels?.length
    ? pickerModels.map((m) => [m.value, m.value === "default" ? "Default" : m.displayName])
    : [["default", "Default"]];
  if (!modelOptions.some(([v]) => v === model)) modelOptions.push([model, modelName(model)]);
  const sideModel = agentSettings.sideModel ?? "default";
  const sideOptions = [...modelOptions];
  if (!sideOptions.some(([v]) => v === sideModel)) sideOptions.push([sideModel, modelName(sideModel)]);
  // Haiku has no effort levels: then there's nothing to choose.
  const efforts = current?.efforts ?? [];
  const cap = agentSettings.maxRunning === null ? "none" : String(agentSettings.maxRunning);
  const capOptions = CAP_OPTIONS.some(([v]) => v === cap) ? CAP_OPTIONS : [...CAP_OPTIONS, [cap, cap] as [string, string]];

  return (
    <>
      <SectionTitle title="Claude & providers" description="How agents run in every chat." />

      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Login</h3>
      <div className="mb-6 rounded-lg border px-3 py-2.5 text-sm">
        {account ? (
          <div className="flex items-center gap-4">
            <span className="w-32 shrink-0 text-muted-foreground">Signed in with</span>
            <div className="min-w-0">
              <div className={cn(account.method === "Not signed in" && "text-amber-400")}>{account.method}</div>
              {(account.email || account.organization) && (
                <p className="truncate text-xs text-muted-foreground">
                  {[account.email, account.organization].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground">Checking with Claude Code…</p>
        )}
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Agents use Claude Code's own login. To sign in or switch accounts, run <code>claude</code> in a terminal and use{" "}
          <code>/login</code>.
        </p>
      </div>

      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">New chats start with</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <SelectRow
          label="Model"
          value={model}
          options={modelOptions}
          onChange={(v) => {
            const next = models?.find((m) => m.value === v);
            const keepEffort = agentSettings.defaultEffort && next?.efforts.includes(agentSettings.defaultEffort);
            save({ defaultModel: v === "default" ? null : v, ...(keepEffort ? {} : { defaultEffort: null }) });
          }}
        />
        {efforts.length > 0 && (
          <ChoiceRow<string>
            label="Effort"
            value={agentSettings.defaultEffort ?? ""}
            options={[["", "Default"], ...efforts.map((e) => [e, EFFORT_LABELS[e]] as [string, string])]}
            onChange={(v) => save({ defaultEffort: (v || null) as Effort | null })}
          />
        )}
        <ChoiceRow<ChatMode>
          label="Mode"
          value={agentSettings.defaultMode}
          options={MODES.map((m) => [m.value, m.label])}
          onChange={(v) => save({ defaultMode: v })}
        />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {MODES.find((m) => m.value === agentSettings.defaultMode)?.description}. Each chat can still change these with the
          pickers in its message box; chats you already have keep theirs.
        </p>
      </div>

      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Side chat</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <SelectRow
          label="Model"
          value={sideModel}
          options={sideOptions}
          onChange={(v) => save({ sideModel: v === "default" ? null : v })}
        />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          For quick questions in the side panel (⌘;) while the task's chats keep working. It knows what those chats are
          doing and can read the task's files, but can't change anything, and nothing is saved. A smaller model answers
          sooner and uses less of your plan; each side chat can switch model too.
        </p>
      </div>

      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Repositories</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <div className="flex items-center gap-4 px-3 py-2.5">
          <span className="w-32 shrink-0 text-muted-foreground">Clone into</span>
          <span className="min-w-0 flex-1 truncate font-mono text-xs" title={agentSettings.cloneDir ?? "~/Repositories"}>
            {agentSettings.cloneDir ?? "~/Repositories"}
          </span>
          <button
            onClick={async () => {
              // Opens at the current folder (or the home folder, if it isn't made yet).
              const where = await daemon.cloneDirInfo().catch(() => null);
              const home = await homeDir().catch(() => "");
              const dir = await openDialog({
                directory: true,
                title: "Where should Kuroko clone repositories?",
                defaultPath: where?.exists ? where.path : home || undefined,
              }).catch(() => null);
              if (typeof dir === "string") save({ cloneDir: dir });
            }}
            className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
          >
            <FolderOpen className="size-3.5" /> Change…
          </button>
        </div>
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          When a task needs a repository that isn't on this Mac, Kuroko clones it here. Each one is an ordinary repository
          of yours, one folder per repository. Tasks never work in it directly: each task gets its own copy.
          {agentSettings.cloneDir && (
            <>
              {" "}
              <button className="underline underline-offset-2 hover:text-foreground" onClick={() => save({ cloneDir: null })}>
                Use ~/Repositories
              </button>
            </>
          )}
        </p>
      </div>

      <h3 id="settings-models" className="mb-2 scroll-mt-4 text-xs font-medium tracking-wide text-muted-foreground uppercase">Models</h3>
      <ModelSettings models={models} />

      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Saving tokens</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <ChoiceRow<string>
          label="Agents at once"
          value={cap}
          options={capOptions}
          onChange={(v) => save({ maxRunning: v === "none" ? null : Number(v) })}
        />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          Every working agent draws on the same 5-hour limit. Over the cap, a chat's message waits (the tab shows a clock)
          and goes as soon as another agent finishes or stops. Stop cancels a waiting message. Agents waiting on your
          approval still count.
        </p>
        <ChoiceRow<string>
          label="Compact chats at"
          value={COMPACT_OPTIONS.some(([v]) => v === compact) ? compact : "default"}
          options={COMPACT_OPTIONS}
          onChange={(v) => save({ compactAt: v === "default" ? null : Number(v) })}
        />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          Every reply re-reads the whole conversation, so a long chat uses more of your plan with each message. Opus has a
          1M-token window and by default compacts only near 970k. Compacting sooner (Claude summarises the conversation and
          carries on from the summary) keeps each message cheaper, at the cost of detail from earlier in the chat. Measured
          2026-11-27: Claude Code's own setup is only about 15k tokens, so the conversation itself is what fills the context.
          Chats pick up a change once they're idle.
        </p>
      </div>
      {error && <p className="mb-6 text-sm text-red-400">{error}</p>}

      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Coming later</h3>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
        <li>Which skills, plugins and MCP servers agents load</li>
        <li>A global instructions file for every agent</li>
        <li>Portkey gateway, with the key kept in the macOS Keychain; a provider per project</li>
        <li>Usage per day, task and project</li>
      </ul>
    </>
  );
}

function StatusLineSection() {
  const s = useStatusLine();
  return (
    <>
      <SectionTitle
        title="Status line"
        description="The line under each chat's message box. Chat figures update when Claude finishes a turn; the plan limits (account-wide) every few minutes. Costs are the SDK's estimate at API list prices, not what a Claude plan charges. Right-click the line to come back here."
      />
      <div className="mb-4 flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm">
        <div className="min-w-0 flex-1">
          <div>Show the status line</div>
          <p className="text-xs text-muted-foreground">
            {s.visible ? "Under every chat's message box." : "Hidden in every chat. Your line below is kept for when you turn it back on."}
          </p>
        </div>
        <Toggle on={s.visible} onChange={(v) => setStatusLine({ visible: v })} label="Show the status line" />
      </div>
      <StatusLineEditor />
    </>
  );
}

/** A dropdown row, for choices too many to fit side by side (the model list grows with each release). */
function SelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger size="sm" className="w-48 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([v, text]) => (
            <SelectItem key={v} value={v} className="text-xs">
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
        <UpdateRow />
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

/** Settings → About: the update state, and a button to look now. */
function UpdateRow() {
  const { state } = useUpdate();
  if (!updatesEnabled) return <Row label="Updates" value="Off in development builds" />;
  const text =
    state.status === "checking"
      ? "Checking…"
      : state.status === "current"
        ? "Up to date"
        : state.status === "downloading"
          ? `Downloading ${state.version}${state.progress != null ? ` (${Math.round(state.progress * 100)}%)` : ""}…`
          : state.status === "ready"
            ? `${state.version} is ready`
            : state.status === "installing"
              ? `Installing ${state.version}…`
              : state.status === "error"
                ? `Couldn't check: ${state.message}`
                : "Checks GitHub for new releases on launch and every 6 hours";
  return (
    <div className="flex items-center gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">Updates</span>
      <span className={cn("min-w-0 flex-1 truncate", state.status === "error" && "text-red-400")} title={text}>
        {text}
      </span>
      {state.status === "ready" || state.status === "installing" ? (
        <button
          onClick={() => void restartToUpdate()}
          disabled={state.status === "installing"}
          className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted disabled:opacity-60"
        >
          Restart now
        </button>
      ) : (
        <button
          onClick={() => void checkForUpdate()}
          disabled={state.status === "checking" || state.status === "downloading"}
          className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted disabled:opacity-60"
        >
          <RefreshCw className={cn("size-3.5", (state.status === "checking" || state.status === "downloading") && "animate-spin")} /> Check now
        </button>
      )}
    </div>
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
