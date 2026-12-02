// Drafts in Claude's replies (text for the user to send), found in the reply's HTML tree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { leadIns, nodeText, rehypeDrafts, type HastNode } from "@/lib/drafts";

const text = (value: string): HastNode => ({ type: "text", value });
const el = (tagName: string, ...children: (HastNode | string)[]): HastNode => ({
  type: "element",
  tagName,
  properties: {},
  children: children.map((c) => (typeof c === "string" ? text(c) : c)),
});
const p = (s: string) => el("p", s);
const hr = () => el("hr");
/** The tree as tags, a draft as draft[…], for easy comparison. */
const shape = (nodes: HastNode[]): string[] =>
  nodes
    .filter((n) => n.type === "element")
    .map((n) => (n.tagName === "section" && n.properties?.dataDraft === "" ? `draft[${shape(n.children ?? []).join(", ")}]` : n.tagName === "p" ? `p:${nodeText(n)}` : n.tagName!));
const drafts = (children: HastNode[]) => {
  const tree: HastNode = { type: "root", children };
  rehypeDrafts()(tree as never);
  return shape(tree.children ?? []);
};

test("nodeText joins all the text inside", () => {
  assert.equal(nodeText(el("p", "a ", el("strong", "b"), " c")), "a b c");
  assert.equal(nodeText(undefined), "");
});

test("text between two rules is a draft", () => {
  assert.deepEqual(drafts([p("Try this:"), hr(), p("Hi team"), hr(), p("Anything else?")]), ["p:Try this:", "hr", "draft[p:Hi team]", "hr", "p:Anything else?"]);
});

test("a single rule isn't a draft", () => {
  assert.deepEqual(drafts([p("Above"), hr(), p("Below")]), ["p:Above", "hr", "p:Below"]);
});

test("a lead-in offering a message makes what follows a draft", () => {
  assert.deepEqual(leadIns([p("Here's a message you could send:"), p("Hi team,"), p("Thanks!")]).map((n) => shape([n])[0]), [
    "p:Here's a message you could send:",
    "draft[p:Hi team,, p:Thanks!]",
  ]);
});

test("a closing question stays outside the draft", () => {
  assert.deepEqual(shape(leadIns([p("Here's a reply you can paste:"), p("Sounds good."), p("Want it shorter?")])), [
    "p:Here's a reply you can paste:",
    "draft[p:Sounds good.]",
    "p:Want it shorter?",
  ]);
});

test("the draft ends at a heading", () => {
  assert.deepEqual(shape(leadIns([p("Suggested email:"), p("Hello"), el("h2", "Notes"), p("More")])), ["p:Suggested email:", "draft[p:Hello]", "h2", "p:More"]);
});

test("lists can be part of a draft", () => {
  assert.deepEqual(shape(leadIns([p("Something like this message to send:"), p("Update:"), el("ul", el("li", "one"))])), [
    "p:Something like this message to send:",
    "draft[p:Update:, ul]",
  ]);
});

test("describing something isn't offering a draft", () => {
  const kids = [p("The response has three fields:"), el("ul", el("li", "id"))];
  assert.deepEqual(shape(leadIns(kids)), ["p:The response has three fields:", "ul"]);
});

test("a table or code after the lead-in isn't treated as a draft", () => {
  assert.deepEqual(shape(leadIns([p("Here's a message to send:"), el("table")])), ["p:Here's a message to send:", "table"]);
});

test("a long paragraph ending in a colon isn't a lead-in", () => {
  const long = `Here's a message ${"that goes on ".repeat(12)}you could send:`;
  assert.deepEqual(shape(leadIns([p(long), p("Hi")])), [`p:${long}`, "p:Hi"]);
});
