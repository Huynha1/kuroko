import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { homeDir, join } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowLeft, Bot, FolderOpen, Info, Keyboard, Palette, Search, Settings } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Connection } from "@/hooks/useDaemonState";

type Section = "shortcuts" | "appearance" | "claude" | "about";

const SECTIONS: { id: Section; label: string; icon: typeof Keyboard }[] = [
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "appearance", label: "Appearance", icon: Palette },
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
  section: requested,
  closing,
  onBack,
}: {
  connection: Connection;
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
          <div className="mx-auto max-w-2xl p-6">
            {section === "shortcuts" && <ShortcutGuide />}
            {section === "appearance" && <AppearanceSection />}
            {section === "claude" && <ClaudeSection />}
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

function ClaudeSection() {
  return (
    <>
      <SectionTitle title="Claude & providers" description="Arrives with Phase 4, when chats run the agent." />
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
        <li>Claude login status, default model and permission mode</li>
        <li>Which skills, plugins and MCP servers agents load (a lean setup uses less of your limit)</li>
        <li>Portkey gateway, with the key kept in the macOS Keychain; a provider per project</li>
        <li>The status line under each chat: what it shows, and warning levels</li>
        <li>Usage per day, task and project; how many agents may run at once</li>
      </ul>
    </>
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
