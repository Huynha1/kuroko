// Token and cost figures for the status line, taken from the Agent SDK's
// messages. Each finished turn ("result" message) becomes one usage row.
//
// The SDK's totals (`total_cost_usd`, `modelUsage`) are cumulative for the
// Claude session: each result carries the running total, so a turn's own share
// is the difference from the previous row of the same session. Context size
// comes from Claude's last reply (main agent only), or more exactly from the
// SDK's context report while the session's process is open.

export interface UsageRow {
  sessionId: string | null;
  model: string | null;
  /** Running totals for the Claude session. */
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** This turn alone. */
  durationMs: number;
  apiMs: number;
  /** Tokens in the context window after this turn, and the window's size. */
  contextTokens: number | null;
  contextWindow: number | null;
}

interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  contextWindow?: number;
  canonicalModel?: string;
}

interface ApiUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

/** What the main agent's last reply said about the context: tracked between results. */
export interface LastReply {
  model: string | null;
  contextTokens: number | null;
}

/** Updates `last` from an SDK message, if it's a reply from the main agent. */
export function trackReply(last: LastReply, msg: unknown) {
  const m = msg as { type?: string; parent_tool_use_id?: string | null; message?: { model?: string; usage?: ApiUsage } };
  if (m.type !== "assistant" || m.parent_tool_use_id) return;
  if (m.message?.model) last.model = m.message.model;
  const u = m.message?.usage;
  if (u) {
    last.contextTokens =
      (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
  }
}

/** The usage row for a turn's "result" message. */
export function usageFromResult(msg: unknown, last: LastReply): UsageRow {
  const r = msg as {
    session_id?: string;
    total_cost_usd?: number;
    duration_ms?: number;
    duration_api_ms?: number;
    modelUsage?: Record<string, ModelUsage>;
  };
  const models = Object.entries(r.modelUsage ?? {});
  const sum = (f: (u: ModelUsage) => number | undefined) => models.reduce((n, [, u]) => n + (f(u) ?? 0), 0);
  // The main model: the one Claude's replies came from, else the one that wrote the most.
  const main =
    models.find(([id, u]) => last.model && (id === last.model || u.canonicalModel === last.model)) ??
    [...models].sort((a, b) => (b[1].outputTokens ?? 0) - (a[1].outputTokens ?? 0))[0];
  return {
    sessionId: r.session_id ?? null,
    model: last.model ?? main?.[1].canonicalModel ?? main?.[0] ?? null,
    costUsd: r.total_cost_usd ?? 0,
    inputTokens: sum((u) => u.inputTokens),
    outputTokens: sum((u) => u.outputTokens),
    cacheReadTokens: sum((u) => u.cacheReadInputTokens),
    cacheWriteTokens: sum((u) => u.cacheCreationInputTokens),
    durationMs: r.duration_ms ?? 0,
    apiMs: r.duration_api_ms ?? 0,
    contextTokens: last.contextTokens,
    contextWindow: main?.[1].contextWindow ?? null,
  };
}
