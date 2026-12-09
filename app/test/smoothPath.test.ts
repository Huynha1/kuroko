import { test } from "node:test";
import assert from "node:assert/strict";
import { smoothArea, smoothPath } from "../src/lib/smoothPath.ts";

const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

test("smoothPath: nothing, a point, a straight pair", () => {
  assert.equal(smoothPath([]), "");
  assert.equal(smoothPath([{ x: 1, y: 2 }]), "M1,2");
  assert.equal(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 5 }]), "M0,0 L10,5");
});

test("smoothPath: passes through every point, never past the highest and lowest", () => {
  const pts = [{ x: 0, y: 50 }, { x: 10, y: 0 }, { x: 20, y: 50 }, { x: 30, y: 50 }, { x: 40, y: 10 }];
  const d = smoothPath(pts);
  for (const p of pts) assert.ok(d.includes(`${p.x},${p.y}`));
  const ys = nums(d).filter((_, i) => i % 2 === 1);
  assert.ok(Math.min(...ys) >= 0 && Math.max(...ys) <= 50);
});

test("smoothArea: closed down to the base", () => {
  assert.equal(smoothArea([{ x: 0, y: 1 }], 10), "");
  assert.ok(smoothArea([{ x: 0, y: 1 }, { x: 5, y: 2 }], 10).endsWith("L5,10 L0,10 Z"));
});
