// Switching Claude Code between Portkey gateways (the person's own, in gateways.json:
// gatewayProfiles.ts), and keeping each one's key. Settings → Claude & chats → Gateway.
//
// - Keys live in the macOS Keychain (generic passwords, account: the Mac user, service:
//   the gateway's own, e.g. "portkey-main"), through /usr/bin/security. A key goes in through its
//   stdin (`security -i`), never on a command line, which any process on the Mac can read.
// - A key is checked before it's saved, against its gateway's control plane (free: no model
//   call). It's never logged, and never sent to the app: only its last 4 characters and when
//   it was saved. It goes nowhere but its gateway's control plane and Claude Code's settings.
// - "Use this gateway" writes its address and key into the env of ~/.claude/settings.json,
//   which Claude Code reads (everywhere on the Mac: the terminal's too), keeping everything
//   else in the file. The file is rewritten whole and swapped in (temp file, then rename),
//   with one backup, read again just before (another script may write it too).
// - The status line's key-age badge reads ~/.claude/.portkey_set_at (epoch seconds) and
//   .portkey_source: they follow the active key.

import { execFile, spawn } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { claudeEnv, managedSettings } from "./gateway.ts";
import { loadProfiles, profileForBaseUrl, removeProfile, saveProfile, type GatewayProfile } from "./gatewayProfiles.ts";
import { checkKey, portkeyBudget, readBudgetAt } from "./portkey.ts";
import { STATE_DIR, type PortkeyBudget, type PortkeyGateway } from "./protocol.ts";

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
const CLAUDE_SETTINGS = join(CLAUDE_DIR, "settings.json");
/** When each key was saved here (the Keychain's own date is the fallback). */
const META_FILE = join(STATE_DIR, "portkey-keys.json");
const POLL_MS = 5 * 60_000;

// ── Keychain ──────────────────────────────────────────────────────────────

export interface Keychain {
  get(service: string): Promise<string | null>;
  /** When the entry was last changed (null: not known). */
  changedAt(service: string): Promise<string | null>;
  set(service: string, key: string): Promise<void>;
  remove(service: string): Promise<void>;
}

const SECURITY = "/usr/bin/security";
const account = () => {
  try {
    return userInfo().username;
  } catch {
    return process.env.USER ?? "";
  }
};

function run(args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) =>
    execFile(SECURITY, args, { timeout: 10_000 }, (err, stdout) =>
      resolve({ code: err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0, out: stdout }),
    ),
  );
}

/** A value for `security -i`'s command line, quoted. */
const quoted = (v: string) => `"${v.replace(/(["\\])/g, "\\$1")}"`;

