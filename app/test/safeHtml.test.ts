import { test } from "node:test";
import assert from "node:assert/strict";
import { rehypeSafeHtml } from "../src/lib/safeHtml.ts";

type N = { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: N[] };
const run = (children: N[]): N => {
  const tree: N = { type: "root", children };
  rehypeSafeHtml()(tree as never);
  return tree;
};
const text = (n: N): string => (n.type === "text" ? n.value ?? "" : (n.children ?? []).map(text).join(""));

test("a bot's <details> list becomes elements; the comment goes", () => {
  const t = run([{ type: "raw", value: '<!-- id: approval -->\n<ul><li><details open><summary>🟠 <code>/apps/x/</code> (required: 1)</summary><ul><li>someone</li></ul></details></li></ul>' }]);
  assert.equal(text(t).includes("id: approval"), false);
  const ul = t.children!.find((c) => c.tagName === "ul")!;
  const details = ul.children![0].children![0];
  assert.equal(details.tagName, "details");
  assert.equal(details.properties!.open, true);
  assert.equal(details.children![0].tagName, "summary");
  assert.equal(details.children![0].children!.find((c) => c.tagName === "code")!.children![0].value, "/apps/x/");
});

test("inline HTML split around Markdown text nests it", () => {
  const t = run([{ type: "raw", value: "<b>" }, { type: "text", value: "bold" }, { type: "raw", value: "</b>" }]);
  assert.equal(t.children![0].tagName, "b");
  assert.equal(text(t.children![0]), "bold");
});

test("unsafe tags and attributes are dropped", () => {
  const t = run([{ type: "raw", value: '<script>alert(1)</script>' }, { type: "raw", value: '<a href="javascript:alert(1)" onclick="x()">hi</a><img src="http://x/a.png" onerror="y()">' }]);
  assert.equal(text(t).includes("alert"), false);
  const a = t.children!.find((c) => c.tagName === "a")!;
  assert.deepEqual(a.properties, {});
  const img = t.children!.find((c) => c.tagName === "img")!;
  assert.deepEqual(img.properties, {});
});

test("entities are decoded", () => {
  const t = run([{ type: "raw", value: "<span>a &amp; b &lt;c&gt; &#39;d&#39;</span>" }]);
  assert.equal(text(t), "a & b <c> 'd'");
});
