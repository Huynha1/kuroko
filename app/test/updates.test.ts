// Settings → About / the update card: "Check again" while a version is downloaded and waiting.
// Tauri's updater is stood in for; each fake update records what happened to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Update } from "@tauri-apps/plugin-updater";
import { checkForUpdate, recheckUpdate, updateState, useUpdaterForTests } from "@/lib/updates";

function fake(version: string) {
  const log: string[] = [];
  const update = {
    version,
    body: `Notes for ${version}`,
    download: async (cb: (e: unknown) => void) => {
      cb({ event: "Started", data: { contentLength: 10 } });
      cb({ event: "Progress", data: { chunkLength: 10 } });
      log.push("downloaded");
    },
    install: async () => void log.push("installed"),
    close: async () => void log.push("closed"),
  } as unknown as Update;
  return { update, log };
}

/** A Kuroko with `version` downloaded and waiting for a restart. */
async function readyWith(version: string) {
  const first = fake(version);
  useUpdaterForTests(async () => first.update);
  await checkForUpdate();
  assert.equal(updateState().status, "ready");
  return first;
}

test("check again: a newer version replaces the one waiting", async () => {
  const first = await readyWith("0.1.25");
  const newer = fake("0.1.26");
  useUpdaterForTests(async () => newer.update, true);
  await recheckUpdate();
  const s = updateState();
  assert.equal(s.status, "ready");
  assert.equal(s.status === "ready" && s.version, "0.1.26");
  assert.deepEqual(newer.log, ["downloaded"]);
  assert.deepEqual(first.log, ["downloaded", "closed"]); // the old download let go
});

test("check again: nothing newer keeps the waiting one, and says so", async () => {
  await readyWith("0.1.25");
  useUpdaterForTests(async () => null, true);
  await recheckUpdate();
  const s = updateState();
  assert.equal(s.status === "ready" && s.version, "0.1.25");
  assert.equal(s.status === "ready" && s.note, "0.1.25 is the newest.");
  assert.equal(s.status === "ready" && s.rechecking, false);
});

test("check again: a failed check keeps the waiting one ready", async () => {
  await readyWith("0.1.25");
  useUpdaterForTests(async () => {
    throw new Error("offline");
  }, true);
  await recheckUpdate();
  const s = updateState();
  assert.equal(s.status, "ready");
  assert.equal(s.status === "ready" && s.note, "Couldn't check: offline");
});

test("the regular check leaves a waiting version alone", async () => {
  await readyWith("0.1.25");
  let asked = false;
  useUpdaterForTests(async () => {
    asked = true;
    return fake("0.1.26").update;
  }, true);
  await checkForUpdate();
  assert.equal(asked, false);
  assert.equal(updateState().status === "ready" && (updateState() as { version: string }).version, "0.1.25");
});
