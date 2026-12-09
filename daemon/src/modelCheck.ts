// Claude Code's model settings (ANTHROPIC_MODEL, ANTHROPIC_DEFAULT_*_MODEL,
// ANTHROPIC_SMALL_FAST_MODEL, CLAUDE_CODE_SUBAGENT_MODEL) checked against the gateway in use.
// A gateway that doesn't route one of them answers 412 "not allowed for this integration",
// and whatever uses that setting (subagents, background jobs, titles) fails with nothing in
// Kuroko saying why. Portkey can't list Bedrock's models, so each model is asked directly:
// a one-word request with a one-token reply (a refused model costs nothing). Kuroko only
// reports; it never changes the settings.

import { claudeEnv, gatewayFetch, managedSettings, parseHeaders, resolveModelAlias } from "./gateway.ts";
import { hostOf, loadProfiles, profileForBaseUrl } from "./gatewayProfiles.ts";
import type { ModelSettingCheck, ModelSettingsCheck } from "./protocol.ts";

const SETTING = /^(ANTHROPIC_MODEL|ANTHROPIC_SMALL_FAST_MODEL|ANTHROPIC_DEFAULT_[A-Z0-9]+_MODEL|CLAUDE_CODE_SUBAGENT_MODEL)$/;

/** The model settings in an env, each as the model it sends (short names followed, "[1m]" dropped). */
export function modelSettings(env: Record<string, string>, managedKeys: string[]): Omit<ModelSettingCheck, "ok" | "detail">[] {
  const out: Omit<ModelSettingCheck, "ok" | "detail">[] = [];
  for (const [setting, raw] of Object.entries(env)) {
    const value = raw.trim();
    if (!SETTING.test(setting) || !value || value === "inherit") continue;
    const { id } = resolveModelAlias(value, env);
    // A short name with no setting behind it is Anthropic's own model: not ours to check.
    if (/^(opus|sonnet|haiku|fable|mythos|default|best|opusplan)(\[1m\])?$/i.test(id)) continue;
    out.push({ setting, value, model: id.replace(/\[1m\]$/i, ""), managed: managedKeys.includes(setting) });
  }
  const order = (s: string) => ["ANTHROPIC_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL", "ANTHROPIC_SMALL_FAST_MODEL"].indexOf(s);
  return out.sort((a, b) => (order(a.setting) + 1 || 9) - (order(b.setting) + 1 || 9) || a.setting.localeCompare(b.setting));
}

/** What a gateway's answer says about a model: offered (true), not offered (false), or can't tell (null). */
export function offered(status: number, body: string): boolean | null {
  if (status >= 200 && status < 300) return true;
  if (status === 412 || status === 404) return false;
  if (/not allowed for this integration|model[^\n]{0,80}(not allowed|not found|not supported|does not exist|invalid)|(invalid|unknown) model/i.test(body)) return false;
  return null;
}

/** The gateway's reason, short (its JSON error message if there is one). */
function reason(status: number, body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const m = typeof j.error === "string" ? j.error : typeof j.error?.message === "string" ? j.error.message : typeof j.message === "string" ? j.message : null;
    if (m) return `${status}: ${m.slice(0, 160)}`;
  } catch {
    // not JSON
  }
  return `${status}: ${body.slice(0, 160)}`;
}

export type Probe = (model: string) => Promise<{ status: number; body: string }>;

/** Each setting with whether the gateway offers its model (each model asked once). */
export async function checkSettings(settings: Omit<ModelSettingCheck, "ok" | "detail">[], probe: Probe): Promise<ModelSettingCheck[]> {
  const answers = new Map<string, Promise<{ ok: boolean | null; detail?: string }>>();
  for (const s of settings) {
    if (answers.has(s.model)) continue;
    answers.set(
      s.model,
      probe(s.model).then(
        (r) => {
          const ok = offered(r.status, r.body);
          return ok === true ? { ok } : { ok, detail: reason(r.status, r.body) };
        },
        (err: unknown) => ({ ok: null, detail: err instanceof Error ? err.message : String(err) }),
      ),
    );
  }
  return Promise.all(settings.map(async (s) => ({ ...s, ...(await answers.get(s.model)!) })));
}

/** Answers kept per gateway and model, so opening Settings doesn't ask again each time. */
const cache = new Map<string, { answer: { status: number; body: string }; at: number }>();
const KEEP_MS = 6 * 60 * 60 * 1000;

/** A one-token request to the gateway Claude Code uses now (null: Claude Code talks to Anthropic directly). */
function gatewayProbe(force: boolean): { base: string; env: Record<string, string>; probe: Probe } | null {
  const env = claudeEnv();
  const base = env.ANTHROPIC_BASE_URL?.trim();
  if (!base) return null;
  const key = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY;
  const headers: Record<string, string> = { ...parseHeaders(env.ANTHROPIC_CUSTOM_HEADERS), "anthropic-version": "2023-06-01", "content-type": "application/json" };
  if (key) {
    headers.authorization = `Bearer ${key}`;
    headers["x-api-key"] = key;
  }
  const url = `${base.replace(/\/+$/, "").replace(/\/v1$/, "")}/v1/messages`;
  const probe: Probe = async (model) => {
    const at = cache.get(`${base}|${model}`);
    if (!force && at && Date.now() - at.at < KEEP_MS) return at.answer;
    const body = JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "hi" }] });
    const r = await gatewayFetch(url, "POST", headers, body, env, 30_000);
    // Kept only when it says (a reply's text isn't needed, just that there was one).
    if (offered(r.status, r.body) !== null) cache.set(`${base}|${model}`, { answer: { status: r.status, body: r.status < 300 ? "" : r.body.slice(0, 2000) }, at: Date.now() });
    return r;
  };
  return { base, env, probe };
}

/** Claude Code's model settings, checked against the gateway it goes through now. */
export async function checkModelSettings(force = false): Promise<ModelSettingsCheck> {
  const g = gatewayProbe(force);
  if (!g) return { gateway: null, checks: [] };
  const gateway = profileForBaseUrl(g.base, loadProfiles())?.name ?? hostOf(g.base) ?? g.base;
  return { gateway, checks: await checkSettings(modelSettings(g.env, managedSettings().keys), g.probe) };
}

/** Whether the gateway in use offers one model ("[1m]" dropped): true, false, or null (couldn't tell). */
export async function checkModel(model: string): Promise<{ ok: boolean | null; detail?: string }> {
  const g = gatewayProbe(false);
  if (!g) return { ok: null, detail: "Claude Code doesn't go through a gateway." };
  const [c] = await checkSettings([{ setting: "", value: model, model: model.trim().replace(/\[1m\]$/i, ""), managed: false }], g.probe);
  return { ok: c.ok, detail: c.detail };
}

/** Forget the answers (the gateway or its key changed). */
export function forgetModelChecks() {
  cache.clear();
}
