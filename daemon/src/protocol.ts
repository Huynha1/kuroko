// Wire protocol between the Tauri app and the daemon.
//
// Transport: a Unix domain socket (local only, no TCP port), one JSON object
// per line. The app sends requests; the daemon replies with a response carrying
// the same id, and can also push events at any time (agent output, status
// changes, approval requests).

import { homedir } from "node:os";
import { join } from "node:path";

export const STATE_DIR = process.env.AGENT_ORCHESTRATOR_HOME ?? join(homedir(), ".agent-orchestrator");
export const SOCKET_PATH = join(STATE_DIR, "daemon.sock");
export const PID_PATH = join(STATE_DIR, "daemon.pid");

export const PROTOCOL_VERSION = 1;

export type Request =
  | { id: number; method: "ping" }
  | { id: number; method: "status" };

export type Response =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

// Pushed without a request. Filled in from Phase 2 onward.
export type Event = { event: "hello"; protocolVersion: number; pid: number };
