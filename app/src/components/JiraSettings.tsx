import { useState } from "react";
import { CheckCircle2, CircleAlert, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { daemon, errorText } from "@/lib/daemon";
import { refreshJira, setJiraStatus, useJiraStatus } from "@/lib/jira";

/**
 * Settings → Jira: connect with your site, email and an API token (kept in the Keychain; only
 * its last 4 characters come back), or disconnect. Once connected, Issues shows in the sidebar.
 */
export function JiraSettings() {
  const status = useJiraStatus();
  const [site, setSite] = useState("");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setJiraStatus(await daemon.jiraConnect(site, email, token));
      setToken("");
      setReplacing(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await daemon.jiraDisconnect();
      await refreshJira();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!status) return <p className="text-xs text-muted-foreground">Loading…</p>;

  if (status.connected && !replacing) {
    const saved = status.savedAt ? new Date(status.savedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null;
    return (
      <div className="space-y-3">
        <div className="rounded-lg border px-3 py-2.5 text-sm">
          <div className="flex items-center gap-2">
            {status.refused ? <CircleAlert className="size-4 shrink-0 text-red-400" /> : <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />}
            <span className="min-w-0 flex-1 truncate font-medium">{status.site?.replace(/^https:\/\//, "")}</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {status.email} · token ending {status.tokenLast4}
            {saved && `, saved ${saved}`}
          </p>
          {status.refused && (
            <p className="mt-2 text-xs text-red-400">Jira refused this token: it has expired or been revoked. Make a new one and reconnect.</p>
          )}
        </div>
        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={() => {
              setSite(status.site ?? "");
              setEmail(status.email ?? "");
              setReplacing(true);
            }}
            disabled={busy}
            variant={status.refused ? "default" : "outline"}
          >
            {status.refused ? "Reconnect" : "Replace token"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void disconnect()} disabled={busy}>
            Disconnect
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Disconnecting removes the token from the Keychain and hides Issues from the sidebar.</p>
      </div>
    );
  }

  return (
    <form onSubmit={connect} className="space-y-3">
      <div className="space-y-1.5">
        <label htmlFor="jira-site" className="text-xs font-medium">
          Site
        </label>
        <Input id="jira-site" placeholder="your-team.example.net" value={site} onChange={(e) => setSite(e.target.value)} autoComplete="off" spellCheck={false} />
        <p className="text-xs text-muted-foreground">Your Jira Cloud address, as it shows in your browser.</p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="jira-email" className="text-xs font-medium">
          Email
        </label>
        <Input id="jira-email" type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" spellCheck={false} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="jira-token" className="text-xs font-medium">
          API token
        </label>
        <Input id="jira-token" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} />
        <p className="text-xs text-muted-foreground">
          Make one in your Jira account settings: your profile picture → Manage account → Security → API tokens. It's checked with Jira, then kept in the Keychain. Kuroko reads your tickets, and posts the comments you write on the Issues page; it changes nothing else.
        </p>
      </div>
      {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !site.trim() || !email.trim() || !token.trim()}>
          {busy ? <><Loader2 className="size-3.5 animate-spin" /> Checking…</> : "Connect"}
        </Button>
        {replacing && (
          <Button type="button" size="sm" variant="ghost" onClick={() => (setReplacing(false), setToken(""), setError(null))} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
