// Anthropic's list prices, to estimate what Claude Code's replies cost: its
// transcripts record each reply's tokens and model but not its cost.
// From https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-05).
// USD per million tokens. Bump PRICES_VERSION when this changes: stored costs are
// worked out again from the tokens.

export const PRICES_VERSION = 1;
export const PRICES_AS_OF = "2026-12-05";

interface Price {
  input: number;
  /** Cache hits, as a share of input. */
  cacheRead: number;
  output: number;
  /** Fast mode's input and output, where the model has it. */
  fast?: { input: number; output: number };
  /** Haiku 5.5: prompts over this many tokens pay `over`. */
  tier?: { above: number; over: { input: number; output: number } };
}

// Family and version as in the model id ("claude-opus-5-5" → opus 5.5).
const PRICES: Record<string, Price> = {
  "fable-5.2": { input: 8, cacheRead: 0.025, output: 40, fast: { input: 16, output: 80 } },
  "mythos-5.2": { input: 8, cacheRead: 0.025, output: 40, fast: { input: 16, output: 80 } },
  "fable-5.1": { input: 10, cacheRead: 0.025, output: 50 },
  "mythos-5.1": { input: 10, cacheRead: 0.025, output: 50 },
  "fable-5": { input: 10, cacheRead: 0.1, output: 50 },
  "mythos-5": { input: 10, cacheRead: 0.1, output: 50 },
  "opus-5.5": { input: 4, cacheRead: 0.05, output: 20, fast: { input: 8, output: 40 } },
  "opus-5": { input: 5, cacheRead: 0.1, output: 25, fast: { input: 10, output: 50 } },
  "opus-4.8": { input: 5, cacheRead: 0.1, output: 25 },
  "opus-4.7": { input: 5, cacheRead: 0.1, output: 25 },
  "opus-4.6": { input: 5, cacheRead: 0.1, output: 25 },
  "opus-4.5": { input: 5, cacheRead: 0.1, output: 25 },
  "opus-4.1": { input: 15, cacheRead: 0.1, output: 75 },
  "opus-4": { input: 15, cacheRead: 0.1, output: 75 },
  "sonnet-5.5": { input: 2, cacheRead: 0.05, output: 10 },
  "sonnet-5": { input: 2, cacheRead: 0.1, output: 10 },
  "sonnet-4.6": { input: 3, cacheRead: 0.1, output: 15 },
  "sonnet-4.5": { input: 3, cacheRead: 0.1, output: 15 },
  "sonnet-4": { input: 3, cacheRead: 0.1, output: 15 },
  "haiku-5.5": { input: 0.1, cacheRead: 0.1, output: 0.5, tier: { above: 100_000, over: { input: 0.5, output: 2.5 } } },
  "haiku-4.5": { input: 1, cacheRead: 0.1, output: 5 },
};

/**
 * "opus-5.5" for "claude-opus-5-5", "claude-opus-4-20250514", a gateway's
 * "us.anthropic.claude-sonnet-4-6-v1:0" or "@anthropic/claude-haiku-5-5"; null when it
 * isn't a Claude model this knows.
 */
export function modelKey(model: string): string | null {
  const m = model.toLowerCase().match(/(fable|mythos|opus|sonnet|haiku)-(\d+)(?:[-.](\d)(?!\d))?/);
  if (!m) return null;
  return m[3] ? `${m[1]}-${m[2]}.${m[3]}` : `${m[1]}-${m[2]}`;
}

/** "Opus 5.5" for a model id; the id itself when it isn't one this knows. */
export function modelName(model: string): string {
  const key = modelKey(model);
  if (!key) return model;
  const [family, version] = key.split("-");
  return `${family[0].toUpperCase()}${family.slice(1)} ${version}`;
}

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

/** A reply's cost in dollars at list prices; null for a model with no known price. */
export function costOf(model: string, t: Tokens, opts: { fast?: boolean; us?: boolean } = {}): number | null {
  const key = modelKey(model);
  const p = key ? PRICES[key] : undefined;
  if (!p) return null;
  let input = p.input;
  let output = p.output;
  const prompt = t.input + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;
  if (p.tier && prompt > p.tier.above) ({ input, output } = p.tier.over);
  if (opts.fast && p.fast) ({ input, output } = p.fast);
  const dollars =
    (t.input * input + t.output * output + t.cacheRead * input * p.cacheRead + t.cacheWrite5m * input * 1.25 + t.cacheWrite1h * input * 2) / 1e6;
  // US-only inference costs 1.1× (the default, global, doesn't).
  return opts.us ? dollars * 1.1 : dollars;
}

/** The models with a list price, newest families first: id ("claude-opus-5-5") and name ("Opus 5.5"). */
export const PRICED_MODELS: { id: string; name: string }[] = Object.keys(PRICES).map((key) => {
  const id = `claude-${key.replace(".", "-")}`;
  return { id, name: modelName(id) };
});

/** Your own price for a model (USD per million tokens); cache rates default to input's. */
export interface CustomPrice {
  input: number;
  output: number;
  cacheRead?: number | null;
  cacheWrite?: number | null;
}

export function costAt(p: CustomPrice, t: Tokens): number {
  const read = p.cacheRead ?? p.input;
  const write = p.cacheWrite ?? p.input;
  return (t.input * p.input + t.output * p.output + t.cacheRead * read + (t.cacheWrite5m + t.cacheWrite1h) * write) / 1e6;
}
