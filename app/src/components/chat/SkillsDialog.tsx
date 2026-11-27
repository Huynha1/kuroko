import { useEffect, useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { daemon, errorText } from "@/lib/daemon";
import type { ChatCommand } from "@/types";

/**
 * /skills: every skill this chat's Claude Code can use (yours, the project's and
 * plugins'), searchable. Picking one puts "/name " in the message box, ready for
 * its arguments. Claude also picks skills by itself when a message calls for one.
 */
export function SkillsDialog({
  chatId,
  open,
  onOpenChange,
  onPick,
}: {
  chatId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (name: string) => void;
}) {
  const [skills, setSkills] = useState<ChatCommand[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    if (!open) return;
    setFilter("");
    setError(null);
    daemon
      .chatCommands(chatId)
      .then((list) => setSkills(list.filter((c) => !c.builtin)))
      .catch((err) => setError(errorText(err)));
  }, [open, chatId]);

  // Grouped by where they come from: "plugin:skill" names by plugin, the rest as your own.
  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const shown = (skills ?? []).filter((s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));
    const map = new Map<string, ChatCommand[]>();
    for (const s of shown) {
      // MCP servers' prompts ("plugin:vercel:vercel:quick_status (MCP)") go together; plugin skills by plugin.
      const group = / \(MCP\)$/.test(s.name) ? "MCP prompts" : s.name.includes(":") ? s.name.split(":")[0] : "";
      map.set(group, [...(map.get(group) ?? []), s]);
    }
    // Yours first, MCP prompts last, plugins A–Z in between.
    const rank = (g: string) => (g === "" ? 0 : g === "MCP prompts" ? 2 : 1);
    return [...map.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
  }, [skills, filter]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Skills</DialogTitle>
          <DialogDescription>Pick one to use it in your next message. Claude also uses them by itself when a message calls for one.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-md border px-2">
          <Search className="size-3.5 text-muted-foreground" />
          <input
            autoFocus
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              const first = groups[0]?.[1][0];
              if (e.key === "Enter" && first) {
                onPick(first.name.replace(/ \(MCP\)$/, ""));
                onOpenChange(false);
              }
            }}
            placeholder="Search skills"
            className="h-8 flex-1 bg-transparent text-sm outline-none"
          />
        </div>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {!skills && !error && (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Asking Claude Code…
            </div>
          )}
          {error && <p className="py-2 text-sm text-red-400">{error}</p>}
          {skills && groups.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">{skills.length ? "No skills match." : "No skills are installed."}</p>
          )}
          {groups.map(([group, list]) => (
            <div key={group} className="mb-3">
              <div className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                {group || "Yours and the project's"} · {list.length}
              </div>
              <ul>
                {list.map((s) => (
                  <li key={s.name}>
                    {/* A div, not a button: WebKit sizes a <button> by its full text, so a clamped
                        description left a large gap under each row. */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        onPick(s.name.replace(/ \(MCP\)$/, ""));
                        onOpenChange(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" && e.key !== " ") return;
                        e.preventDefault();
                        onPick(s.name.replace(/ \(MCP\)$/, ""));
                        onOpenChange(false);
                      }}
                      className="block w-full cursor-pointer rounded-md px-2 py-1.5 text-left transition-colors outline-none hover:bg-muted focus-visible:bg-muted"
                    >
                      <div className="truncate font-mono text-xs">
                        /{s.name}
                        {s.argumentHint && <span className="text-muted-foreground"> {s.argumentHint}</span>}
                      </div>
                      {s.description && (
                        <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground" title={s.description}>
                          {s.description}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
