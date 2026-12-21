// Settings → Claude & chats → Gateway: the Portkey gateways Claude Code can go through, each
// with its own key and budget. Set or replace a key (checked with the gateway, then kept in the
// Keychain), and switch which gateway Claude Code uses. None are built in: Add gateway writes
// them to ~/.agent-orchestrator/gateways.json, on this Mac only. Shown once there's a gateway,
// or Claude Code goes through one.

import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Check, ExternalLink, KeyRound, Loader2, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { daemon, errorText } from "@/lib/daemon";
import { openExternally } from "@/lib/links";
import { budgetColor, periodWord, usePortkeyGateways } from "@/lib/statusLine";
import { cn } from "@/lib/utils";
import type { GatewayInput, ModelSettingCheck, ModelSettingsCheck, PortkeyGateway } from "@/types";
import { modelName } from "@/components/chat/ChatControls";
import { keyAge } from "@/lib/keyAge";
import { keyDaysLeft, keyExpiresText, takeGatewayFocus } from "@/lib/keyBadge";

export function GatewaySection() {
  const { list: gateways, toAdd } = usePortkeyGateways();
  const [editing, setEditing] = useState<PortkeyGateway | null>(null);
  const [forgetting, setForgetting] = useState<PortkeyGateway | null>(null);
  const [removing, setRemoving] = useState<PortkeyGateway | null>(null);
  const [adding, setAdding] = useState<Partial<GatewayInput> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switched, setSwitched] = useState<string | null>(null);
  // The status line's key badge asked for a gateway: scroll to its row and light it up (and
  // open Replace key for a key that's expiring or refused).
  const [lit, setLit] = useState<string | null>(null);
  const latest = useRef(gateways);
  latest.current = gateways;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const focus = () => {
      const t = takeGatewayFocus();
      if (!t) return;
      const list = latest.current;
      const g = list.find((x) => x.id === t.gateway) ?? list.find((x) => x.active);
      if (!g) return;
      setLit(g.id);
      // After Settings has opened and laid out.
      setTimeout(() => document.querySelector(`[data-gateway="${g.id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 120);
      if (t.replace) setEditing(g);
      clearTimeout(timer);
      timer = setTimeout(() => setLit(null), 2500);
    };
    focus();
    window.addEventListener("ao:gateway-focus", focus);
    return () => {
      window.removeEventListener("ao:gateway-focus", focus);
      clearTimeout(timer);
    };
  }, []);
  if (!gateways.length && !toAdd) return null;
  const active = gateways.find((g) => g.active);
  const importable = gateways.find((g) => g.canImport);

  const run = (what: string, fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(what);
    setError(null);
    fn()
      .then(() => after?.())
      .catch((err) => setError(errorText(err)))
      .finally(() => setBusy(null));
  };

  return (
    <>
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Gateway</h3>
      <div className="mb-6 rounded-lg border text-sm">
        {importable?.keyChanged && (
          <div className="flex items-center gap-3 border-b bg-amber-500/5 px-3 py-2.5 text-xs">
            <TriangleAlert className="size-3.5 shrink-0 text-amber-400" />
            <span className="min-w-0 flex-1 leading-relaxed">
              Claude Code's key was changed outside Kuroko.{" "}
              <span className="text-muted-foreground">
                Its settings now hold a different {importable.name} key from the one saved here (another script may have swapped it). Use
                the saved key again, or check this one with {importable.name} and save it instead.
              </span>
            </span>
            <Button size="xs" variant="outline" disabled={!!busy} onClick={() => run("restore", () => daemon.restoreGatewayKey())}>
              {busy === "restore" ? <Loader2 className="animate-spin" /> : null}
              Use saved key
            </Button>
            <Button size="xs" variant="outline" disabled={!!busy} onClick={() => run("import", () => daemon.importGatewayKey())}>
              {busy === "import" ? <Loader2 className="animate-spin" /> : null}
              Save this one instead
            </Button>
          </div>
        )}
        {importable && !importable.keyChanged && (
          <div className="flex items-center gap-3 border-b bg-sky-500/5 px-3 py-2.5 text-xs">
            <KeyRound className="size-3.5 shrink-0 text-sky-400" />
            <span className="min-w-0 flex-1 text-muted-foreground">
              Claude Code is using a {importable.name} key that {importable.key ? "differs from the one saved here" : "isn't saved in the Keychain yet"}.
              Save it, so you can switch back to {importable.name} later.
            </span>
            <Button size="xs" variant="outline" disabled={!!busy} onClick={() => run("import", () => daemon.importGatewayKey())}>
              {busy === "import" ? <Loader2 className="animate-spin" /> : null}
              Save it
            </Button>
          </div>
        )}
        {toAdd && (
          <div className="flex items-center gap-3 border-b bg-sky-500/5 px-3 py-2.5 text-xs">
            <Plus className="size-3.5 shrink-0 text-sky-400" />
            <span className="min-w-0 flex-1 text-muted-foreground">
              Claude Code goes through <span className="font-mono text-foreground">{toAdd}</span>, which isn't one of your gateways yet. Add it
              to keep its key here and see its budget.
            </span>
            <Button size="xs" variant="outline" onClick={() => setAdding({ baseUrl: toAdd })}>
              Add it
            </Button>
          </div>
        )}
        <div className="divide-y">
          {gateways.map((g) => (
            <GatewayRow
              key={g.id}
              g={g}
              lit={lit === g.id}
              busy={busy}
              onSetKey={() => setEditing(g)}
              onForget={() => setForgetting(g)}
              onRemove={() => setRemoving(g)}
              onUse={() => run(`use:${g.id}`, () => daemon.useGateway(g.id), () => setSwitched(g.name))}
            />
          ))}
        </div>
        {active && <ModelSettingsWarnings gatewayKey={`${active.id}:${active.key?.last4 ?? ""}`} />}
        {(error || switched) && (
          <p className={cn("border-t px-3 py-2.5 text-xs leading-relaxed", error ? "text-red-400" : "text-emerald-400")}>
            {error ??
              `Claude Code now uses ${switched}. New chats go through it; open chats move to it too (idle ones restart now, working ones once their reply finishes, their history kept). Claude Code in Terminal uses it as well.`}
          </p>
        )}
        <div className="flex items-start gap-3 border-t px-3 py-2.5">
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
            Each gateway has its own key and budget, and a key works only on its own gateway. Keys are checked with their gateway
            (no model call), kept in the Keychain, and last 30 days.{" "}
            {active ? `In use: ${active.name}, set in Claude Code's settings (~/.claude/settings.json), so Claude Code everywhere on this Mac uses it. ` : ""}
            Gateways are kept only on this Mac, in ~/.agent-orchestrator/gateways.json.
          </p>
          <Button size="xs" variant="outline" className="shrink-0" onClick={() => setAdding({})}>
            <Plus />
            Add gateway
          </Button>
        </div>
      </div>
      <KeyDialog gateway={editing} onClose={() => setEditing(null)} />
      <AddDialog start={adding} onClose={() => setAdding(null)} />
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the {removing?.name} gateway?</AlertDialogTitle>
            <AlertDialogDescription>
              It comes off this list (gateways.json). Its key stays in the Keychain, and Claude Code's settings aren't changed, so
              {removing?.active ? " Claude Code keeps using it." : " adding it again brings it back with its key."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && run(`remove:${removing.id}`, () => daemon.removeGateway(removing.id))}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!forgetting} onOpenChange={(o) => !o && setForgetting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Forget the {forgetting?.name} key?</AlertDialogTitle>
            <AlertDialogDescription>
              Its Keychain entry is deleted. {forgetting?.active ? "Claude Code keeps using it until you switch gateway or set a new key." : `To use ${forgetting?.name} again, set a key for it.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => forgetting && run(`forget:${forgetting.id}`, () => daemon.removeGatewayKey(forgetting.id))}
            >
              Forget key
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function GatewayRow({
  g,
  lit,
  busy,
  onSetKey,
  onUse,
  onForget,
  onRemove,
}: {
  g: PortkeyGateway;
  lit: boolean;
  busy: string | null;
  onSetKey: () => void;
  onUse: () => void;
  onForget: () => void;
  onRemove: () => void;
}) {
  const age = keyAge(g.key?.savedAt ?? null);
  const expired = g.budget?.status === "expired";
  const b = g.budget?.status === "ok" && g.budget.limit != null && g.budget.used != null && g.budget.limit > 0 ? g.budget : null;
  const pct = b ? (b.used! / b.limit!) * 100 : 0;
  return (
    <div data-gateway={g.id} className={cn("px-3 py-2.5 transition-colors duration-700", lit && "bg-sky-500/10")}>
      <div className="flex items-center gap-2">
        <span className="shrink-0 font-medium">{g.name}</span>
        {/* Its own width, on one line: a long note is what gets cut short. */}
        {g.active && <span className="shrink-0 rounded-full bg-sky-500/15 px-1.5 py-px text-[10px] font-medium whitespace-nowrap text-sky-300">In use</span>}
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={g.note}>{g.note}</span>
        <span className="flex-1" />
        <Button size="xs" variant={expired ? "default" : "outline"} disabled={!!busy} onClick={onSetKey}>
          <KeyRound />
          {g.key ? "Replace key" : "Set key"}
        </Button>
        {!g.active && (
          <Button size="xs" variant="outline" disabled={!!busy || !g.key} title={g.key ? undefined : `Set a key for ${g.name} first`} onClick={onUse}>
            {busy === `use:${g.id}` ? <Loader2 className="animate-spin" /> : <ArrowRightLeft />}
            Use this gateway
          </Button>
        )}
      </div>
      <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
        {g.key ? (
          <>
            <span className="font-mono">••••{g.key.last4}</span>
            {g.key.savedAt && (
              <span>
                saved {new Date(g.key.savedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                {keyDaysLeft(g.key.savedAt) != null && ` · ${keyExpiresText(keyDaysLeft(g.key.savedAt)!).replace(/^K/, "k")}`}
              </span>
            )}
            {expired ? (
              <span className="flex items-center gap-1 text-red-400">
                <TriangleAlert className="size-3" /> Expired: the gateway refused it
              </span>
            ) : (
              age?.warn && (
                <span className="flex items-center gap-1 text-amber-400">
                  <TriangleAlert className="size-3" /> {age.warn}
                </span>
              )
            )}
            <button onClick={onForget} disabled={!!busy} className="ml-1 rounded px-1 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground">
              Forget
            </button>
          </>
        ) : (
          <span>No key saved</span>
        )}
        <button onClick={onRemove} disabled={!!busy} className="rounded px-1 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground">
          Remove gateway
        </button>
        {b && (
          <span className="ml-auto flex items-center gap-2 tabular-nums" title={`${g.name}'s budget ${periodWord(b)}`}>
            <span className="h-1 w-16 overflow-hidden rounded-full bg-muted">
              <span className={cn("block h-full rounded-full", budgetColor(pct).bar)} style={{ width: `${Math.min(100, pct)}%` }} />
            </span>
            <span>
              <span className={budgetColor(pct).text}>${b.used!.toFixed(2)}</span> of ${b.limit!.toLocaleString()} {periodWord(b)}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}

/** Paste a key: checked with the gateway, then saved. The key stays in this box until then, and is never shown again. */
function KeyDialog({ gateway, onClose }: { gateway: PortkeyGateway | null; onClose: () => void }) {
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setKey("");
    setError(null);
    onClose();
  };
  const save = () => {
    if (!gateway || !key.trim() || saving) return;
    setSaving(true);
    setError(null);
    daemon
      .saveGatewayKey(gateway.id, key)
      .then(close)
      .catch((err) => setError(errorText(err)))
      .finally(() => setSaving(false));
  };
  return (
    <Dialog open={!!gateway} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{gateway?.key ? "Replace" : "Set"} the {gateway?.name} key</DialogTitle>
          <DialogDescription>
            Make a key on {gateway?.name}'s API Keys page, then paste it here. It's checked with {gateway?.name} (no model call), then
            kept in the Keychain{gateway?.active ? ", and Claude Code starts using it" : ""}.
          </DialogDescription>
        </DialogHeader>
        {gateway && (
          <button
            onClick={() => openExternally(gateway.keysUrl)}
            className="flex w-fit items-center gap-1.5 text-xs text-sky-400 hover:underline"
          >
            Open {gateway.name}'s API Keys page <ExternalLink className="size-3" />
          </button>
        )}
        <Input
          type="password"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste the key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && save()}
          className="font-mono"
        />
        {error && <p className="text-xs text-red-400">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!key.trim() || saving}>
            {saving ? <Loader2 className="animate-spin" /> : <Check />}
            {saving ? "Checking…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A gateway's id from its name ("Main gateway" → "main-gateway"). */
const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

const FIELDS: { key: keyof GatewayInput; label: string; placeholder: string; note?: string }[] = [
  { key: "name", label: "Name", placeholder: "Main" },
  { key: "note", label: "Note", placeholder: "Optional: a line under its name" },
  { key: "baseUrl", label: "API base URL", placeholder: "https://llm.example.com", note: "What Claude Code's ANTHROPIC_BASE_URL is set to for it." },
  { key: "controlPlane", label: "Control plane URL", placeholder: "https://portkey.example.com/v1", note: "Portkey's control plane: where budgets are read and keys checked." },
  { key: "keysUrl", label: "Key page URL", placeholder: "https://portkey.example.com/api-keys", note: "Where you make its keys (Set key links here)." },
  { key: "keychainService", label: "Keychain entry", placeholder: "portkey-main", note: "The Keychain item holding its key. Use an existing one's name to reuse its key." },
];

/** Add a gateway (or start from Claude Code's address): written to gateways.json, on this Mac only. */
function AddDialog({ start, onClose }: { start: Partial<GatewayInput> | null; onClose: () => void }) {
  const [form, setForm] = useState<Partial<GatewayInput>>({});
  const [opened, setOpened] = useState<Partial<GatewayInput> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A fresh form each time it opens, from what it was opened with.
  if (start !== opened) {
    setOpened(start);
    setForm(start ?? {});
    setError(null);
  }
  const id = form.id || slug(form.name ?? "");
  const save = () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const gateway: GatewayInput = {
      id,
      name: form.name?.trim() ?? "",
      note: form.note?.trim() ?? "",
      baseUrl: form.baseUrl?.trim() ?? "",
      controlPlane: form.controlPlane?.trim() ?? "",
      keysUrl: form.keysUrl?.trim() ?? "",
      keychainService: form.keychainService?.trim() || `portkey-${id}`,
    };
    daemon
      .addGateway(gateway)
      .then(onClose)
      .catch((err) => setError(errorText(err)))
      .finally(() => setSaving(false));
  };
  return (
    <Dialog open={!!start} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a gateway</DialogTitle>
          <DialogDescription>
            A Portkey gateway Claude Code can go through. It's kept only on this Mac (~/.agent-orchestrator/gateways.json); then set its
            key.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2.5">
          {FIELDS.map((f) => (
            <label key={f.key} className="block text-xs">
              <span className="mb-1 block text-muted-foreground">{f.label}</span>
              <Input
                value={form[f.key] ?? ""}
                placeholder={f.key === "keychainService" && id ? `portkey-${id}` : f.placeholder}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                className={cn(f.key !== "name" && f.key !== "note" && "font-mono text-xs")}
              />
              {f.note && <span className="mt-0.5 block text-[11px] text-muted-foreground/70">{f.note}</span>}
            </label>
          ))}
        </div>
        {error && <p className="text-xs text-red-400">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !id || !form.baseUrl?.trim() || !form.controlPlane?.trim() || !form.keysUrl?.trim()}>
            {saving ? <Loader2 className="animate-spin" /> : <Check />}
            Add gateway
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What each model setting is for, in words. */
function settingUse(setting: string): string {
  if (setting === "CLAUDE_CODE_SUBAGENT_MODEL") return "Subagents use";
  if (setting === "ANTHROPIC_SMALL_FAST_MODEL") return "Background jobs (titles, summaries) use";
  if (setting === "ANTHROPIC_MODEL") return "Default uses";
  const m = /^ANTHROPIC_DEFAULT_([A-Z0-9]+)_MODEL$/.exec(setting);
  return m ? `${m[1].charAt(0)}${m[1].slice(1).toLowerCase()} uses` : `${setting} names`;
}

/**
 * Claude Code's model settings the gateway in use doesn't offer: whatever uses one fails with
 * 412 and nothing says why. Each model is asked of the gateway (by the daemon; answers kept 6
 * hours). Only reported: the settings are the user's (or their organisation's) to change.
 */
function ModelSettingsWarnings({ gatewayKey }: { gatewayKey: string }) {
  const [result, setResult] = useState<ModelSettingsCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = (force: boolean) => {
    setChecking(true);
    setError(null);
    return daemon
      .checkModelSettings(force)
      .then(setResult)
      .catch((err) => setError(errorText(err)))
      .finally(() => setChecking(false));
  };
  useEffect(() => {
    setResult(null);
    void check(false);
  }, [gatewayKey]);

  const refused = result?.checks.filter((c) => c.ok === false) ?? [];
  const unknown = result?.checks.filter((c) => c.ok === null) ?? [];
  const gateway = result?.gateway ?? "the gateway";
  const again = (
    <Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground" disabled={checking} onClick={() => void check(true)} title="Ask the gateway again">
      {checking ? <Loader2 className="animate-spin" /> : <RefreshCw />}
      Check again
    </Button>
  );
  if (!result && !error)
    return (
      <p className="flex items-center gap-2 border-t px-3 py-2.5 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        Checking Claude Code's model settings with the gateway…
      </p>
    );
  if (error)
    return (
      <div className="flex items-center gap-3 border-t px-3 py-2.5 text-xs">
        <span className="min-w-0 flex-1 text-muted-foreground">Couldn't check Claude Code's model settings: {error}</span>
        {again}
      </div>
    );
  if (!result?.checks.length) return null;
  return (
    <div className="border-t text-xs">
      {refused.map((c) => (
        <SettingWarning key={c.setting} c={c} gateway={gateway} />
      ))}
      <div className="flex items-center gap-3 px-3 py-2">
        <span className="min-w-0 flex-1 leading-relaxed text-muted-foreground">
          {refused.length
            ? `Claude Code's other model settings are offered by ${gateway}. Kuroko doesn't change these settings.`
            : unknown.length === result.checks.length
              ? `Couldn't ask ${gateway} about Claude Code's model settings${unknown[0]?.detail ? ` (${unknown[0].detail})` : ""}.`
              : `${gateway} offers every model Claude Code's settings name (${result.checks.length - unknown.length} checked${unknown.length ? `, ${unknown.length} couldn't be` : ""}).`}
        </span>
        {again}
      </div>
    </div>
  );
}

function SettingWarning({ c, gateway }: { c: ModelSettingCheck; gateway: string }) {
  return (
    <div className="flex items-start gap-2.5 border-b bg-amber-500/5 px-3 py-2.5">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
      <div className="min-w-0 flex-1 leading-relaxed">
        <p>
          {settingUse(c.setting)} <span className="font-mono" title={modelName(c.model)}>{c.model}</span>, which {gateway} doesn't offer.
        </p>
        <p className="text-muted-foreground">
          {c.managed ? (
            <>
              Set by your organisation's profile (<span className="font-mono">{c.setting}</span>), which wins over your own settings, so
              only IT can change it.
            </>
          ) : (
            <>
              Set by <span className="font-mono">{c.setting}</span> in ~/.claude/settings.json. Change it to a model {gateway} offers.
            </>
          )}
          {c.detail ? <span className="block truncate opacity-70" title={c.detail}>{c.detail}</span> : null}
        </p>
      </div>
    </div>
  );
}
