import { test } from "node:test";
import assert from "node:assert/strict";
import { imageLabel, imageSource } from "@/lib/imageSource";

test("web images", () => {
  assert.deepEqual(imageSource("https://example.com/a.png"), { kind: "web", url: "https://example.com/a.png" });
  assert.deepEqual(imageSource("HTTP://example.com/a.png"), { kind: "web", url: "HTTP://example.com/a.png" });
});

test("inline images", () => {
  assert.equal(imageSource("data:image/png;base64,AAAA")?.kind, "data");
  // Other inline data isn't an image.
  assert.equal(imageSource("data:text/html,<script>"), null);
});

test("files on this Mac: absolute, ~/, relative and file://", () => {
  assert.deepEqual(imageSource("/Users/me/chart.png"), { kind: "file", path: "/Users/me/chart.png" });
  assert.deepEqual(imageSource("~/Desktop/shot.png"), { kind: "file", path: "~/Desktop/shot.png" });
  assert.deepEqual(imageSource("out/chart.png"), { kind: "file", path: "out/chart.png" });
  assert.deepEqual(imageSource("file:///Users/me/My%20Chart.png"), { kind: "file", path: "/Users/me/My Chart.png" });
});

test("spaces written as %20 are spaces in a path", () => {
  assert.deepEqual(imageSource("charts/Sales%20by%20month.png"), { kind: "file", path: "charts/Sales by month.png" });
  // A stray % stays as written.
  assert.deepEqual(imageSource("100%.png"), { kind: "file", path: "100%.png" });
});

test("anything else isn't loaded", () => {
  for (const s of ["", "   ", undefined, null, "javascript:alert(1)", "blob:https://x/1", "mailto:a@b.c"]) assert.equal(imageSource(s), null, String(s));
});

test("imageLabel: the alt text, else the file's name", () => {
  assert.equal(imageLabel("Sales chart", imageSource("x.png")), "Sales chart");
  assert.equal(imageLabel("", imageSource("/a/b/chart.png")), "chart.png");
  assert.equal(imageLabel(undefined, imageSource("https://example.com/img/logo.svg?v=2")), "logo.svg");
  assert.equal(imageLabel(undefined, imageSource("https://example.com/")), "example.com");
  assert.equal(imageLabel(undefined, null), "Image");
});
