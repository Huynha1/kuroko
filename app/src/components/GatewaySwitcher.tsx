// The sidebar footer's gateway switch: which gateway Claude Code goes through, and a menu to
// move to another (every chat moves with it, as from Settings) or to manage them. Shown once
// there's more than nothing to switch: at least one gateway in gateways.json.

import { useState } from "react";
import { Check, ChevronDown, Loader2, Settings } from "lucide-react";
import portkeyLogo from "@/assets/portkey.png";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { daemon, errorText } from "@/lib/daemon";
import { openGateway } from "@/lib/keyBadge";
import { usePortkeyGateways } from "@/lib/statusLine";
import { cn } from "@/lib/utils";

export function GatewaySwitcher() {
  const { list } = usePortkeyGateways();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!list.length) return null;
  const active = list.find((g) => g.active);

  const use = (id: string) => {
    setBusy(id);
    setError(null);
    daemon
      .useGateway(id)
      .then(() => setOpen(false))
      .catch((err) => setError(errorText(err)))
      .finally(() => setBusy(null));
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setError(null);
      }}
    >
      <PopoverTrigger asChild>
        <button
          title={active ? `Claude Code goes through ${active.name}. Click to switch gateway.` : "Claude Code isn't using one of your gateways. Click to pick one."}
          className="flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground data-[state=open]:bg-sidebar-accent data-[state=open]:text-foreground"
        >
          <PortkeyLogo />
          <span className="truncate">{active?.name ?? "No gateway"}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={6} className="w-64 gap-0 p-1">
        <div className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">Claude Code goes through</div>
        {list.map((g) => {
          const noKey = !g.key;
          return (
            <button
              key={g.id}
              disabled={!!busy || g.active || noKey}
              onClick={() => use(g.id)}
              title={noKey ? `Set a key for ${g.name} first (Manage gateways…)` : g.active ? `In use: every chat goes through ${g.name}` : `Switch every chat to ${g.name}`}
              className={cn(
                "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm transition-colors",
                g.active ? "bg-accent text-accent-foreground" : "hover:bg-accent hover:text-accent-foreground",
                noKey && "cursor-default text-muted-foreground hover:bg-transparent hover:text-muted-foreground",
              )}
            >
              <PortkeyLogo className={cn(noKey && "opacity-50")} />
              <span className="min-w-0 flex-1 truncate">{g.name}</span>
              {busy === g.id ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin" />
              ) : g.active ? (
                <Check className="size-3.5 shrink-0" />
              ) : noKey ? (
                <span className="shrink-0 text-xs text-muted-foreground">No key</span>
              ) : null}
            </button>
          );
        })}
        {error && <div className="px-2 py-1.5 text-xs text-red-400">{error}</div>}
        <div className="-mx-1 my-1 h-px bg-border" />
        <button
          onClick={() => {
            setOpen(false);
            openGateway({ gateway: active?.id ?? "", replace: false });
          }}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <Settings className="size-3.5 shrink-0 text-muted-foreground" />
          Manage gateways…
        </button>
      </PopoverContent>
    </Popover>
  );
}

/** Portkey's own mark (from portkey.ai): every gateway here is a Portkey one. */
function PortkeyLogo({ className }: { className?: string }) {
  return <img src={portkeyLogo} alt="" draggable={false} className={cn("size-3.5 shrink-0", className)} />;
}