const macKeychain: Keychain = {
  async get(service) {
    const r = await run(["find-generic-password", "-a", account(), "-s", service, "-w"]);
    return r.code === 0 && r.out.trim() ? r.out.trim() : null;
  },
  async changedAt(service) {
    const r = await run(["find-generic-password", "-a", account(), "-s", service]);
    // "mdat"<timedate>=0x…  "20261209042233Z\000"
    const m = r.code === 0 ? /"mdat"<timedate>=[^"]*"(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z/.exec(r.out) : null;
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toISOString() : null;
  },
  set(service, key) {
    // Through stdin: `security -i` reads commands there, so the key is never an argument.
    return new Promise((resolve, reject) => {
      const p = spawn(SECURITY, ["-i"], { stdio: ["pipe", "ignore", "pipe"] });
      let err = "";
      p.stderr.on("data", (d) => (err += String(d)));
      p.on("error", () => reject(new Error("Couldn't reach the Keychain.")));
      p.on("close", (code) => (code === 0 && !err.trim() ? resolve() : reject(new Error("The Keychain didn't save the key."))));
      p.stdin.end(`add-generic-password -U -a ${quoted(account())} -s ${quoted(service)} -l ${quoted(service)} -w ${quoted(key)}\n`);
    });
  },
  async remove(service) {
    await run(["delete-generic-password", "-a", account(), "-s", service]);
  },
};

let keychain: Keychain = macKeychain;
let testProfiles: GatewayProfile[] | null = null;
/** The gateways in gateways.json, read each time (it may be edited by hand). */
const profilesNow = () => testProfiles ?? loadProfiles();
/** The Keychain in use (a stand-in in tests): Jira's token is kept there too. */
export function theKeychain(): Keychain {
  return keychain;
}
/** Tests: a stand-in Keychain, and gateways whose control plane is a local stand-in. */
export function useForTests(opts: { keychain?: Keychain; profiles?: GatewayProfile[] }) {
  if (opts.keychain) keychain = opts.keychain;
  if (opts.profiles) testProfiles = opts.profiles;
}

// ── Claude Code's settings ────────────────────────────────────────────────

/**
 * Sets entries in the "env" of a Claude Code settings file, keeping everything else (an "env"
 * is added if there's none). Read just before writing; written to a temp file in the same
 * folder and renamed over it, so Claude Code never reads half a file; one backup of the old
 * file (`.kuroko-backup`); the file's permissions are kept. A file that isn't JSON is left
 * alone (an error), rather than replaced.
 */
export function updateClaudeEnv(file: string, set: Record<string, string>) {
  let raw = "";
  let mode = 0o600;
  if (existsSync(file)) {
    raw = readFileSync(file, "utf8");
    mode = statSync(file).mode & 0o777;
  }
  let json: Record<string, unknown>;
  try {
    json = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`${file} isn't valid JSON, so it was left as it is. Fix it, then try again.`);
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error(`${file} isn't a settings object, so it was left as it is.`);
  const env = json.env && typeof json.env === "object" && !Array.isArray(json.env) ? (json.env as Record<string, unknown>) : {};
  json.env = { ...env, ...set };
  if (raw) copyFileSync(file, `${file}.kuroko-backup`);
  const tmp = `${file}.kuroko-${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(json, null, 2)}\n`, { mode });
    renameSync(tmp, file);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // not made
    }
    throw err;
  }
}

