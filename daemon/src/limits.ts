// The Claude plan's usage limits (Pro / Max): the 5-hour window and the weekly
// one, as claude.ai and Claude Code's /usage show them. They're account-wide,
// so other Claude apps and the CLI move them too. The login itself (for
// Settings → Claude) and the model list are read the same way.
//
// Read with the SDK's usage call, which is marked experimental: any failure or
// change in shape just leaves the limits unknown (the status line hides them).
// It needs a Claude process but sends no message, so it costs no usage:
// - after each turn, through that chat's open process;
// - every few minutes while the app is connected, through an open chat
//   process if there is one, otherwise a short-lived one (about 1 s).

import { homedir } from "node:os";
import { query, type Query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeExecutable } from "./claudeCode.ts";
import type { ChatModel, ClaudeAccount, LimitWindow, PlanLimits } from "./protocol.ts";

const POLL_MS = 5 * 60_000;

let current: PlanLimits | null = null;
let currentAccount: ClaudeAccount | null = null;
let cachedModels: ChatModel[] | null = null;
let lastRead = 0;
let reading: Promise<void> | null = null;
let onChange: () => void = () => {};

export function planLimits(): PlanLimits | null {
  return current;
}

export function account(): ClaudeAccount | null {
  return currentAccount;
}

/** The models Claude Code offers (for the default model in Settings), through an open process or a short-lived one. */
export async function models(openQuery: () => Query | null): Promise<ChatModel[]> {
  if (cachedModels) return cachedModels;
  const q = openQuery();
  const list = q ? await q.supportedModels() : await withOwnProcess((own) => own.supportedModels());
  cachedModels = list.map((m) => ({
    value: m.value,
    displayName: m.displayName,
    description: m.description,
    efforts: m.supportsEffort ? (m.supportedEffortLevels ?? []) : [],
    supportsAutoMode: m.supportsAutoMode ?? false,
  }));
  return cachedModels;
}

/** Reads the limits through an open chat process (after a turn). */
export function refreshFrom(q: Query) {
  if (reading) return;
  reading = read(q).finally(() => (reading = null));
}

/**
 * Keeps the limits fresh while the app is connected. `openQuery` returns any
 * open chat process, so polling doesn't start a new one when it can help it.
 */
export function startPolling(opts: { changed: () => void; hasClients: () => boolean; openQuery: () => Query | null }) {
  onChange = opts.changed;
  const tick = () => {
    if (!opts.hasClients() || reading || Date.now() - lastRead < POLL_MS - 10_000) return;
    const q = opts.openQuery();
    reading = (q ? read(q) : withOwnProcess(read))
      .catch((err) => {
        // Claude Code couldn't be started (half replaced by an update, say). Left unhandled, this
        // ended the daemon, with every agent in it, and again seconds after each restart.
        lastRead = Date.now();
        console.error("[limits]", err instanceof Error ? err.message : err);
      })
      .finally(() => (reading = null));
  };
  setTimeout(tick, 3_000);
  setInterval(tick, 30_000);
}

async function withOwnProcess<T>(fn: (q: Query) => Promise<T>): Promise<T> {
  // A prompt that never sends anything: the process starts, answers, and is closed.
  let stop: () => void = () => {};
  const never = new Promise<void>((r) => (stop = r));
  async function* nothing(): AsyncGenerator<SDKUserMessage> {
    await never;
  }
  const q = query({ prompt: nothing(), options: { ...claudeExecutable(), cwd: homedir() } });
  try {
    return await fn(q);
  } finally {
    stop();
    q.close();
  }
}

async function read(q: Query) {
  await readAccount(q);
  try {
    const u = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
    lastRead = Date.now();
    const next = parse(u);
    if (JSON.stringify(withoutTime(next)) !== JSON.stringify(withoutTime(current))) {
      current = next;
      onChange();
    } else if (current && next) current.at = next.at;
  } catch (err) {
    lastRead = Date.now(); // Try again at the next interval, not every 30 s.
    console.error("[limits]", err instanceof Error ? err.message : err);
  }
}

async function readAccount(q: Query) {
  try {
    const a = await q.accountInfo();
    const next: ClaudeAccount = {
      method: loginMethod(a),
      email: a.email ?? null,
      organization: a.organization ?? null,
      plan: a.subscriptionType ?? null,
      at: new Date().toISOString(),
    };
    if (JSON.stringify(withoutTime(next)) !== JSON.stringify(withoutTime(currentAccount))) {
      currentAccount = next;
      onChange();
    }
  } catch (err) {
    console.error("[account]", err instanceof Error ? err.message : err);
  }
}

function loginMethod(a: Awaited<ReturnType<Query["accountInfo"]>>): string {
  const providers: Record<string, string> = {
    bedrock: "Amazon Bedrock",
    vertex: "Google Vertex AI",
    foundry: "Microsoft Foundry",
    gateway: "Enterprise gateway",
  };
  if (a.apiProvider && a.apiProvider !== "firstParty") return providers[a.apiProvider] ?? a.apiProvider;
  // Claude Code reports either "pro" or "Claude Pro": don't make it "Claude Claude Pro".
  if (a.subscriptionType) {
    const t = a.subscriptionType.trim();
    return /^claude\b/i.test(t) ? t : `Claude ${t[0].toUpperCase()}${t.slice(1)}`;
  }
  if (a.apiKeySource && a.apiKeySource !== "none") return "API key";
  return a.email ? "Claude account" : "Not signed in";
}

function withoutTime<T extends { at: string }>(p: T | null) {
  return p && { ...p, at: "" };
}

type Window = { utilization?: number | null; resets_at?: string | null } | null | undefined;
type Row = { kind?: string; percent?: number; resets_at?: string | null };

function parse(u: unknown): PlanLimits | null {
  const r = u as {
    subscription_type?: string | null;
    rate_limits_available?: boolean;
    rate_limits?: { five_hour?: Window; seven_day?: Window; limits?: Row[] | null } | null;
  };
  if (!r?.rate_limits_available || !r.rate_limits) return null;
  const rows = r.rate_limits.limits ?? [];
  const pick = (w: Window, kind: string): LimitWindow | null => {
    if (w && typeof w.utilization === "number") return { percent: w.utilization, resetsAt: w.resets_at ?? null };
    const row = rows.find((x) => x.kind === kind);
    return row && typeof row.percent === "number" ? { percent: row.percent, resetsAt: row.resets_at ?? null } : null;
  };
  const fiveHour = pick(r.rate_limits.five_hour, "session");
  const weekly = pick(r.rate_limits.seven_day, "weekly_all");
  if (!fiveHour && !weekly) return null;
  return { plan: r.subscription_type ?? null, fiveHour, weekly, at: new Date().toISOString() };
}
