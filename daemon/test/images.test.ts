import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readImage } from "../src/attachments.ts";

const folder = mkdtempSync(join(tmpdir(), "kuroko-images-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
mkdirSync(join(folder, "charts"));
writeFileSync(join(folder, "charts", "sales by month.png"), PNG);
writeFileSync(join(folder, "notes.txt"), "secret");
writeFileSync(join(folder, "logo.svg"), "<svg/>");

test("reads an image relative to the task's folder", () => {
  const r = readImage(folder, "charts/sales by month.png");
  assert.equal(r.mediaType, "image/png");
  assert.deepEqual(Buffer.from(r.data, "base64"), PNG);
});

test("absolute paths and file:// links", () => {
  assert.equal(readImage("/", join(folder, "logo.svg")).mediaType, "image/svg+xml");
  assert.equal(readImage("/", `file://${join(folder, "charts", "sales%20by%20month.png")}`).mediaType, "image/png");
});

test("only images: other files aren't read", () => {
  assert.throws(() => readImage(folder, "notes.txt"), /Not an image/);
});

test("a missing file is an error", () => {
  assert.throws(() => readImage(folder, "nope.png"), /No file at .*nope\.png/);
});
