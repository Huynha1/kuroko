import { invoke } from "@tauri-apps/api/core";
import { Fragment, useEffect, useRef, useState } from "react";
import { JiraIcon } from "@/components/JiraIcon";
import { GatewaySection } from "@/components/GatewaySettings";
import { ChoiceRow, Toggle } from "@/components/SettingsList";
import { getVersion } from "@tauri-apps/api/app";
import { homeDir, join } from "@tauri-apps/api/path";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Zap, BarChart3, Bell, Bot, BookOpen, Boxes, Play, FolderOpen, HardDrive, Gauge, Globe, Plug, Info, Keyboard, Palette, RefreshCw, Search, X } from "lucide-react";
import { checkForUpdate, recheckUpdate, restartToUpdate, updatesEnabled, useUpdate } from "@/lib/updates";
import { setProjectSort, useProjectSort } from "@/lib/projectOrder";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { setStatusLine, useStatusLine } from "@/lib/statusLine";
import { cn } from "@/lib/utils";
import { LINK_TARGETS, setLinkTarget, useLinkTarget, type LinkTarget } from "@/lib/links";
import { BROWSER_SLEEPS, setBrowserSleep, useBrowserSleep, type BrowserSleep } from "@/lib/browserPark";
import { usePickerModels } from "@/lib/modelList";
import { ModelSettings, gatewayIdOf } from "@/components/ModelSettings";
import { daemon, errorText } from "@/lib/daemon";
import type { AgentSettings, ChatMode, ChatModel, ClaudeAccount, ClaudeCodeInfo, Effort, GatewayModels } from "@/types";
import { EFFORT_LABELS, MODES, modelName } from "@/components/chat/ChatControls";
import type { Connection } from "@/hooks/useDaemonState";
import { McpSection } from "@/components/McpSettings";
import { SkillsSection } from "@/components/SkillsSettings";
import { PromptsSettings } from "@/components/PromptsSettings";
import { JiraSettings } from "@/components/JiraSettings";
import { ObsidianIcon } from "@/components/ObsidianIcon";
import { Markdown } from "@/components/chat/Markdown";
import { RELEASES, RELEASES_URL, headlines, releaseUrl } from "@/lib/releaseNotes";
import { openExternally } from "@/lib/links";
import { ObsidianSection } from "@/components/VaultLink";
import { StorageSection } from "@/components/StorageSettings";
import { UsageSection } from "@/components/UsageSettings";
import { SpotifyIcon } from "@/components/SpotifyIcon";
import { SpotifySection } from "@/components/SpotifyPlayer";
import { FavoritesSettings } from "@/components/FavoritesSettings";
import { clearHistory, historySize } from "@/lib/browserHistory";
import { StatusLineEditor } from "@/components/StatusLineEditor";
import { CHIMES, chime, setChimeId, setSoundOn, setSoundVolume, useSoundSettings } from "@/lib/unread";

type Section = "appearance" | "notifications" | "shortcuts" | "claude" | "models" | "usage" | "skills" | "prompts" | "mcp" | "statusline" | "browser" | "obsidian" | "jira" | "spotify" | "storage" | "about";

/** The sidebar, in groups: how the app looks and tells you things; how Claude runs; the workspace around a chat; the app itself. */
const SECTIONS: { id: Section; label: string; icon: React.ComponentType<{ className?: string }>; group: string }[] = [
  { id: "appearance", label: "Appearance", icon: Palette, group: "General" },
  { id: "notifications", label: "Notifications", icon: Bell, group: "General" },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard, group: "General" },
  { id: "claude", label: "Claude & chats", icon: Bot, group: "Claude" },
  { id: "models", label: "Models", icon: Boxes, group: "Claude" },
  { id: "usage", label: "Usage", icon: BarChart3, group: "Claude" },
  { id: "skills", label: "Skills", icon: BookOpen, group: "Claude" },
  { id: "prompts", label: "Prompts", icon: Zap, group: "Claude" },
  { id: "mcp", label: "MCP servers", icon: Plug, group: "Claude" },
  { id: "statusline", label: "Status line", icon: Gauge, group: "Workspace" },
  { id: "browser", label: "Browser", icon: Globe, group: "Workspace" },
  { id: "obsidian", label: "Obsidian", icon: ObsidianIcon as unknown as typeof Keyboard, group: "Workspace" },
  { id: "jira", label: "Jira", icon: JiraIcon, group: "Workspace" },
  { id: "spotify", label: "Spotify", icon: SpotifyIcon, group: "Workspace" },
  { id: "storage", label: "Storage & folders", icon: HardDrive, group: "Workspace" },
  { id: "about", label: "About", icon: Info, group: "Kuroko" },
];

