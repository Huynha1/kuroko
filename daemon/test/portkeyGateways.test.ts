import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Claude Code's folder and Kuroko's own, both stand-ins (set before the modules load).
const root = mkdtempSync(join(tmpdir(), "kuroko-gw-"));
const claudeDir = join(root, "claude");
const stateDir = join(root, "state");
for (const d of [claudeDir, stateDir]) (await import("node:fs")).mkdirSync(d);
process.env.CLAUDE_CONFIG_DIR = claudeDir;
process.env.AGENT_ORCHESTRATOR_HOME = stateDir;
delete process.env.ANTHROPIC_BASE_URL;
delete process.env.ANTHROPIC_AUTH_TOKEN;

const gw = await import("../src/portkeyGateways.ts");
const settingsFile = join(claudeDir, "settings.json");
const readSettings = () => JSON.parse(readFileSync(settingsFile, "utf8"));

test("updateClaudeEnv: sets env entries, keeps the rest, swaps the file in whole, one backup, same permissions", () => {
  const file = join(root, "a.json");
  writeFileSync(file, JSON.stringify({ model: "opus", env: { KEEP: "1", ANTHROPIC_AUTH_TOKEN: "old" }, permissions: { allow: ["Bash(ls)"] } }));
  chmodSync(file, 0o600);
  gw.updateClaudeEnv(file, { ANTHROPIC_AUTH_TOKEN: "new", ANTHROPIC_BASE_URL: "https://gw.example" });
  const after = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(after, { model: "opus", env: { KEEP: "1", ANTHROPIC_AUTH_TOKEN: "new", ANTHROPIC_BASE_URL: "https://gw.example" }, permissions: { allow: ["Bash(ls)"] } });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(`${file}.kuroko-backup`, "utf8")).env.ANTHROPIC_AUTH_TOKEN, "old");
  // No temp file left behind.
  assert.deepEqual(readdirSync(root).filter((f) => f.includes(".tmp")), []);
});

