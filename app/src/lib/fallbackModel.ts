// A chat whose turn ended in "API Error: 412 Model claude-… is not allowed": after a
// safeguards refusal, Claude Code falls back to another model by its plain ID, which a gateway
// that only routes its own full names (e.g. "@provider/us.anthropic.claude-…") refuses. The
// chat offers the gateway's full name for that model instead.

/** The plain model ID a 412 "not allowed" error names (null: not that error). */
export function notAllowedModel(text: string | undefined): string | null {
  const m = /\b412\b[^\n]*?\bmodel\s+[`"']?(claude-[a-z0-9.-]+)[`"']?\s+is not allowed/i.exec(text ?? "");
  return m ? m[1] : null;
}

const norm = (s: string) => s.toLowerCase().replace(/\./g, "-");

/**
 * The gateway's own ID for a plain model ID, from the IDs it knows (its list and Claude
 * Code's model settings): one that contains it, the plainest first (no "[1m]").
 */
export function gatewayIdFor(plain: string, ids: string[]): string | null {
  const want = norm(plain);
  // Not the plain ID itself (however it's written): that's the one the gateway refused.
  const hits = [...new Set(ids)].filter((id) => norm(id) !== want && norm(id).includes(want));
  hits.sort((a, b) => Number(/\[1m\]/i.test(a)) - Number(/\[1m\]/i.test(b)) || a.length - b.length);
  return hits[0] ?? null;
}

/**
 * When the gateway's own name for a model isn't known (Portkey can't list Bedrock's models):
 * the plain ID under the prefix a known full name has, everything before "claude-", e.g.
 * "claude-opus-4-8" with "@bedrock-x/us.anthropic.claude-opus-5-5[1m]" → "@bedrock-x/us.anthropic.claude-opus-4-8".
 * The chat's own model first (`preferred`), then a name of the same family (Opus), then any.
 */
export function guessGatewayId(plain: string, ids: string[], preferred?: string | null): string | null {
  const prefix = (id: string) => /^(.+[./])claude-([a-z]+)-/i.exec(id.trim().replace(/\[1m\]$/i, ""));
  const own = preferred ? prefix(preferred) : null;
  if (own) return own[1] + plain;
  const family = /^claude-([a-z]+)/i.exec(plain)?.[1]?.toLowerCase();
  const named = ids.map(prefix).filter((m): m is RegExpExecArray => !!m);
  named.sort((a, b) => Number(b[2].toLowerCase() === family) - Number(a[2].toLowerCase() === family));
  return named[0] ? named[0][1] + plain : null;
}
