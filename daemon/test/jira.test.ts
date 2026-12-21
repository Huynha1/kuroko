import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Kuroko's folder and Claude Code's, both stand-ins (set before the modules load).
const root = mkdtempSync(join(tmpdir(), "kuroko-jira-"));
for (const d of ["state", "claude"]) mkdirSync(join(root, d));
process.env.AGENT_ORCHESTRATOR_HOME = join(root, "state");
process.env.CLAUDE_CONFIG_DIR = join(root, "claude");

const gw = await import("../src/portkeyGateways.ts");
const jira = await import("../src/jira.ts");

const store = new Map<string, string>();
gw.useForTests({
  keychain: {
    get: async (s) => store.get(s) ?? null,
    changedAt: async () => null,
    set: async (s, k) => void store.set(s, k),
    remove: async (s) => void store.delete(s),
  },
});

const configFile = join(root, "state", "jira.json");
const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
let reply: (url: string, method: string) => { status: number; body: string } = () => ({ status: 200, body: "{}" });
jira.useForTests({
  file: configFile,
  fetch: async (url, method, headers, body) => {
    calls.push({ url, method, headers, body });
    return reply(url, method);
  },
});

after(() => rmSync(root, { recursive: true, force: true }));

test("siteOf: bare hosts and pasted ticket links become the site; http is refused", () => {
  assert.equal(jira.siteOf("your-team.example.net"), "https://your-team.example.net");
  assert.equal(jira.siteOf(" https://your-team.example.net/browse/PROJ-1 "), "https://your-team.example.net");
  assert.throws(() => jira.siteOf("http://your-team.example.net"), /https/);
  assert.throws(() => jira.siteOf(""), /address/);
});

test("connect: a refused token isn't saved; an accepted one goes to the Keychain, never the file", async () => {
  reply = () => ({ status: 401, body: "" });
  await assert.rejects(jira.connect("your-team.example.net", "me@example.com", "secret-token-abcd"), /didn't accept/);
  assert.equal(store.size, 0);

  calls.length = 0;
  reply = () => ({ status: 200, body: JSON.stringify({ accountId: "1" }) });
  const s = await jira.connect("your-team.example.net", "me@example.com", "secret-token-abcd");
  assert.deepEqual([s.connected, s.site, s.email, s.tokenLast4], [true, "https://your-team.example.net", "me@example.com", "abcd"]);
  assert.equal(store.get("kuroko-jira"), "secret-token-abcd");
  assert.doesNotMatch(readFileSync(configFile, "utf8"), /secret-token/);
  // Sent only to the site, as basic auth.
  assert.equal(calls[0].url, "https://your-team.example.net/rest/api/3/myself");
  assert.equal(calls[0].headers.authorization, `Basic ${Buffer.from("me@example.com:secret-token-abcd").toString("base64")}`);
});

test("myIssues: open tickets assigned to you, with their status group and link", async () => {
  reply = () => ({
    status: 200,
    body: JSON.stringify({
      issues: [
        { key: "PROJ-7", fields: { summary: "Fix checkout", status: { name: "In Review", statusCategory: { key: "indeterminate" } }, priority: { name: "High" }, issuetype: { name: "Bug" }, project: { name: "Shop" }, updated: "2026-12-18T01:00:00Z" } },
        { key: "PROJ-8", fields: { summary: "Add search", status: { name: "To Do", statusCategory: { key: "new" } } } },
      ],
      isLast: true,
    }),
  });
  const list = await jira.myIssues();
  assert.deepEqual(
    list.map((i) => [i.key, i.statusCategory, i.status, i.priority, i.url]),
    [
      ["PROJ-7", "doing", "In Review", "High", "https://your-team.example.net/browse/PROJ-7"],
      ["PROJ-8", "todo", "To Do", null, "https://your-team.example.net/browse/PROJ-8"],
    ],
  );
  assert.match(JSON.parse(calls.at(-1)!.body!).jql, /assignee = currentUser\(\)/);
});

test("issue: description and acceptance criteria (a custom field, found by name) as text", async () => {
  reply = () => ({
    status: 200,
    body: JSON.stringify({
      key: "PROJ-7",
      names: { customfield_10050: "Acceptance Criteria" },
      fields: {
        summary: "Fix checkout",
        status: { name: "To Do", statusCategory: { key: "new" } },
        description: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "The total is " }, { type: "text", text: "wrong", marks: [{ type: "strong" }] }, { type: "text", text: "." }] },
            { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "with a coupon" }] }] }] },
          ],
        },
        customfield_10050: "Total matches the cart.",
      },
    }),
  });
  const d = await jira.issue("PROJ-7");
  assert.equal(d.description, "The total is **wrong**.\n\n- with a coupon");
  assert.equal(d.acceptanceCriteria, "Total matches the cart.");
  await assert.rejects(jira.issue("not a key; rm"), /Not a ticket key/);
});