/** The "env" of Claude Code's own settings file (not the organisation's, not the process's). */
function settingsEnv(file = CLAUDE_SETTINGS): Record<string, unknown> {
  try {
    const env = (JSON.parse(readFileSync(file, "utf8")) as { env?: unknown }).env;
    return env && typeof env === "object" ? (env as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The key's age, for the status line's badge (it reads these two files). */
function markKeySet(savedAt: string) {
  try {
    writeFileSync(join(CLAUDE_DIR, ".portkey_set_at"), String(Math.floor(Date.parse(savedAt) / 1000)));
    writeFileSync(join(CLAUDE_DIR, ".portkey_source"), "manual");
  } catch {
    // no badge: not worth failing the switch for
  }
}

/** The active key's age, as the status line's badge has it (null: no such file). */
function badgeSetAt(): string | null {
  try {
    const s = Number(readFileSync(join(CLAUDE_DIR, ".portkey_set_at"), "utf8").trim());
    return Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString() : null;
  } catch {
    return null;
  }
}

// ── When each key was saved ───────────────────────────────────────────────

type Meta = Record<string, { savedAt: string }>;
function readMeta(): Meta {
  try {
    return JSON.parse(readFileSync(META_FILE, "utf8")) as Meta;
  } catch {
    return {};
  }
}
function writeMeta(meta: Meta) {
  writeFileSync(META_FILE, JSON.stringify(meta, null, 2));
}

// ── Keys ──────────────────────────────────────────────────────────────────

/** A Portkey key's shape (letters, digits and a few symbols): anything else isn't one, and isn't stored. */
export function looksLikeKey(key: string): boolean {
  return /^[A-Za-z0-9._~+/=-]{8,512}$/.test(key);
}

function profile(id: string): GatewayProfile {
  const p = profilesNow().find((x) => x.id === id);
  if (!p) throw new Error("No such gateway");
  return p;
}

/** Checks a key on a gateway, as a message for the person (null: it works). */
async function keyProblem(p: GatewayProfile, key: string): Promise<string | null> {
  const r = await checkKey(p.controlPlane, key, claudeEnv());
  if (r === "ok") return null;
  if (r === "refused") return `This key was refused by ${p.name}: it may have expired, or be a key for another gateway.`;
  if (r === "unreachable") return `Couldn't reach the ${p.name} gateway. Are you on the work network?`;
  return `The ${p.name} gateway answered ${r.status}.`;
}

/** The gateway Claude Code uses now (by its settings' ANTHROPIC_BASE_URL). */
function activeProfile(): GatewayProfile | null {
  return profileForBaseUrl(claudeEnv().ANTHROPIC_BASE_URL, profilesNow());
}

/** Points Claude Code at a gateway with this key, in its settings. */
function writeActive(p: GatewayProfile, key: string, savedAt: string) {
  const env = settingsEnv();
  const set: Record<string, string> = { ANTHROPIC_BASE_URL: p.baseUrl, ANTHROPIC_AUTH_TOKEN: key };
  // Kept in step if the file has them (they'd point the budget at the other gateway).
  if (typeof env.PORTKEY_API_KEY === "string") set.PORTKEY_API_KEY = key;
  if (typeof env.C3_PORTKEY_CONTROL_PLANE_URL === "string") set.C3_PORTKEY_CONTROL_PLANE_URL = p.controlPlane;
  updateClaudeEnv(CLAUDE_SETTINGS, set);
  markKeySet(savedAt);
}

/**
 * Checks a key and saves it to the gateway's Keychain entry. For the gateway Claude Code uses,
 * its settings get it too. Returns whether Claude Code's settings changed (chats then restart
 * onto it).
 */
export async function saveKey(id: string, raw: string): Promise<{ settingsChanged: boolean }> {
  const p = profile(id);
  const key = raw.trim();
  if (!looksLikeKey(key)) throw new Error("That doesn't look like a Portkey key: paste the whole key, with nothing around it.");
  const problem = await keyProblem(p, key);
  if (problem) throw new Error(problem);
  await keychain.set(p.keychainService, key);
  const savedAt = new Date().toISOString();
  writeMeta({ ...readMeta(), [id]: { savedAt } });
  const active = activeProfile()?.id === id;
  if (active) writeActive(p, key, savedAt);
  await refreshGateways();
  return { settingsChanged: active };
}

/** Points Claude Code at a gateway, with its saved key (checked first). */
export async function useGateway(id: string): Promise<void> {
  const p = profile(id);
  if (managedSettings().keys.includes("ANTHROPIC_BASE_URL")) {
    throw new Error("Your organisation sets which gateway Claude Code uses on this Mac, so it can't be switched here.");
  }
  const key = await keychain.get(p.keychainService);
  if (!key) throw new Error(`Set a key for ${p.name} first.`);
  const problem = await keyProblem(p, key);
  if (problem) throw new Error(problem);
  writeActive(p, key, await savedAtOf(p));
  await refreshGateways();
}

/**
 * Saves the key Claude Code uses now (set by hand, or by another script) to the active
 * gateway's Keychain entry. Only the settings file's own key: no other file is read.
 */
export async function importActiveKey(): Promise<void> {
  const p = activeProfile();
  if (!p) throw new Error("Claude Code isn't using a gateway Kuroko knows.");
  const token = settingsEnv().ANTHROPIC_AUTH_TOKEN;
  if (typeof token !== "string" || !looksLikeKey(token.trim())) throw new Error("Claude Code's settings have no key to save.");
  const problem = await keyProblem(p, token.trim());
  if (problem) throw new Error(problem);
  await keychain.set(p.keychainService, token.trim());
  // How old it really is, if the status line's badge knows; else from now.
  writeMeta({ ...readMeta(), [p.id]: { savedAt: badgeSetAt() ?? new Date().toISOString() } });
  await refreshGateways();
}

/**
 * Claude Code's key was changed outside Kuroko: puts the active gateway's saved (Keychain) key
 * back into its settings. Returns whether the settings changed (chats then restart onto it).
 */
export async function restoreSavedKey(): Promise<{ settingsChanged: boolean }> {
  const p = activeProfile();
  if (!p) throw new Error("Claude Code isn't using a gateway Kuroko knows.");
  const key = await keychain.get(p.keychainService);
  if (!key) throw new Error(`No key is saved for ${p.name}.`);
  const token = settingsEnv().ANTHROPIC_AUTH_TOKEN;
  if (typeof token === "string" && token.trim() === key) return { settingsChanged: false };
  writeActive(p, key, await savedAtOf(p));
  await refreshGateways();
  return { settingsChanged: true };
}

/** Forgets a gateway's key (its Keychain entry). Claude Code's settings are left as they are. */
export async function removeKey(id: string): Promise<void> {
  const p = profile(id);
  await keychain.remove(p.keychainService);
  const meta = readMeta();
  delete meta[id];
  writeMeta(meta);
  await refreshGateways();
}

async function savedAtOf(p: GatewayProfile): Promise<string> {
  return readMeta()[p.id]?.savedAt ?? (await keychain.changedAt(p.keychainService)) ?? new Date().toISOString();
}

// ── The gateways themselves ───────────────────────────────────────────────

/** Adds a gateway to gateways.json (or replaces the one with its id). */
export async function addGateway(raw: unknown): Promise<void> {
  saveProfile(raw);
  await refreshGateways();
}

/** Removes a gateway from gateways.json; its Keychain entry and Claude Code's settings stay. */
export async function removeGateway(id: string): Promise<void> {
  removeProfile(id);
  await refreshGateways();
}

// ── What Settings shows ───────────────────────────────────────────────────

let current: PortkeyGateway[] = [];
/** Claude Code's gateway address when it isn't one of the gateways yet (Settings offers to add it). */
let toAdd: string | null = null;
let onChange: () => void = () => {};
let reading: Promise<void> | null = null;
let lastRead = 0;

/** The gateways and their keys and budgets, as last read (empty: this Mac doesn't use Portkey). */
export function portkeyGateways(): PortkeyGateway[] {
  // The active gateway's budget is the one read for the status line (with Claude Code's key).
  return current.map((g) => (g.active ? { ...g, budget: portkeyBudget() } : g));
}

/** Claude Code's gateway address, when it has one that isn't among the gateways (null: none, or it is). */
export function gatewayToAdd(): string | null {
  return toAdd;
}

async function readState(): Promise<{ list: PortkeyGateway[]; toAdd: string | null }> {
  const env = claudeEnv();
  const profiles = profilesNow();
  const base = env.ANTHROPIC_BASE_URL?.trim() || null;
  const active = profileForBaseUrl(base ?? undefined, profiles);
  const token = settingsEnv().ANTHROPIC_AUTH_TOKEN;
  const out: PortkeyGateway[] = [];
  for (const p of profiles) {
    const key = await keychain.get(p.keychainService);
    const isActive = active?.id === p.id;
    let budget: PortkeyBudget | null = null;
    // Another gateway's budget, with its own key (so you can see which has room left).
    if (key && !isActive) budget = await readBudgetAt(p.controlPlane, key, env).catch(() => null);
    out.push({
      id: p.id,
      name: p.name,
      note: p.note,
      keysUrl: p.keysUrl,
      baseUrl: p.baseUrl,
      active: isActive,
      key: key ? { last4: key.slice(-4), savedAt: readMeta()[p.id]?.savedAt ?? (await keychain.changedAt(p.keychainService)) } : null,
      canImport: isActive && typeof token === "string" && looksLikeKey(token.trim()) && token.trim() !== key,
      keyChanged: isActive && !!key && typeof token === "string" && looksLikeKey(token.trim()) && token.trim() !== key,
      budget,
    });
  }
  return { list: out, toAdd: base && !active ? base : null };
}

/** Reads them again now (after a change, and every few minutes while the app is connected). */
export function refreshGateways(): Promise<void> {
  if (reading) return reading;
  lastRead = Date.now();
  reading = readState()
    .then((next) => {
      if (JSON.stringify(next.list) !== JSON.stringify(current) || next.toAdd !== toAdd) {
        current = next.list;
        toAdd = next.toAdd;
        onChange();
      }
    })
    .catch((err) => console.error("[gateways]", err instanceof Error ? err.message : "unreadable"))
    .finally(() => (reading = null));
  return reading;
}

function settingsMtime(): number {
  try {
    return statSync(CLAUDE_SETTINGS).mtimeMs;
  } catch {
    return 0;
  }
}

export function startGatewayPolling(opts: { changed: () => void; hasClients: () => boolean }) {
  onChange = opts.changed;
  // Claude Code's settings changed (another script swapped the key?): read again soon, not in 5 minutes.
  let settingsAt = settingsMtime();
  const tick = () => {
    const at = settingsMtime();
    const touched = at !== settingsAt;
    settingsAt = at;
    if (opts.hasClients() && (touched || Date.now() - lastRead >= POLL_MS - 10_000)) void refreshGateways();
  };
  setTimeout(tick, 5_000);
  setInterval(tick, 30_000);
}