test("updateClaudeEnv: no env block, or no file: made; a file that isn't JSON: left alone", () => {
  const noEnv = join(root, "b.json");
  writeFileSync(noEnv, JSON.stringify({ model: "sonnet" }));
  gw.updateClaudeEnv(noEnv, { A: "1" });
  assert.deepEqual(JSON.parse(readFileSync(noEnv, "utf8")), { model: "sonnet", env: { A: "1" } });
  const none = join(root, "c.json");
  gw.updateClaudeEnv(none, { A: "1" });
  assert.deepEqual(JSON.parse(readFileSync(none, "utf8")), { env: { A: "1" } });
  assert.equal(existsSync(`${none}.kuroko-backup`), false);
  const broken = join(root, "d.json");
  writeFileSync(broken, "{ not json");
  assert.throws(() => gw.updateClaudeEnv(broken, { A: "1" }), /isn't valid JSON/);
  assert.equal(readFileSync(broken, "utf8"), "{ not json");
});

test("looksLikeKey: a pasted key, nothing around it", () => {
  assert.ok(gw.looksLikeKey("abcDEF123+/=_-.~xyz"));
  assert.equal(gw.looksLikeKey("short"), false);
  assert.equal(gw.looksLikeKey("has space inside"), false);
  assert.equal(gw.looksLikeKey('quote"inside1234'), false);
});

// Two stand-in gateways, A and B, whose control planes are a local server: each takes only its own keys.
let server: Server;
const seen: { path: string; key: string }[] = [];
const keys = { a: ["key-for-a-0001"], b: ["key-for-b-0002", "key-for-b-0003"] };
const store = new Map<string, string>();
before(async () => {
  server = createServer((req, res) => {
    const key = String(req.headers["x-portkey-api-key"] ?? "");
    seen.push({ path: req.url ?? "", key });
    const gwId = (req.url ?? "").split("/")[1] as "a" | "b";
    if (!keys[gwId]?.includes(key)) return void res.writeHead(401).end("{}");
    res.setHeader("content-type", "application/json");
    if (req.url?.includes("/policies/usage-limits")) {
      const p = gwId === "a"
        ? { name: "Default weekly allowance per user", type: "cost", periodic_reset: "weekly", status: "active", credit_limit: 346, next_usage_reset_at: "2026-12-14T00:00:00.000Z" }
        : { name: "Monthly allowance per user", type: "cost", periodic_reset: "monthly", status: "active", credit_limit: 2000 };
      return void res.end(JSON.stringify({ data: [p] }));
    }
    if (req.url?.includes("/analytics/graphs/cost")) return void res.end(JSON.stringify({ summary: { total: 24233 }, data_points: [] }));
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  gw.useForTests({
    keychain: {
      get: async (s) => store.get(s) ?? null,
      changedAt: async () => null,
      set: async (s, k) => void store.set(s, k),
      remove: async (s) => void store.delete(s),
    },
    profiles: (["a", "b"] as const).map((id) => ({
      id,
      name: id.toUpperCase(),
      note: "",
      keysUrl: `https://${id}.example/api-keys`,
      baseUrl: `https://gw-${id}.example`,
      controlPlane: `http://127.0.0.1:${port}/${id}`,
      keychainService: `test-${id}`,
    })),
  });
});
after(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

test("gateways: import the key in use, save another gateway's key (checked first), switch, replace the active key", async () => {
  // Claude Code is on A, with A's key set by hand (not in the Keychain yet).
  writeFileSync(settingsFile, JSON.stringify({ model: "opus", env: { ANTHROPIC_BASE_URL: "https://gw-a.example", ANTHROPIC_AUTH_TOKEN: "key-for-a-0001", ANTHROPIC_CUSTOM_HEADERS: "x-portkey-provider: @bedrock-eus1" } }));
  writeFileSync(join(claudeDir, ".portkey_set_at"), "1765238400"); // the badge's date for it
  await gw.refreshGateways();
  let list = gw.portkeyGateways();
  assert.deepEqual(list.map((g) => [g.id, g.active, g.key, g.canImport]), [["a", true, null, true], ["b", false, null, false]]);

  await gw.importActiveKey();
  list = gw.portkeyGateways();
  assert.deepEqual(list[0].key, { last4: "0001", savedAt: new Date(1765238400 * 1000).toISOString() });
  assert.equal(list[0].canImport, false);
  assert.equal(store.get("test-a"), "key-for-a-0001");

  // A key B refuses isn't saved.
  await assert.rejects(gw.saveKey("b", "key-for-a-0001"), /refused/);
  await assert.rejects(gw.saveKey("b", "not a key"), /doesn't look like/);
  assert.equal(store.has("test-b"), false);

  // B's key: saved; Claude Code stays on A. B's monthly budget is read with B's own key.
  assert.deepEqual(await gw.saveKey("b", "  key-for-b-0002\n"), { settingsChanged: false });
  assert.equal(readSettings().env.ANTHROPIC_AUTH_TOKEN, "key-for-a-0001");
  list = gw.portkeyGateways();
  assert.equal(list[1].key?.last4, "0002");
  assert.equal(list[1].budget?.period, "monthly");
  assert.equal(list[1].budget?.limit, 2000);
  assert.equal(list[1].budget?.used, 242.33);

  // Switch to B: its address and key go into Claude Code's settings; the rest stays.
  await gw.useGateway("b");
  const s = readSettings();
  assert.equal(s.model, "opus");
  assert.deepEqual(s.env, { ANTHROPIC_BASE_URL: "https://gw-b.example", ANTHROPIC_AUTH_TOKEN: "key-for-b-0002", ANTHROPIC_CUSTOM_HEADERS: "x-portkey-provider: @bedrock-eus1" });
  assert.equal(JSON.parse(readFileSync(`${settingsFile}.kuroko-backup`, "utf8")).env.ANTHROPIC_BASE_URL, "https://gw-a.example");
  assert.equal(readFileSync(join(claudeDir, ".portkey_source"), "utf8"), "manual");
  assert.deepEqual(gw.portkeyGateways().map((g) => g.active), [false, true]);

  // A new key for the active gateway: its settings get it too.
  assert.deepEqual(await gw.saveKey("b", "key-for-b-0003"), { settingsChanged: true });
  assert.equal(readSettings().env.ANTHROPIC_AUTH_TOKEN, "key-for-b-0003");
  assert.ok(Math.abs(Number(readFileSync(join(claudeDir, ".portkey_set_at"), "utf8")) * 1000 - Date.now()) < 60_000);

  // Forgetting A's key: Claude Code's settings are left alone.
  await gw.removeKey("a");
  assert.equal(store.has("test-a"), false);
  assert.equal(readSettings().env.ANTHROPIC_AUTH_TOKEN, "key-for-b-0003");
  await assert.rejects(gw.useGateway("a"), /Set a key for A first/);

  // Something outside Kuroko swaps Claude Code's key: noticed, without showing either key.
  const outside = (token: string) => {
    const cur = readSettings();
    writeFileSync(settingsFile, JSON.stringify({ ...cur, env: { ...cur.env, ANTHROPIC_AUTH_TOKEN: token } }));
  };
  outside("key-for-b-0002");
  await gw.refreshGateways();
  assert.deepEqual(gw.portkeyGateways().map((g) => g.keyChanged), [false, true]);
  // Use saved key: the Keychain's key goes back into the settings.
  assert.deepEqual(await gw.restoreSavedKey(), { settingsChanged: true });
  assert.equal(readSettings().env.ANTHROPIC_AUTH_TOKEN, "key-for-b-0003");
  assert.deepEqual(gw.portkeyGateways().map((g) => g.keyChanged), [false, false]);
  assert.deepEqual(await gw.restoreSavedKey(), { settingsChanged: false });
  // Save this one instead: checked with the gateway first (a refused one isn't saved).
  outside("key-for-a-0001");
  await gw.refreshGateways();
  await assert.rejects(gw.importActiveKey(), /refused/);
  assert.equal(store.get("test-b"), "key-for-b-0003");
  outside("key-for-b-0002");
  await gw.importActiveKey();
  assert.equal(store.get("test-b"), "key-for-b-0002");
  assert.deepEqual(gw.portkeyGateways().map((g) => g.keyChanged), [false, false]);
  // Nothing saved for A yet: a key in the settings isn't "changed", just not saved.
  assert.ok(gw.portkeyGateways().every((g) => !JSON.stringify(g).includes("key-for")));

  // Each key went only to its own gateway's control plane.
  for (const r of seen) if (r.key.startsWith("key-for-b")) assert.ok(r.path.startsWith("/b/"), r.path);
});

test("gateways.json: the person's own gateways, checked; none built in", async () => {
  const { checkProfile, loadProfiles, saveProfile, removeProfile } = await import("../src/gatewayProfiles.ts");
  const file = join(root, "gateways.json");
  assert.deepEqual(loadProfiles(file), []); // no file: none
  const main = { id: "main", name: "Main", keysUrl: "https://keys.example.com/api-keys", baseUrl: "https://llm.example.com/", controlPlane: "https://cp.example.com/v1/" };
  const saved = saveProfile(main, file);
  // Trailing slashes trimmed; the Keychain entry named after it unless given.
  assert.deepEqual(saved, { ...main, note: "", baseUrl: "https://llm.example.com", controlPlane: "https://cp.example.com/v1", keychainService: "portkey-main" });
  saveProfile({ ...main, id: "old", name: "Old", baseUrl: "https://old.example.com", keychainService: "my-old-key" }, file);
  assert.deepEqual(loadProfiles(file).map((p) => [p.id, p.keychainService]), [["main", "portkey-main"], ["old", "my-old-key"]]);
  // Same id: replaced. Same address as another: refused.
  saveProfile({ ...main, name: "Main gateway" }, file);
  assert.equal(loadProfiles(file).find((p) => p.id === "main")?.name, "Main gateway");
  assert.throws(() => saveProfile({ ...main, id: "dup" }, file), /already has that API base URL/);
  assert.match(checkProfile({ ...main, id: "Has Spaces" }).problem ?? "", /lower-case/);
  assert.match(checkProfile({ ...main, controlPlane: "cp.example.com" }).problem ?? "", /control plane URL/);
  assert.match(checkProfile({ ...main, keychainService: "bad name!" }).problem ?? "", /Keychain/);
  // An optional list of the gateway's full model names: trimmed, blanks and repeats dropped.
  saveProfile({ ...main, models: [" @provider-a/us.anthropic.claude-opus-4-8 ", "", "@provider-a/us.anthropic.claude-opus-4-8"] }, file);
  assert.deepEqual(loadProfiles(file).find((p) => p.id === "main")?.models, ["@provider-a/us.anthropic.claude-opus-4-8"]);
  // Settings' form has no models field: saving from it keeps the hand-written list.
  saveProfile({ ...main, name: "Main again" }, file);
  assert.deepEqual(loadProfiles(file).find((p) => p.id === "main")?.models, ["@provider-a/us.anthropic.claude-opus-4-8"]);
  assert.match(checkProfile({ ...main, models: "claude-opus-4-8" }).problem ?? "", /list of model names/);
  removeProfile("old", file);
  assert.deepEqual(loadProfiles(file).map((p) => p.id), ["main"]);
  // A hand-edited file with a bad entry: the good ones still load.
  writeFileSync(file, JSON.stringify([{ id: "x" }, main]));
  assert.deepEqual(loadProfiles(file).map((p) => p.id), ["main"]);
  writeFileSync(file, "not json");
  assert.deepEqual(loadProfiles(file), []);
});

test("gatewayToAdd: Claude Code's address when it isn't one of the gateways", async () => {
  writeFileSync(settingsFile, JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://unknown-gw.example", ANTHROPIC_AUTH_TOKEN: "key-for-a-0001" } }));
  await gw.refreshGateways();
  assert.equal(gw.gatewayToAdd(), "https://unknown-gw.example");
  assert.ok(gw.portkeyGateways().every((g) => !g.active && !g.canImport));
  writeFileSync(settingsFile, JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://gw-a.example" } }));
  await gw.refreshGateways();
  assert.equal(gw.gatewayToAdd(), null);
});
