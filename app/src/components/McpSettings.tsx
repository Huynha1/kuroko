import { useCallback, useEffect, useState } from "react";
import { KeyRound, Loader2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { MCP_STATUS, canLogInAgain } from "@/components/chat/McpDialog";
import { McpSignInDialog, type SignInRequest } from "@/components/McpSignIn";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import { isConnector } from "@/lib/mcp";
import type { AgentSettings, McpServer } from "@/types";

type Transport = "http" | "sse" | "stdio";

/**
 * Settings → MCP servers: Claude Code's servers outside any chat, with their
 * state. Adding and removing run `claude mcp add` / `remove`, so they're shared
 * with the CLI and other apps. Logging in (OAuth) opens the sign-in page in the browser.
 */
export function McpSection({ agentSettings }: { agentSettings: AgentSettings }) {
  const everywhere = agentSettings.mcpScope === "all";
  const setScope = (mcpScope: AgentSettings["mcpScope"]) => void daemon.setAgentSettings({ mcpScope }).catch((err) => setError(errorText(err)));
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [settling, setSettling] = useState(true);
  const [signIn, setSignIn] = useState<SignInRequest | null>(null);

  const load = useCallback(() => {
    daemon
      .mcpList()
      .then(({ servers: list, settling: more }) => {
        setServers(list);
        setSettling(more);
        setError(null);
      })
      .catch((err) => setError(errorText(err)));
  }, []);

  useEffect(() => {
    load();
    // Servers connect in the background: keep the states current while the page is open.
    const id = setInterval(load, 1_500);
    return () => clearInterval(id);
  }, [load]);

  const act = (name: string, run: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    run()
      .catch((err) => setError(errorText(err)))
      .finally(() => {
        setBusy(null);
        setConfirm(null);
        load();
      });
  };

  return (
    <>
      <McpSignInDialog
        request={signIn}
        servers={() => daemon.mcpList().then((r) => r.servers)}
        onClose={() => {
          setSignIn(null);
          load();
        }}
      />
      <p className="mb-4 text-sm text-muted-foreground">
        The MCP servers Claude Code is set up with, from <code>~/.claude.json</code> and your settings. Changes here are the
        same as <code>claude mcp add</code> / <code>remove</code>, so the CLI sees them too. Chats pick them up when they
        next start; a chat's <code>/mcp</code> shows its own servers (including the project's <code>.mcp.json</code>).
      </p>

      {/* Where turning a server off (or on) applies: the task it's done in, or every task. */}
      <div className="mb-5 rounded-lg border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium">Turning a server off applies to</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {everywhere
                ? "Every task, new ones too: switch servers off below or in any chat's /mcp. A chat applies the list to its task when it starts."
                : "The task it's done in (all its chats): each task keeps its own, and new tasks start with every server on."}
            </p>
          </div>
          <div role="radiogroup" className="flex shrink-0 rounded-md bg-muted/60 p-0.5 text-xs">
            {(
              [
                ["task", "This task"],
                ["all", "All tasks"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                role="radio"
                aria-checked={agentSettings.mcpScope === v}
                onClick={() => setScope(v)}
                className={cn("rounded px-2.5 py-1 transition-colors", agentSettings.mcpScope === v ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Servers</h3>
        {!adding && (
          <button
            onClick={() => setAdding(true)}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
          >
            <Plus className="size-3.5" /> Add server
          </button>
        )}
      </div>

      {adding && (
        <AddServer
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            load();
          }}
        />
      )}

      <div className="mb-6 rounded-lg border text-sm">
        {!servers && !error && (
          <div className="flex items-center gap-2 px-3 py-3 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Asking Claude Code…
          </div>
        )}
        {servers?.length === 0 && <p className="px-3 py-3 text-muted-foreground">No MCP servers yet.</p>}
        {servers && servers.length > 0 && (
          <ul className="divide-y">
            {servers.map((s) => {
              const st = MCP_STATUS[s.status] ?? MCP_STATUS.failed;
              const removable = !s.scope || ["user", "local", "project"].includes(s.scope);
              return (
                <li key={s.name} className="flex items-start gap-3 px-3 py-2.5">
                  <StatusMark status={s.status} dot={st.dot} label={st.label} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium">{s.name}</span>
                      <span
                        className={cn(
                          "text-xs",
                          s.status === "failed" ? "text-red-400" : s.status === "needs-auth" ? "text-amber-400" : "text-muted-foreground",
                        )}
                      >
                        {st.label}
                        {s.status === "connected" && s.tools > 0 && ` · ${s.tools} tool${s.tools === 1 ? "" : "s"}`}
                      </span>
                      {s.scope && <span className="text-[11px] text-muted-foreground/70">{s.scope}</span>}
                    </div>
                    {s.target && (
                      <p className="truncate font-mono text-[11px] text-muted-foreground" title={s.target}>
                        {s.target}
                      </p>
                    )}
                    {s.error && <p className="mt-0.5 text-xs text-red-400/90">{s.error}</p>}

                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {busy === s.name ? (
                      <Loader2 className="m-1.5 size-4 animate-spin text-muted-foreground" />
                    ) : confirm === s.name ? (
                      <>
                        <button
                          onClick={() => act(s.name, () => daemon.mcpRemove(s.name, s.scope))}
                          className="rounded-md bg-red-500/15 px-2 py-1 text-xs text-red-400 transition-colors hover:bg-red-500/25"
                        >
                          Remove
                        </button>
                        <button onClick={() => setConfirm(null)} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted">
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        {s.status === "needs-auth" && (
                          <button
                            onClick={() => setSignIn({ name: s.name, step: "start", connector: isConnector(s) })}
                            title={isConnector(s) ? "Connect it: tries here first, else on claude.ai" : "Opens the server's sign-in page in your browser"}
                            className="rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
                          >
                            Log in
                          </button>
                        )}
                        {canLogInAgain(s) && (
                          <IconBtn
                            title="Log in again: forgets this server's login and signs in afresh (another account, or a login that stopped working)"
                            onClick={() => setSignIn({ name: s.name, step: "again" })}
                          >
                            <KeyRound className="size-3.5" />
                          </IconBtn>
                        )}
                        {everywhere && (
                          <button
                            role="switch"
                            aria-checked={!agentSettings.mcpOff.includes(s.name)}
                            onClick={() => act(s.name, () => daemon.mcpSetEverywhere(s.name, agentSettings.mcpOff.includes(s.name)))}
                            title={agentSettings.mcpOff.includes(s.name) ? "Off in every task: turn on" : "On in every task: turn off"}
                            className={cn("relative mx-1 h-5 w-9 rounded-full transition-colors", agentSettings.mcpOff.includes(s.name) ? "bg-muted" : "bg-sky-500")}
                          >
                            <span className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform", !agentSettings.mcpOff.includes(s.name) && "translate-x-4")} />
                          </button>
                        )}
                        <IconBtn title="Reconnect" onClick={() => act(s.name, () => daemon.mcpSettingsReconnect(s.name))}>
                          <RotateCcw className="size-3.5" />
                        </IconBtn>
                        {removable && (
                          <IconBtn title="Remove" onClick={() => setConfirm(s.name)}>
                            <Trash2 className="size-3.5" />
                          </IconBtn>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {servers && (settling || servers.some((s) => s.status === "pending")) && (
          <div className={cn("flex items-center gap-2 px-3 py-2.5 text-xs text-muted-foreground", servers.length > 0 && "border-t")}>
            <Loader2 className="size-3.5 animate-spin" />
            {settling
              ? "Loading servers… claude.ai connectors and plugins can take a few seconds to appear."
              : `Connecting ${servers.filter((s) => s.status === "pending").length} of ${servers.length}…`}
          </div>
        )}
        {error && <p className="px-3 py-2.5 text-sm text-red-400">{error}</p>}
      </div>
    </>
  );
}

/** A coloured dot for the server's state; a spinner while it's connecting. */
export function StatusMark({ status, dot, label }: { status: McpServer["status"]; dot: string; label: string }) {
  if (status === "pending") return <Loader2 className="mt-1 size-3 shrink-0 animate-spin text-sky-400" aria-label={label} />;
  return <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", dot)} title={label} />;
}

function IconBtn({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  );
}

function AddServer({ onCancel, onAdded }: { onCancel: () => void; onAdded: () => void }) {
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<Transport>("http");
  const [target, setTarget] = useState("");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stdio = transport === "stdio";

  const submit = () => {
    const lines = extra.split("\n").map((l) => l.trim()).filter(Boolean);
    setBusy(true);
    setError(null);
    daemon
      .mcpAdd({ name: name.trim(), transport, target: target.trim(), headers: stdio ? [] : lines, env: stdio ? lines : [] })
      .then(onAdded)
      .catch((err) => setError(errorText(err)))
      .finally(() => setBusy(false));
  };

  const field = "w-full rounded-md border bg-transparent px-2 py-1 text-sm outline-none focus:border-sky-500/70";
  return (
    <div className="mb-3 space-y-2.5 rounded-lg border p-3 text-sm">
      <div className="flex gap-2">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. github" spellCheck={false} className={cn(field, "flex-1")} />
        <div className="flex shrink-0 rounded-md border p-0.5">
          {(
            [
              ["http", "HTTP"],
              ["sse", "SSE"],
              ["stdio", "Command"],
            ] as [Transport, string][]
          ).map(([v, label]) => (
            <button
              key={v}
              onClick={() => setTransport(v)}
              className={cn("rounded px-2 py-0.5 text-xs transition-colors", transport === v ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <input
        value={target}
        onChange={(e) => setTarget(e.target.value)}
        placeholder={stdio ? "Command, e.g. npx -y @modelcontextprotocol/server-filesystem ~/notes" : "URL, e.g. https://mcp.example.com/mcp"}
        spellCheck={false}
        className={cn(field, "font-mono text-xs")}
      />
      <textarea
        value={extra}
        onChange={(e) => setExtra(e.target.value)}
        rows={2}
        placeholder={stdio ? "Environment, one per line: API_KEY=…" : "Headers, one per line: Authorization: Bearer ${MY_TOKEN}"}
        spellCheck={false}
        className={cn(field, "resize-y font-mono text-xs")}
      />
      <p className="text-xs text-muted-foreground">
        Added for every project (user scope). <code>{"${VAR}"}</code> in a header or value is read from your environment when
        the server starts, so the secret itself needn't be stored here. Servers that use a browser login (OAuth) need no
        header: log in from a chat's /mcp afterwards.
      </p>
      {error && <p className="whitespace-pre-wrap text-xs text-red-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted">
          Cancel
        </button>
        <button
          onClick={submit}
          disabled={busy || !name.trim() || !target.trim()}
          className="flex items-center gap-1.5 rounded-md bg-sky-500/90 px-2.5 py-1 text-xs text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
        >
          {busy && <Loader2 className="size-3.5 animate-spin" />} Add
        </button>
      </div>
    </div>
  );
}
