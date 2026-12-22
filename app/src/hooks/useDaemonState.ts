import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { daemon, errorText } from "@/lib/daemon";
import { setPlanLimits, setPortkeyBudget, setPortkeyGateways } from "@/lib/statusLine";
import { setAgentSettingsStore } from "@/lib/agentSettings";
import type { DaemonEvent, Snapshot } from "@/types";

export type Connection = "connecting" | "connected" | "error";

/**
 * Live projects, repos and tasks from the daemon. Loads once, then follows the daemon's
 * `state` events; reconnects (restarting the daemon if needed) when the
 * connection drops.
 */
export function useDaemonState() {
  const [snapshot, setSnapshot] = useState<Snapshot>({ projects: [], repos: [], tasks: [], chats: [], approvals: [], naming: [], planLimits: null, account: null, settings: { compactAt: null, defaultModel: null, defaultEffort: null, defaultMode: "default", maxRunning: null, sideModel: "sonnet", cloneDir: null, obsidianVault: null, mcpScope: "task", mcpOff: [] } });
  const [connection, setConnection] = useState<Connection>("connecting");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const load = () => {
      daemon
        .state()
        .then((s) => {
          if (cancelled) return;
          setSnapshot(s);
          setAgentSettingsStore(s.settings);
          setPlanLimits(s.planLimits ?? null);
          setPortkeyBudget(s.portkey ?? null);
          setPortkeyGateways(s.portkeyGateways ?? [], s.gatewayToAdd ?? null);
          setConnection("connected");
          setError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setConnection("error");
          setError(errorText(err));
          retry = setTimeout(load, 3000);
        });
    };

    const unlisten = listen<DaemonEvent>("daemon-event", ({ payload }) => {
      if (payload.event === "state") {
        setSnapshot(payload.snapshot);
        setAgentSettingsStore(payload.snapshot.settings);
        setPlanLimits(payload.snapshot.planLimits ?? null);
        setPortkeyBudget(payload.snapshot.portkey ?? null);
        setPortkeyGateways(payload.snapshot.portkeyGateways ?? [], payload.snapshot.gatewayToAdd ?? null);
      }
      if (payload.event === "disconnected") {
        setConnection("connecting");
        clearTimeout(retry);
        retry = setTimeout(load, 1000);
      }
    });

    load();
    return () => {
      cancelled = true;
      clearTimeout(retry);
      unlisten.then((fn) => fn());
    };
  }, []);

  return { ...snapshot, connection, error };
}
