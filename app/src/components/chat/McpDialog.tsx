import { useCallback, useEffect, useState } from "react";
import { Loader2, RotateCcw, SquareTerminal } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import { isConnector, openConnectorSettings } from "@/lib/mcp";
import { StatusMark } from "@/components/McpSettings";
import type { McpServer } from "@/types";

export const MCP_STATUS: Record<McpServer["status"], { label: string; dot: string }> = {
  connected: { label: "Connected", dot: "bg-emerald-400" },
  pending: { label: "Connecting…", dot: "bg-sky-400 animate-pulse" },
  "needs-auth": { label: "Needs login", dot: "bg-amber-400" },
  failed: { label: "Failed", dot: "bg-red-400" },
  disabled: { label: "Off", dot: "bg-muted-foreground/50" },
};

/**
 * /mcp: the chat's MCP servers (from ~/.claude.json, settings and the project's
 * .mcp.json, as in Claude Code), with Reconnect and an on/off switch. Logging in
 * (OAuth) needs Claude Code's own /mcp, so that opens in a terminal.
 */
export function McpDialog({
  chatId,
  taskId,
  open,
  onOpenChange,
  onShowTerminal,
}: {
  chatId: string;
  taskId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onShowTerminal: (session: string) => void;
}) {
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    daemon
      .chatMcp(chatId)
      .then(setServers)
      .catch((err) => setError(errorText(err)));
  }, [chatId]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    load();
    // Servers connect in the background: refresh while any is still connecting.
    const id = setInterval(load, 2_000);
    return () => clearInterval(id);
  }, [open, load]);

  const act = (name: string, run: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    run()
      .catch((err) => setError(errorText(err)))
      .finally(() => {
        setBusy(null);
        load();
      });
  };

  const logIn = (server: McpServer) => {
    if (isConnector(server)) return openConnectorSettings();
    onOpenChange(false);
    void daemon
      .runInTerminal(taskId, "claude /mcp")
      .then(onShowTerminal)
      .catch((err) => setError(errorText(err)));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>MCP servers</DialogTitle>
          <DialogDescription>
            From Claude Code's settings (<code>claude mcp add</code>, <code>~/.claude.json</code>, the project's{" "}
            <code>.mcp.json</code>). Turning one off lasts for this chat's session.
          </DialogDescription>
        </DialogHeader>
        {!servers && !error && (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Asking Claude Code…
          </div>
        )}
        {servers?.length === 0 && <p className="py-2 text-sm text-muted-foreground">No MCP servers are set up.</p>}
        {servers && servers.length > 0 && (
          <ul className="divide-y rounded-lg border text-sm">
            {servers.map((s) => {
              const st = MCP_STATUS[s.status] ?? MCP_STATUS.failed;
              const on = s.status !== "disabled";
              return (
                <li key={s.name} className="flex items-start gap-3 px-3 py-2.5">
                  <StatusMark status={s.status} dot={st.dot} label={st.label} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="font-medium">{s.name}</span>
                      <span className={cn("text-xs", s.status === "failed" ? "text-red-400" : s.status === "needs-auth" ? "text-amber-400" : "text-muted-foreground")}>
                        {st.label}
                        {s.status === "connected" && s.tools > 0 && ` · ${s.tools} tool${s.tools === 1 ? "" : "s"}`}
                      </span>
                    </div>
                    {s.target && <p className="truncate font-mono text-[11px] text-muted-foreground" title={s.target}>{s.target}</p>}
                    {s.error && <p className="mt-0.5 text-xs text-red-400/90">{s.error}</p>}
                    {s.scope && <p className="text-[11px] text-muted-foreground/70">{s.scope}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {s.status === "needs-auth" && (
                      <button
                        onClick={() => logIn(s)}
                        title={isConnector(s) ? "Link it in claude.ai's connector settings" : "Log in with Claude Code's /mcp, in a terminal"}
                        className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
                      >
                        <SquareTerminal className="size-3.5" /> Log in
                      </button>
                    )}
                    {on && (
                      <button
                        onClick={() => act(s.name, () => daemon.mcpReconnect(chatId, s.name))}
                        disabled={busy === s.name}
                        title="Reconnect"
                        className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                      >
                        {busy === s.name ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                      </button>
                    )}
                    <button
                      role="switch"
                      aria-checked={on}
                      onClick={() => act(s.name, () => daemon.mcpToggle(chatId, s.name, !on))}
                      disabled={busy === s.name}
                      title={on ? "Turn off" : "Turn on"}
                      className={cn("relative h-5 w-9 rounded-full transition-colors disabled:opacity-50", on ? "bg-sky-500" : "bg-muted")}
                    >
                      <span className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform", on && "translate-x-4")} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {error && <p className="text-sm text-red-400">{error}</p>}
        <p className="text-xs text-muted-foreground">
          To add or remove servers, use <code>claude mcp add</code> / <code>claude mcp remove</code> in a terminal; new
          chats pick them up.
        </p>
      </DialogContent>
    </Dialog>
  );
}