/** Every shortcut in the app, grouped. Keep in sync with the handlers (App.tsx, TaskWorkspace.tsx, browser.rs, TerminalView.tsx, markdownText.ts). */
const SHORTCUTS: { group: string; items: [keys: string, what: string][] }[] = [
  {
    group: "General",
    items: [
      ["⌘N", "New task, in the project of the task or project that's open"],
      ["⌘⌥N", "New project"],
      ["⌘T", "New chat (when no task is open)"],
      ["⌘⌫", "Remove the open task (asks first; not while typing)"],
      ["⌘K", "Search tasks and repos (⌘F too, when no task is open)"],
      ["⌘F", "Find in what has focus: the chat, a terminal (all its history), a web page, or a side panel tab (diffs, files, notes…)"],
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
      ["⌘T", "On the chat: a new task in the same project. On a terminal: another terminal"],
      ["⌘W", "Close the tab (not the chat: ⌘⌫ removes the task)"],
      ["⌘⇧T", "Reopen the side panel tab closed last (a page, note, file or Changes)"],
      ["⌘1 … ⌘8", "Go to that tab in the focused pane"],
      ["⌘9", "Go to the last tab"],
      ["⌘⇧[  ⌘⇧]", "Previous / next tab"],
    ],
  },
  {
    group: "Panes",
    items: [
      ["⌘⌥ ← → ↑ ↓", "Focus the pane in that direction"],
      ["⌘D", "On a terminal: split right. On the chat: a terminal in the side panel"],
      ["⌘⇧D", "On a terminal: split down. On the chat: a terminal underneath"],
      ["⌘⇧↩", "Maximize or restore the pane"],
      ["⌘J", "Hide or show terminals (opens one at the bottom if there's none)"],
      ["⌘;", "Open or close the side panel (in it, ⌘T opens another of the tab showing, ⌘W closes one (with none left, the panel), ⌘⇧[ ⌘⇧] move between them, ⌘⇧↩ full screen)"],
      ["⌘⇧;", "Side chat in the side panel (again: close it)"],
      ["Double-click", "On the side panel's tab bar, away from the tabs: close the panel"],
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
      ["↑  ↓", "Your earlier messages in this chat (at the top or bottom line of the box)"],
      ["/", "Commands and skills"],
      ["⇧Tab", "Cycle the mode: Auto, Manual, Accept edits, Plan"],
      ["Esc", "Stop Claude (in an empty message box)"],
      ["Double-click", "On a chat tab: rename it"],
    ],
  },
  {
    group: "Formatting",
    items: [
      ["⌘B  ⌘I", "Bold / italic (in the message box, with formatting turned on)"],
      ["⌘E", "Inline code"],
      ["⌘⇧X", "Strikethrough"],
      ["⌘⇧K", "Link"],
    ],
  },
  {
    group: "Terminal",
    items: [
      ["⌘←  ⌘→", "Start / end of the line"],
      ["⌥←  ⌥→", "Back / forward a word"],
      ["⌘⌫", "Delete to the start of the line"],
      ["⌥⌫", "Delete the word before the cursor"],
      ["Drag", "Select text and copy it (double-click: a word, triple-click: a line)"],
      ["⌘-click", "Open a link"],
    ],
  },
  {
    group: "Browser tabs",
    items: [
      ["⌘⇧B", "New browser tab, in the side panel"],
      ["⌘L", "Go to the address bar"],
      ["⌘R", "Reload the page"],
      ["⌘[  ⌘]", "Back / forward"],
      ["⌘-click", "On a link: open it in a new tab in the background (middle-click too)"],
      ["⌘⇧-click", "On a link: open it in a new tab and go to it"],
    ],
  },
  {
    group: "Mouse",
    items: [
      ["Right-click", "Actions for a task, project heading or repo"],
      ["Middle-click", "On a tab: close it"],
      ["⌥-click", "In the project filter: show only that project"],
      ["Double-click", "The empty part of a terminal bar: hide or show the terminals (like ⌘J)"],
    ],
  },
  {
    group: "Dialogs and fields",
    items: [
      ["↩", "Confirm"],
      ["Esc", "Cancel, clear the search, or close settings"],
    ],
  },
];

/**
 * What the settings search finds: each setting (by its label, as shown, plus other
 * words for it) and every shortcut. Picking one opens its section and lights it up.
 */
