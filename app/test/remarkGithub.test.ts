import { test } from "node:test";
import assert from "node:assert/strict";
import { remarkGithub } from "../src/lib/remarkObsidian.ts";

type N = { type: string; value?: string; children?: N[]; data?: { hProperties?: Record<string, unknown> } };
const run = (...children: N[]) => {
  const tree: N = { type: "root", children };
  remarkGithub()(tree);
  return tree.children!;
};

test("a line break is a new line, and an icon stays with its text", () => {
  const icon = (url: string) => ({ type: "image", url }) as N;
  const [p] = run({ type: "paragraph", children: [icon("a"), { type: "text", value: " 0 New issues\n" }, icon("b"), { type: "text", value: " 0 Fixed issues" }] });
  assert.deepEqual(p.children!.map((c) => c.type), ["image", "text", "break", "image", "text"]);
});

test("code keeps its line breaks", () => {
  const [code] = run({ type: "code", value: "a\nb" });
  assert.equal(code.value, "a\nb");
});

test("[!WARNING] is a box", () => {
  const [q] = run({ type: "blockquote", children: [{ type: "paragraph", children: [{ type: "text", value: "[!WARNING]\nReview before merging." }] }] });
  assert.equal(q.data!.hProperties!.dataCallout, "warning");
  assert.equal(q.data!.hProperties!.dataCalloutTitle, "Warning");
  assert.equal(q.children![0].children![0].value, "Review before merging.");
});
