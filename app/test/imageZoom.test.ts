import { test } from "node:test";
import assert from "node:assert/strict";
import { clampView, clickScale, fitScale, maxScale, zoomTo } from "../src/lib/imageZoom.ts";

const area = { w: 1000, h: 600 };
const big = { w: 4000, h: 1200 };

test("fits the window, never bigger than its own size", () => {
  assert.equal(fitScale(big, area), 0.25);
  assert.equal(fitScale({ w: 100, h: 50 }, area), 1);
});

test("the spot under the pointer stays there", () => {
  const from = { scale: 1, x: 100, y: 50 };
  const at = { x: 200, y: -80 };
  const to = zoomTo(from, 2, at, big, area);
  assert.equal(to.scale, 2);
  assert.equal((at.x - to.x) / to.scale, (at.x - from.x) / from.scale);
  assert.equal((at.y - to.y) / to.scale, (at.y - from.y) / from.scale);
});

test("never past its limits, nor dragged out of sight", () => {
  assert.equal(zoomTo({ scale: 1, x: 0, y: 0 }, 999, { x: 0, y: 0 }, big, area).scale, maxScale(0.25));
  assert.deepEqual(zoomTo({ scale: 1, x: 900, y: 200 }, 0.01, { x: 0, y: 0 }, big, area), { scale: 0.25, x: 0, y: 0 });
  assert.deepEqual(clampView({ scale: 1, x: 9999, y: -9999 }, big, area), { scale: 1, x: 1500, y: -300 });
});

test("a click zooms a large picture to its own size, a small one to twice that", () => {
  assert.equal(clickScale(0.25), 1);
  assert.equal(clickScale(1), 2);
});