test("comments: read with the ticket, oldest first; posting sends Jira's rich text, lines kept", async () => {
  reply = () => ({
    status: 200,
    body: JSON.stringify({
      key: "PROJ-7",
      fields: {
        summary: "Fix checkout",
        status: { name: "To Do", statusCategory: { key: "new" } },
        comment: { comments: [{ id: "1", author: { displayName: "Sam" }, created: "2026-12-17T01:00:00Z", body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Seen on iOS too" }] }] } }] },
      },
    }),
  });
  const d = await jira.issue("PROJ-7");
  assert.deepEqual(d.comments, [{ id: "1", author: "Sam", created: "2026-12-17T01:00:00Z", body: "Seen on iOS too" }]);

  calls.length = 0;
  reply = () => ({ status: 201, body: JSON.stringify({ id: "2", author: { displayName: "Me" }, created: "2026-12-18T01:00:00Z", body: { type: "doc", content: [] } }) });
  const c = await jira.addComment("PROJ-7", "Fixed in the branch.\nReady to review.\n\nThanks!");
  assert.equal(c.id, "2");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, "https://your-team.example.net/rest/api/3/issue/PROJ-7/comment");
  assert.deepEqual(JSON.parse(calls[0].body!).body.content, [
    { type: "paragraph", content: [{ type: "text", text: "Fixed in the branch." }, { type: "hardBreak" }, { type: "text", text: "Ready to review." }] },
    { type: "paragraph", content: [{ type: "text", text: "Thanks!" }] },
  ]);
  await assert.rejects(jira.addComment("PROJ-7", "   "), /Write a comment/);
});

test("a refused token is remembered until a call succeeds or you reconnect", async () => {
  reply = () => ({ status: 401, body: "" });
  await assert.rejects(jira.myIssues(), /refused/);
  assert.equal((await jira.status()).refused, true);
  reply = () => ({ status: 200, body: JSON.stringify({ issues: [], isLast: true }) });
  await jira.myIssues();
  assert.equal((await jira.status()).refused, false);
});

/** A Jira with one ticket at `status`, which allows moving to each of `to` (ids 11, 12, …). */
function workflow(status: { name: string; cat: string }, to: { name: string; cat: string }[]) {
  reply = (url, method) => {
    if (method === "GET" && url.endsWith("?fields=status")) return { status: 200, body: JSON.stringify({ fields: { status: { name: status.name, statusCategory: { key: status.cat } } } }) };
    if (method === "GET" && url.endsWith("/transitions"))
      return { status: 200, body: JSON.stringify({ transitions: to.map((t, i) => ({ id: String(11 + i), name: `Go ${t.name}`, to: { name: t.name, statusCategory: { key: t.cat } } })) }) };
    return { status: 204, body: "" };
  };
}
const posts = () => calls.filter((c) => c.method === "POST").map((c) => [c.url.replace("https://your-team.example.net/rest/api/3", ""), JSON.parse(c.body ?? "null")]);

test("transitions: the ticket's status and the moves its workflow allows; moving posts the move's id", async () => {
  workflow({ name: "To Do", cat: "new" }, [{ name: "In Progress", cat: "indeterminate" }, { name: "Done", cat: "done" }]);
  const t = await jira.transitions("PROJ-7");
  assert.deepEqual([t.status, t.statusCategory], ["To Do", "todo"]);
  assert.deepEqual(t.transitions.map((x) => [x.id, x.to, x.toCategory]), [["11", "In Progress", "doing"], ["12", "Done", "done"]]);
  calls.length = 0;
  await jira.transition("PROJ-7", "11");
  assert.deepEqual(posts(), [["/issue/PROJ-7/transitions", { transition: { id: "11" } }]]);
  await assert.rejects(jira.transition("PROJ-7", "11; drop"), /move/);
});

test("moves are off by default; set, a task's ticket moves once per step, only forward", async () => {
  assert.deepEqual((await jira.status()).moves, { start: null, review: null, done: null, linkPr: false });
  workflow({ name: "To Do", cat: "new" }, [{ name: "In Progress", cat: "indeterminate" }]);
  calls.length = 0;
  await jira.taskStep("t1", "PROJ-7", "start");
  assert.equal(calls.length, 0);

  const s = await jira.setMoves({ start: "in progress", review: "In Review", done: "Done", linkPr: true });
  assert.deepEqual(s.moves, { start: "in progress", review: "In Review", done: "Done", linkPr: true });
  await jira.taskStep("t1", "PROJ-7", "start");
  assert.deepEqual(posts(), [["/issue/PROJ-7/transitions", { transition: { id: "11" } }]]);
  // Once: not again, nor back from a later step.
  calls.length = 0;
  await jira.taskStep("t1", "PROJ-7", "start");
  assert.equal(calls.length, 0);

  // Pull request opened: to review, and linked.
  workflow({ name: "In Progress", cat: "indeterminate" }, [{ name: "In Review", cat: "indeterminate" }]);
  const pr = (state: string) => ({ gh: "ready", repos: [{ pr: { number: 3, url: "https://github.example.com/o/r/pull/3", state, title: "x", branch: "b" } }] }) as never;
  await jira.taskPrs("t1", "PROJ-7", pr("draft"));
  assert.equal(calls.length, 0);
  await jira.taskPrs("t1", "PROJ-7", pr("open"));
  assert.deepEqual(posts(), [
    ["/issue/PROJ-7/transitions", { transition: { id: "11" } }],
    ["/issue/PROJ-7/remotelink", { globalId: "https://github.example.com/o/r/pull/3", object: { url: "https://github.example.com/o/r/pull/3", title: "Pull request o/r/pull/3" } }],
  ]);
  calls.length = 0;
  await jira.taskStep("t1", "PROJ-7", "start");
  assert.equal(calls.length, 0);
});

test("moves: a ticket already done, or with no move to the status, is left as it is", async () => {
  workflow({ name: "Done", cat: "done" }, [{ name: "In Progress", cat: "indeterminate" }]);
  calls.length = 0;
  await jira.taskStep("t2", "PROJ-8", "start");
  assert.deepEqual(posts(), []);
  workflow({ name: "To Do", cat: "new" }, [{ name: "Blocked", cat: "indeterminate" }]);
  calls.length = 0;
  await jira.taskStep("t3", "PROJ-9", "start");
  assert.deepEqual(posts(), []);
});

test("disconnect: the token leaves the Keychain and the site is forgotten", async () => {
  await jira.disconnect();
  assert.equal(store.size, 0);
  assert.equal((await jira.status()).connected, false);
});
