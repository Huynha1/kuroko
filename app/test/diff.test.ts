import { test } from "node:test";
import assert from "node:assert/strict";
import { countChanges, editRows, lineDiff, patchOf, patchRows } from "../src/lib/diff.ts";

test("lineDiff: shared lines stay plain, a change sits by what it replaced", () => {
  const rows = lineDiff("a\nb\nc", "a\nB\nc");
  assert.deepEqual(rows, [
    { kind: "same", text: "a" },
    { kind: "del", text: "b" },
    { kind: "add", text: "B" },
    { kind: "same", text: "c" },
  ]);
  assert.deepEqual(countChanges(rows), { added: 1, removed: 1 });
});

test("lineDiff: empty sides", () => {
  assert.deepEqual(lineDiff("", "x\ny"), [{ kind: "add", text: "x" }, { kind: "add", text: "y" }]);
  assert.deepEqual(lineDiff("x", ""), [{ kind: "del", text: "x" }]);
  assert.deepEqual(lineDiff("", ""), []);
});

test("patchRows: numbered as in the file, a gap between hunks", () => {
  const rows = patchRows([
    { oldStart: 10, oldLines: 2, newStart: 10, newLines: 2, lines: [" keep", "-old", "+new"] },
    { oldStart: 40, oldLines: 1, newStart: 40, newLines: 2, lines: [" x", "+y", "\\ No newline at end of file"] },
  ]);
  assert.deepEqual(rows, [
    { kind: "same", text: "keep", line: 10 },
    { kind: "del", text: "old", line: 11 },
    { kind: "add", text: "new", line: 11 },
    { kind: "gap" },
    { kind: "same", text: "x", line: 40 },
    { kind: "add", text: "y", line: 41 },
  ]);
});

test("patchOf: only a well-formed patch", () => {
  assert.equal(patchOf(null), undefined);
  assert.equal(patchOf({ structuredPatch: [] }), undefined);
  assert.equal(patchOf({ structuredPatch: [{ lines: [] }] }), undefined);
  assert.equal(patchOf({ structuredPatch: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: ["+a"] }] })?.length, 1);
});

test("editRows: the patch once run, else the input", () => {
  assert.deepEqual(editRows("Write", { content: "a\nb" }, undefined), [{ kind: "add", text: "a" }, { kind: "add", text: "b" }]);
  assert.equal(editRows("Bash", { command: "ls" }, undefined), null);
  const multi = editRows("MultiEdit", { edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d" }] }, undefined);
  assert.equal(multi?.filter((r) => r.kind === "gap").length, 1);
  const run = editRows("Edit", { old_string: "a", new_string: "b" }, [{ oldStart: 5, oldLines: 1, newStart: 5, newLines: 1, lines: ["-a", "+b"] }]);
  assert.deepEqual(run, [{ kind: "del", text: "a", line: 5 }, { kind: "add", text: "b", line: 5 }]);
});