const SEARCH_INDEX: { section: Section; label: string; words?: string }[] = [
  { section: "appearance", label: "Theme", words: "dark light mode colour" },
  { section: "appearance", label: "Animations", words: "motion reduce" },
  { section: "appearance", label: "Smoother animations (120 Hz screens)", words: "fps frame rate promotion refresh hz smooth" },
  { section: "appearance", label: "Sort projects A to Z", words: "sidebar alphabetical order drag projects" },
  { section: "notifications", label: "Play a sound", words: "chime notification unread replies alert" },
  { section: "notifications", label: "Sound", words: "chime bell drop sparkle rise tone" },
  { section: "notifications", label: "Volume", words: "loud quiet chime sound level" },
  { section: "statusline", label: "Show the status line", words: "usage cost tokens context limits segments" },
  { section: "statusline", label: "Custom commands", words: "script portkey segment label colour describe" },
  { section: "browser", label: "A click opens", words: "links open browser tab external" },
  { section: "browser", label: "Favourites", words: "favorites bookmarks websites sites star start page" },
  { section: "browser", label: "Cookies", words: "cookies logins sign out log out clear site data" },
  { section: "browser", label: "Browsing history", words: "history visited autocomplete suggestions address bar clear google" },
  { section: "mcp", label: "Servers", words: "mcp add remove login connectors tools" },
  { section: "spotify", label: "Spotify", words: "spotify music player song track play pause cover art album hide disable queue colour color theme green blue white bar" },
  { section: "jira", label: "Jira", words: "jira atlassian sign in login tickets issues assigned api token connect status move transition pull request link" },
  { section: "prompts", label: "Saved prompts", words: "quick prompt button lightning start dev app pr comments custom" },
  { section: "skills", label: "Skills", words: "slash commands plugins delete remove uninstall claude.ai" },
  { section: "claude", label: "Login", words: "account plan sign in email" },
  { section: "claude", label: "New chats start with", words: "default model effort mode auto manual" },
  { section: "claude", label: "Side chat", words: "side panel model" },
  { section: "storage", label: "Clone into", words: "clone folder repos repositories" },
  { section: "models", label: "Models", words: "favourites rename custom gateway portkey bedrock picker" },
  { section: "claude", label: "Agents at once", words: "limit cap parallel running saving tokens" },
  { section: "claude", label: "Compact chats at", words: "context compaction tokens window" },
  { section: "storage", label: "Storage", words: "disk space delete clean up worktrees" },
  { section: "usage", label: "Usage", words: "cost spend tokens money price chart daily weekly monthly limits budget" },
  { section: "about", label: "Version", words: "about build" },
  { section: "about", label: "Claude Code", words: "claude version update installed built-in bundled sdk" },
  { section: "about", label: "Daemon", words: "background process restart" },
  { section: "about", label: "Updates", words: "check update restart release" },
  { section: "about", label: "What's new", words: "release notes changelog changes version new" },
  ...SHORTCUTS.flatMap((g) => g.items.map(([keys, what]) => ({ section: "shortcuts" as Section, label: what, words: `${keys} ${g.group} shortcut` }))),
];

/** The element showing exactly this text (a setting's label or heading), for jumping to it. */
function findText(root: HTMLElement, text: string): HTMLElement | null {
  const want = text.trim().toLowerCase();
  for (const el of root.querySelectorAll<HTMLElement>("h3, div, span, dt, label, p, button")) {
    if (el.childElementCount === 0 && el.textContent?.trim().toLowerCase() === want) return el;
  }
  return null;
}

