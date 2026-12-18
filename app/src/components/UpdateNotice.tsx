import { useEffect } from "react";
import { ArrowUpCircle, Loader2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dismissUpdate, recheckUpdate, restartToUpdate, startUpdateChecks, useUpdate } from "@/lib/updates";
import { cn } from "@/lib/utils";
import type { Chat } from "@/types";

/** A small card in the corner once a new version has downloaded: restart into it, or later. */
export function UpdateNotice({ chats }: { chats: Chat[] }) {
  useEffect(startUpdateChecks, []);
  const { state, dismissed } = useUpdate();
  if ((state.status !== "ready" && state.status !== "installing") || dismissed) return null;
  const working = chats.filter((c) => c.status === "running" || c.status === "queued" || c.status === "needs_approval").length;

  return (
    // data-covers-app: a browser page is a native view drawn above the app, so one under this
    // card (the browser panel opens on the right) steps aside, showing a still, until it's
    // dismissed. (Bottom left is taken by reply toasts.)
    <div
      data-covers-app
      className="fixed right-4 bottom-4 z-50 w-80 rounded-xl border bg-popover p-3.5 text-sm shadow-lg duration-300 animate-in fade-in-0 slide-in-from-bottom-2">
      <div className="flex items-start gap-2.5">
        <ArrowUpCircle className="mt-0.5 size-4 shrink-0 text-sky-400" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">Kuroko {state.version} is ready</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {working
              ? `${working} ${working === 1 ? "chat is" : "chats are"} still working. Restarting stops ${working === 1 ? "it" : "them"}; you can restart once they're done.`
              : "Restart to start using it. Your tasks and chats stay as they are."}
          </p>
          {state.status === "ready" && state.note && <p className="mt-1 text-xs text-muted-foreground">{state.note}</p>}
          <div className="mt-2.5 flex gap-2">
            <Button size="sm" onClick={() => void restartToUpdate()} disabled={state.status === "installing"}>
              {state.status === "installing" ? <><Loader2 className="size-3.5 animate-spin" /> Restarting…</> : "Restart now"}
            </Button>
            <Button size="sm" variant="ghost" onClick={dismissUpdate} disabled={state.status === "installing"}>
              Later
            </Button>
            {/* In case an even newer build came out since this one downloaded. */}
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto px-2"
              title="Check for a newer version"
              aria-label="Check for a newer version"
              onClick={() => void recheckUpdate()}
              disabled={state.status === "installing" || (state.status === "ready" && state.rechecking)}
            >
              <RefreshCw className={cn("size-3.5", state.status === "ready" && state.rechecking && "animate-spin")} />
            </Button>
          </div>
        </div>
        <button onClick={dismissUpdate} aria-label="Dismiss" className="-m-1 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
