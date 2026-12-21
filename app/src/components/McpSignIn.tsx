import { bringToFront } from "@/lib/bringToFront";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { daemon, errorText } from "@/lib/daemon";
import { openExternally } from "@/lib/links";
import { openConnectorSettings } from "@/lib/mcp";
import type { McpServer } from "@/types";

export interface SignInRequest {
  name: string;
  /** "again": forget the stored login first (to log in as someone else, or fix a stale one). */
  step: "start" | "again";
  /** A claude.ai connector: if Claude Code can't log it in, it's connected on claude.ai instead. */
  connector?: boolean;
}

/**
 * Logging in to an MCP server (OAuth) without a terminal: Claude Code gives a sign-in page,
 * opened in the browser; once you've signed in there it stores the login and connects the
 * server, which this watches for. If the browser can't get back to Claude Code (an error
 * page), pasting that page's address finishes it.
 */
export function McpSignInDialog({
  request,
  chatId,
  servers,
  onClose,
}: {
  request: SignInRequest | null;
  /** The chat whose Claude Code logs in; none: Settings'. */
  chatId?: string;
  /** Read again every 2 s: the server's state, to see the login land. */
  servers: () => Promise<McpServer[]>;
  onClose: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<"starting" | "waiting" | "done">("starting");
  const [error, setError] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  // A connector linked on claude.ai (Claude Code couldn't log it in): what to click there.
  const [onClaudeAi, setOnClaudeAi] = useState(false);
  const serversRef = useRef(servers);
  serversRef.current = servers;
  const name = request?.name;

  // Start the login, and open its page.
  useEffect(() => {
    if (!request) return;
    let gone = false;
    setUrl(null);
    setPhase("starting");
    setError(null);
    setPasted("");
    setOnClaudeAi(false);
    const viaClaudeAi = () => {
      setOnClaudeAi(true);
      setPhase("waiting");
      openConnectorSettings();
    };
    daemon
      .mcpSignIn(request.name, request.step, { chatId })
      .then(({ url }) => {
        if (gone) return;
        if (!url && request.connector) return viaClaudeAi();
        setUrl(url);
        setPhase("waiting");
        if (url) openExternally(url);
      })
      .catch((err) => {
        if (gone) return;
        if (request.connector) viaClaudeAi();
        else setError(errorText(err));
      });
    return () => {
      gone = true;
    };
  }, [request, chatId]);

  // Watch for it to connect.
  useEffect(() => {
    if (!name || phase !== "waiting") return;
    let gone = false;
    const check = () =>
      serversRef.current()
        .then((list) => {
          if (!gone && list.find((s) => s.name === name)?.status === "connected") setPhase("done");
        })
        .catch(() => {});
    const id = setInterval(check, 2_000);
    return () => {
      gone = true;
      clearInterval(id);
    };
  }, [name, phase]);

  // Connected: show it for a moment, then close.
  useEffect(() => {
    if (phase !== "done") return;
    bringToFront();
    const t = setTimeout(onClose, 1_200);
    return () => clearTimeout(t);
  }, [phase, onClose]);

  const submit = () => {
    if (!name || !pasted.trim()) return;
    setSending(true);
    setError(null);
    daemon
      .mcpSignIn(name, "callback", { chatId, callbackUrl: pasted })
      .then(() => setPasted(""))
      .catch((err) => setError(errorText(err)))
      .finally(() => setSending(false));
  };

  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Log in to {name}</DialogTitle>
          <DialogDescription>
            {phase === "done"
              ? "Logged in. The server is connected."
              : onClaudeAi
                ? `This connector is linked on claude.ai. On the page that opened (Plugins), click Connect beside ${name?.replace(/^claude\.ai /, "")} and finish signing in. Kuroko picks it up as soon as it's connected.`
                : url
                ? "Finish signing in on the page that opened in your browser. Kuroko connects the server as soon as you're done."
                : phase === "waiting"
                  ? "Connecting…"
                  : "Asking the server for its sign-in page…"}
          </DialogDescription>
        </DialogHeader>
        {phase === "done" ? (
          <div className="flex items-center gap-2 py-2 text-sm text-emerald-400">
            <Check className="size-4" /> Connected
          </div>
        ) : (
          <>
            {!error && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> {phase === "starting" ? "Starting…" : "Waiting for you to sign in…"}
              </div>
            )}
            {onClaudeAi && (
              <div className="flex gap-1.5">
                <button onClick={openConnectorSettings} className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted">
                  <ExternalLink className="size-3.5" /> Open claude.ai again
                </button>
              </div>
            )}
            {url && (
              <div className="flex gap-1.5">
                <button onClick={() => openExternally(url)} className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted">
                  <ExternalLink className="size-3.5" /> Open the page again
                </button>
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(url);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1_200);
                  }}
                  className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted"
                >
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} Copy link
                </button>
              </div>
            )}
            {url && (
              <form
                className="mt-1 flex flex-col gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                <label className="text-xs text-muted-foreground">
                  The browser ended on an error page (or "can't connect")? Paste that page's address here to finish:
                </label>
                <div className="flex gap-1.5">
                  <input
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                    placeholder="http://localhost:…/callback?code=…"
                    className="min-w-0 flex-1 rounded-md border bg-transparent px-2 py-1 font-mono text-xs outline-none focus:border-ring"
                  />
                  <button type="submit" disabled={!pasted.trim() || sending} className="rounded-md border px-2 py-1 text-xs transition-colors hover:bg-muted disabled:opacity-40">
                    {sending ? <Loader2 className="size-3.5 animate-spin" /> : "Finish"}
                  </button>
                </div>
              </form>
            )}
            {error && <p className="text-xs text-red-400">{error}</p>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