/**
 * Settings, as a modal over the app (which stays loaded, dimmed): sections down the
 * left with a search above them, the section on the right, ✕ (or Esc, or a click
 * outside) to close.
 */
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
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const content = useRef<HTMLDivElement>(null);

  /** Opens a section and, given a label in it, scrolls there and lights it up. */
  const goTo = (id: Section, text?: string, anchor?: string) => {
    setSection(id);
    if (!text && !anchor) {
      content.current?.scrollTo({ top: 0 });
      return;
    }
    let tries = 0;
    const find = () => {
      const el = anchor ? document.getElementById(`settings-${anchor}`) : content.current && findText(content.current, text!);
      if (!el) return void (tries++ < 20 && requestAnimationFrame(find));
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.animate([{ color: "rgb(56 189 248)" }, { color: getComputedStyle(el).color }], { duration: 1600, easing: "ease-out" });
    };
    requestAnimationFrame(find);
  };

  // Help → Keyboard Shortcuts (or another link) can ask for a section.
  // "section#part" opens the section and scrolls to that part of it (id "settings-part"), briefly lit.
  useEffect(() => {
    if (!requested) return;
    // "claude#models" (from before Models had its own page) means the Models page.
    const [id, anchor] = requested === "claude#models" ? ["models"] : requested.split("#");
    if (!SECTIONS.some((s) => s.id === id)) return;
    goTo(id as Section, undefined, anchor);
  }, [requested]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes settings, unless it's clearing a field (like the search) or closing a menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]')) return;
      const el = document.activeElement as HTMLInputElement | null;
      if (el?.tagName === "INPUT" && el.value) return;
      onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  const q = query.trim().toLowerCase();
  const results = q
    ? SEARCH_INDEX.filter((r) => `${r.label} ${r.words ?? ""}`.toLowerCase().includes(q)).slice(0, 40)
    : [];
  const open = (r: (typeof SEARCH_INDEX)[number]) => {
    setQuery("");
    goTo(r.section, r.label);
  };

  const current = SECTIONS.find((x) => x.id === section)!;
  return (
    // Over the whole window, dimmed; a click outside the panel closes it.
    // data-covers-app: browser views (native, drawn above the page) hide while this is up.
    <div
      data-covers-app
      onMouseDown={(e) => e.target === e.currentTarget && onBack()}
      className={cn(
        "absolute inset-0 z-40 flex items-center justify-center bg-black/55 p-6 backdrop-blur-[2px]",
        closing ? "duration-150 ease-in animate-out fade-out-0 fill-mode-forwards" : "duration-200 ease-out animate-in fade-in-0",
      )}
    >
      <div
        aria-label="Settings"
        aria-modal="true"
        className={cn(
          "flex h-[min(820px,100%)] w-[min(1180px,100%)] overflow-hidden rounded-xl border bg-background shadow-2xl",
          closing ? "duration-150 ease-in animate-out zoom-out-95 fill-mode-forwards" : "duration-200 ease-out animate-in zoom-in-95",
        )}
      >
        <aside className="flex w-60 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground">
          {/* Search every setting and shortcut. */}
          <div className="flex h-12 shrink-0 items-center border-b px-2">
            <label className="flex h-8 w-full items-center gap-2 rounded-md border border-input px-2 focus-within:border-sky-500/70 dark:bg-input/30">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPicked(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    setQuery("");
                  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setPicked((i) => Math.max(0, Math.min(results.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
                  } else if (e.key === "Enter" && results[picked]) {
                    e.preventDefault();
                    open(results[picked]);
                  }
                }}
                placeholder="Search settings"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </label>
          </div>
          {q ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {results.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">Nothing matches "{query.trim()}".</p>}
              {results.map((r, i) => {
                const sec = SECTIONS.find((x) => x.id === r.section)!;
                return (
                  <button
                    key={`${r.section}:${r.label}`}
                    onClick={() => open(r)}
                    onMouseEnter={() => setPicked(i)}
                    className={cn(
                      "flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left transition-colors",
                      i === picked ? "bg-sidebar-accent" : "hover:bg-sidebar-accent",
                    )}
                  >
                    <span className="w-full truncate text-sm text-foreground">{r.label}</span>
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <sec.icon className="size-3" /> {sec.label}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <>
              <nav className="space-y-0.5 px-2 pt-2 pb-4">
                {SECTIONS.map(({ id, label, icon: Icon, group }, i) => (
                  <Fragment key={id}>
                  {group !== SECTIONS[i - 1]?.group && (
                    <div className={cn("px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/70 uppercase", i > 0 && "pt-4")}>{group}</div>
                  )}
                  <button
                    onClick={() => goTo(id)}
                    className={cn(
                      "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-sidebar-accent",
                      section === id ? "bg-sidebar-accent font-medium text-foreground" : "text-muted-foreground",
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    {label}
                  </button>
                  </Fragment>
                ))}
              </nav>
            </>
          )}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center border-b pr-2 pl-6 text-sm font-medium">
            <span className="flex-1 truncate">{current.label}</span>
            <button
              onClick={onBack}
              title="Close (Esc)"
              aria-label="Close settings"
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </header>
          <div ref={content} className="min-h-0 flex-1 overflow-y-auto">
            {/* Status line is wider: its preview is as wide as the line under a chat's message box. */}
            <div key={section} className={cn("mx-auto p-6 pb-16 duration-150 animate-in fade-in-0", section === "statusline" ? "max-w-[844px]" : "max-w-2xl")}>
              {section === "shortcuts" && <ShortcutGuide />}
              {section === "appearance" && <AppearanceSection />}
              {section === "notifications" && <NotificationsSection />}
              {section === "statusline" && <StatusLineSection />}
              {section === "browser" && <BrowserSection />}
              {section === "obsidian" && <ObsidianSection />}
              {section === "spotify" && <SpotifySection />}
              {section === "jira" && (
                <>
                  <SectionTitle
                    title="Jira"
                    description="See the tickets assigned to you under Issues in the sidebar, comment on them, change their status, and start a task from one in a click."
                  />
                  <JiraSettings />
                </>
              )}
              {section === "mcp" && <McpSection agentSettings={agentSettings} />}
              {section === "skills" && <SkillsSection />}
              {section === "prompts" && (
                <>
                  <SectionTitle
                    title="Prompts"
                    description="Prompts you send often. The ⚡ button under the message box sends one in a click; the arrow beside it picks which, for each chat."
                  />
                  <PromptsSettings />
                </>
              )}
              {section === "claude" && <ClaudeSection agentSettings={agentSettings} account={account} />}
              {section === "models" && <ModelsSection />}
              {section === "usage" && <UsageSection />}
              {section === "storage" && (
                <>
                  <CloneFolder agentSettings={agentSettings} />
                  <StorageSection />
                </>
              )}
              {section === "about" && <AboutSection connection={connection} />}
            </div>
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
        <FrameRateRow />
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

    </>
  );
}

/** Counts how many frames a second the app is drawing now. */
function measureFrameRate(): Promise<number> {
  return new Promise((done) => {
    let frames = 0;
    let from = 0;
    const tick = (now: number) => {
      from ||= now;
      if (now - from >= 700) return done(Math.round((frames * 1000) / (now - from)));
      frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** Up to 120 frames a second, on a screen that can (frame_rate.rs), with what it's really doing. */
function FrameRateRow() {
  const [on, setOn] = useState(false);
  const [rate, setRate] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void invoke<boolean>("frame_rate_get").then(setOn, () => {});
  }, []);
  useEffect(() => {
    let cancelled = false;
    // A moment for a change to take hold.
    const t = setTimeout(() => void measureFrameRate().then((r) => !cancelled && setRate(r)), 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [on]);
  const change = (next: boolean) => {
    setError(null);
    setRate(null);
    void invoke("frame_rate_set", { on: next }).then(
      () => setOn(next),
      (err) => setError(errorText(err)),
    );
  };
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div>Smoother animations (120 Hz screens)</div>
        <p className="text-xs text-muted-foreground">
          Draws up to 120 frames a second instead of 60, on a MacBook Pro's screen or a fast monitor. May use more battery. If the number below
          doesn't change, restart Kuroko.
        </p>
        <p className={cn("mt-1 text-xs tabular-nums", error ? "text-red-400" : "text-muted-foreground")}>{error ?? (rate === null ? "Measuring…" : `Now drawing ${rate} frames a second`)}</p>
      </div>
      <Toggle on={on} onChange={change} label="Smoother animations (120 Hz screens)" />
    </div>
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

/** Settings → Notifications: the chime for replies you haven't seen, its sound and volume. */
function NotificationsSection() {
  const { on, volume, chime: current } = useSoundSettings();
  // The slider's value while dragging; saved (and played) when let go.
  const [dragging, setDragging] = useState<number | null>(null);
  const shown = dragging ?? volume;
  const commit = () => {
    if (dragging === null) return;
    setSoundVolume(dragging);
    chime(true, { volume: dragging });
    setDragging(null);
  };
  return (
    <>
      <SectionTitle title="Notifications" />
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Replies you haven't seen</h3>
      <div className="divide-y rounded-lg border text-sm">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div>Play a sound</div>
            <p className="text-xs text-muted-foreground">
              When a chat finishes a reply, or stops to ask you something, while you're looking elsewhere. Its tab and task
              get a blue dot either way, until you open it.
            </p>
          </div>
          <Toggle on={on} onChange={setSoundOn} label="Play a sound" />
        </div>
        <div className={cn("flex items-center gap-4 px-3 py-2.5 transition-opacity", !on && "opacity-50")}>
          <span className="w-20 shrink-0 text-muted-foreground">Sound</span>
          <div className="flex min-w-0 flex-wrap gap-1.5">
            {CHIMES.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  setChimeId(c.id);
                  chime(true, { id: c.id });
                }}
                title={`Use ${c.label} (plays it)`}
                className={cn(
                  "flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
                  c.id === current ? "border-sky-500/70 bg-sky-500/10 text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Play className="size-3" />
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <div className={cn("flex items-center gap-4 px-3 py-2.5 transition-opacity", !on && "opacity-50")}>
          <span className="w-20 shrink-0 text-muted-foreground">Volume</span>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={shown}
            onChange={(e) => setDragging(Number(e.target.value))}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
            aria-label="Volume"
            // Drawn here, not WebKit's own slider (which outlines the bar in white): the filled part sky, the rest muted.
            style={{ background: `linear-gradient(to right, var(--color-sky-500, #0ea5e9) ${((shown - 5) / 95) * 100}%, var(--muted) 0)` }}
            className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 [&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-sm"
          />
          {/* Left-aligned, so the gap to the bar stays the same from 5% to 100%. */}
          <span className="-ml-1 w-8 shrink-0 text-xs text-muted-foreground tabular-nums">{shown}%</span>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        It plays through the Mac's current sound output, so the Mac's own volume matters too.
      </p>
    </>
  );
}

function BrowserSection() {
  const target = useLinkTarget();
  const sleep = useBrowserSleep();
  return (
    <>
      <SectionTitle title="Browser" description="The browser tabs inside a task." />
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Links</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <ChoiceRow<LinkTarget> label="A click opens" value={target} options={LINK_TARGETS} onChange={setLinkTarget} />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {target === "beside"
            ? "As a browser tab in the task's side panel, so the chat stays in view."
            : "In your default browser, outside Kuroko."}{" "}
          A page that's already open in the task is switched to rather than opened twice. ⌘-click opens it in the background.
          In a terminal, links need ⌘-click (hold ⌘ to see them), so a plain click can still select text. Right-click a link
          in a chat to open it in your default browser or copy it.
        </p>
      </div>
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Other tasks' pages</h3>
      <div className="mb-6 divide-y rounded-lg border text-sm">
        <ChoiceRow<BrowserSleep> label="Sleep after" value={sleep} options={BROWSER_SLEEPS} onChange={setBrowserSleep} />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          When you switch to another task, its browser tabs stay loaded in the background, so coming back finds each page as
          you left it.{" "}
          {sleep === "never"
            ? "They're kept until Kuroko quits, which uses more memory with many tabs open."
            : "One you haven't come back to in that time sleeps to free memory, and loads again when you return."}{" "}
          Closing a tab or deleting its task closes its page at once.
        </p>
      </div>
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Favourites</h3>
      <p className="mb-2 text-xs text-muted-foreground">
        On every new browser tab, in every task, and suggested as you type an address.
      </p>
      <FavoritesSettings />
      <h3 className="mt-6 mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Address bar</h3>
      <HistoryRow />
      <h3 className="mt-6 mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Logins</h3>
      <CookiesRow />
    </>
  );
}

/**
 * Clearing the browser tabs' cookies: signs them out of most sites (logins are shared
 * by every tab in every task). Asks first. Kuroko's own settings aren't touched.
 */
function CookiesRow() {
  const [state, setState] = useState<"idle" | "confirm" | "working" | { done: number } | { error: string }>("idle");
  const clear = async () => {
    setState("working");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      setState({ done: await invoke<number>("browser_clear_cookies") });
    } catch (err) {
      setState({ error: errorText(err) });
    }
  };
  return (
    <div className="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm">
      <div className="min-w-0 flex-1">
        <div>Cookies</div>
        <p className="text-xs text-muted-foreground">
          {typeof state === "object" && "done" in state
            ? `Cleared ${state.done} cookie${state.done === 1 ? "" : "s"}: the browser tabs are signed out of sites.`
            : typeof state === "object"
              ? `Couldn't clear them: ${state.error}`
              : "Clearing them signs every browser tab, in every task, out of the sites you're logged in to. Your favourites, history and settings stay."}
        </p>
      </div>
      {state === "confirm" ? (
        <span className="flex shrink-0 items-center gap-1.5">
          <button onClick={() => setState("idle")} className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted">
            Cancel
          </button>
          <button onClick={() => void clear()} className="rounded-md bg-red-500/90 px-2.5 py-1 text-xs text-white hover:bg-red-500">
            Sign out of all sites
          </button>
        </span>
      ) : (
        <button
          disabled={state === "working"}
          onClick={() => setState("confirm")}
          className="shrink-0 rounded-md border px-2.5 py-1 text-xs transition-colors hover:bg-muted disabled:opacity-40"
        >
          {state === "working" ? "Clearing…" : "Clear cookies"}
        </button>
      )}
    </div>
  );
}

/** The pages the address bar remembers (to suggest), and clearing them. */
function HistoryRow() {
  const [count, setCount] = useState(historySize);
  return (
    <div className="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm">
      <div className="min-w-0 flex-1">
        <div>Browsing history</div>
        <p className="text-xs text-muted-foreground">
          {count ? `${count} page${count === 1 ? "" : "s"} remembered on this Mac. ` : "Nothing remembered yet. "}A page is suggested
          once you've visited it twice, most visited first. Searches are suggested by Google, from what you type in the address bar.
        </p>
      </div>
      <button
        disabled={!count}
        onClick={() => {
          clearHistory();
          setCount(0);
        }}
        className="shrink-0 rounded-md border px-2.5 py-1 text-xs transition-colors hover:bg-muted disabled:opacity-40"
      >
        Clear
      </button>
    </div>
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

/** Where Kuroko clones repositories it doesn't find on this Mac (Settings → Storage & folders). */
function CloneFolder({ agentSettings }: { agentSettings: AgentSettings }) {
  const [error, setError] = useState<string | null>(null);
  const save = (change: Partial<AgentSettings>) => {
    setError(null);
    void daemon.setAgentSettings(change).catch((err) => setError(errorText(err)));
  };
  return (
    <>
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
      {error && <p className="mb-6 text-sm text-red-400">{error}</p>}
    </>
  );
}

/** Settings → Models: which models the pickers offer, favourites, names and custom IDs. */
function ModelsSection() {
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
  return (
    <>
      <SectionTitle title="Models" description="The models each chat's picker offers. The default for new chats is under Claude & chats." />
      <ModelSettings models={models} />
      {error && <p className="mb-6 text-sm text-red-400">{error}</p>}
    </>
  );
}

function ClaudeSection({ agentSettings, account }: { agentSettings: AgentSettings; account: ClaudeAccount | null }) {
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<ChatModel[] | null>(null);
  // Through a gateway: the ID each choice runs (what a short name like "opus" resolves to on
  // this Mac, an organisation's profile included), and what the organisation sets.
  const [gateway, setGateway] = useState<GatewayModels | null>(null);
  useEffect(() => {
    let cancelled = false;
    daemon
      .gatewayModels()
      .then((g) => !cancelled && setGateway(g))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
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
  /** A choice's name, with the model it runs on the gateway ("Default · Sonnet 5.5 (claude-sonnet-5-5)"). */
  const labelOf = (value: string, name: string) => {
    // A custom model's value is the gateway's ID itself.
    const id = gateway?.gateway ? (gatewayIdOf(gateway, value).id ?? (/[/@]/.test(value) ? value : null)) : null;
    if (!id) return name;
    const short = id.replace(/^@[^/]+\//, "").replace(/^(us|eu|apac|global)\.anthropic\./, "");
    return value === "default" ? `${name} · ${modelName(id)} (${short})` : `${name} (${short})`;
  };
  const modelOptions: [string, string][] = pickerModels?.length
    ? pickerModels.map((m) => [m.value, labelOf(m.value, m.value === "default" ? "Default" : m.displayName)])
    : [["default", labelOf("default", "Default")]];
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
      <SectionTitle title="Claude & chats" description="How agents run in every chat. Which models the pickers offer is under Models." />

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

      <GatewaySection />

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
        {gateway?.managedCompactWindow != null && (
          <p className="px-3 py-2.5 text-xs leading-relaxed text-violet-300">
            Your organisation sets this for Claude Code on this Mac: chats compact at{" "}
            {gateway.managedCompactWindow.toLocaleString()} tokens, whatever is picked here.
          </p>
        )}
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
        <ClaudeRow />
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
      {version && <ReleaseNotes version={version} />}
    </>
  );
}

/** A release's changes, one short line each; the full notes are on GitHub. */
function Headlines({ release }: { release: (typeof RELEASES)[number] }) {
  const lines = headlines(release.notes);
  return (
    <div className="text-sm">
      <ul className="space-y-1">
        {lines.map((l, i) => (
          <li key={i} className="flex gap-2">
            <span className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
            <Markdown text={l} drafts={false} className="min-w-0 [&_p]:m-0" />
          </li>
        ))}
      </ul>
      <button onClick={() => openExternally(releaseUrl(release.version))} className="mt-2 text-xs text-muted-foreground transition-colors hover:text-foreground">
        Details on GitHub ↗
      </button>
    </div>
  );
}

/** Settings → About: this version's release notes, and the earlier ones folded away. */
function ReleaseNotes({ version }: { version: string }) {
  const [earlier, setEarlier] = useState(false);
  const i = RELEASES.findIndex((r) => r.version === version);
  // A build newer than the changelog's last release (development): the latest notes.
  const current = RELEASES[i < 0 ? 0 : i];
  if (!current) return null;
  const rest = RELEASES.slice((i < 0 ? 0 : i) + 1);
  return (
    <div className="mt-8">
      <div className="mb-3 flex items-baseline gap-2">
        <h3 className="text-sm font-medium">What's new in v{current.version}</h3>
        {current.date && <span className="text-xs text-muted-foreground">{current.date}</span>}
        <button onClick={() => openExternally(RELEASES_URL)} className="ml-auto text-xs text-muted-foreground transition-colors hover:text-foreground">
          All releases on GitHub ↗
        </button>
      </div>
      <div className="rounded-lg border px-4 py-3">
        <Headlines release={current} />
      </div>
      {rest.length > 0 && (
        <>
          <button
            onClick={() => setEarlier((e) => !e)}
            className="mt-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {earlier ? "Hide earlier versions" : `Earlier versions (${rest.length})`}
          </button>
          {earlier && (
            <div className="mt-3 space-y-6">
              {rest.map((r) => (
                <div key={r.version}>
                  <div className="mb-2 flex items-baseline gap-2">
                    <h4 className="text-sm font-medium">v{r.version}</h4>
                    {r.date && <span className="text-xs text-muted-foreground">{r.date}</span>}
                  </div>
                  <div className="rounded-lg border px-4 py-3">
                    <Headlines release={r} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const INSTALL_CLAUDE = "curl -fsSL https://claude.ai/install.sh | bash";

function olderThan(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) < 0;
}

/**
 * Settings → About: the Claude Code chats run. Yours (it updates itself) when it's at least as
 * new as Kuroko's built-in copy, which only changes when Kuroko updates. Says when a newer one is out.
 */
function ClaudeRow() {
  const [info, setInfo] = useState<ClaudeCodeInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    daemon.claudeInfo().then(setInfo).catch((err) => setFailed(errorText(err)));
  }, []);
  const update = async () => {
    setUpdating(true);
    setFailed(null);
    setDone(null);
    try {
      const r = await daemon.updateClaude();
      setInfo(r.info);
      setDone(r.message);
    } catch (err) {
      setFailed(errorText(err));
    } finally {
      setUpdating(false);
    }
  };
  if (!info) return <Row label="Claude Code" value={failed ? `Couldn't tell: ${failed}` : "…"} />;
  const current = info.using === "yours" && info.yours ? info.yours.version : info.bundled;
  const behind = !!info.latest && olderThan(current, info.latest);
  const value = info.using === "yours" ? `${current}, your own (updates itself)` : `${current}, Kuroko's built-in copy`;
  const note =
    info.using === "yours"
      ? `Kuroko's built-in copy is ${info.bundled}, used only when yours is older than it.`
      : info.yours
        ? `Your own (${info.yours.version}) is older than Kuroko's, so chats use Kuroko's. Update yours to use it again.`
        : "The built-in copy updates only when Kuroko does. Install Claude Code for one that keeps itself up to date (Kuroko uses it once it's at least as new).";
  return (
    <div className="flex gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">Claude Code</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2">
          <span>{value}</span>
          {info.latest &&
            (behind ? (
              <span className="text-xs text-amber-400">{info.latest} is out</span>
            ) : (
              <span className="text-xs text-emerald-400">Up to date</span>
            ))}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
        {!info.yours && (
          <div className="mt-1.5 flex items-center gap-2">
            <code className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{INSTALL_CLAUDE}</code>
            <button
              onClick={() => {
                void navigator.clipboard.writeText(INSTALL_CLAUDE);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="shrink-0 text-xs text-sky-400 hover:underline"
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <span className="shrink-0 text-xs text-muted-foreground">then run it in Terminal</span>
          </div>
        )}
        {done && <p className="mt-1 text-xs text-emerald-400 duration-200 animate-in fade-in-0">{done}</p>}
        {failed && <p className="mt-1 text-xs text-red-400">{failed}</p>}
      </div>
      {info.yours && (behind || info.using === "bundled") && (
        <button
          onClick={() => void update()}
          disabled={updating}
          title="Runs claude update"
          className="flex h-fit shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted disabled:opacity-60"
        >
          <RefreshCw className={cn("size-3.5", updating && "animate-spin")} /> {updating ? "Updating…" : "Update Claude Code"}
        </button>
      )}
    </div>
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
            ? state.rechecking
              ? `${state.version} is ready · checking for a newer one…`
              : `${state.version} is ready${state.note ? ` · ${state.note}` : ""}`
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
      {state.status === "ready" && (
        <button
          onClick={() => void recheckUpdate()}
          disabled={state.rechecking}
          title="Look for a newer version than the one ready"
          className="flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted disabled:opacity-60"
        >
          <RefreshCw className={cn("size-3.5", state.rechecking && "animate-spin")} /> Check again
        </button>
      )}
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
