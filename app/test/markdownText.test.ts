// The message box's formatting, on text with the selection marked: «selected» or a | cursor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFormat, continueList, formatForKey, keepLineBreaks, looksLikeMarkdown, type Format, type TextTarget } from "@/lib/markdownText";

/** A message box holding `marked` ("say «hi» now" or "say hi|"). */
function box(marked: string): TextTarget & { shown: () => string } {
  let value: string;
  let start: number;
  let end: number;
  if (marked.includes("«")) {
    start = marked.indexOf("«");
    end = marked.indexOf("»") - 1;
    value = marked.replace("«", "").replace("»", "");
  } else {
    start = end = marked.indexOf("|");
    value = marked.replace("|", "");
  }
  const t = {
    get value() {
      return value;
    },
    get selectionStart() {
      return start;
    },
    get selectionEnd() {
      return end;
    },
    replace(s: number, e: number, text: string, selStart: number, selEnd: number) {
      value = value.slice(0, s) + text + value.slice(e);
      start = selStart;
      end = selEnd;
    },
    shown: () => (start === end ? value.slice(0, start) + "|" + value.slice(start) : value.slice(0, start) + "«" + value.slice(start, end) + "»" + value.slice(end)),
  };
  return t;
}
const format = (marked: string, f: Format) => {
  const b = box(marked);
  applyFormat(b, f);
  return b.shown();
};

test("bold wraps the selection, and a second press takes it off", () => {
  assert.equal(format("say «hi» now", "bold"), "say **«hi»** now");
  assert.equal(format("say **«hi»** now", "bold"), "say «hi» now");
  assert.equal(format("say «**hi**» now", "bold"), "say «hi» now");
});

test("with nothing selected, the marks go round the cursor", () => {
  assert.equal(format("a |", "bold"), "a **|**");
  assert.equal(format("|", "code"), "`|`");
});

test("italic, strikethrough and code use their own marks", () => {
  assert.equal(format("«x»", "italic"), "_«x»_");
  assert.equal(format("«x»", "strike"), "~~«x»~~");
  assert.equal(format("«x»", "code"), "`«x»`");
});

test("a link: with text selected, the URL is selected to type over", () => {
  assert.equal(format("see «docs»", "link"), "see [docs](«https://»)");
});

test("a link: with nothing selected, its text is selected to type over", () => {
  assert.equal(format("|", "link"), "[«link text»](https://)");
});

test("a heading goes on the cursor's line, cursor at its end", () => {
  assert.equal(format("one\ntw|o", "heading"), "one\n## two|");
});

test("a list covers every line selected, and comes off again", () => {
  assert.equal(format("«a\nb»", "bullet"), "«- a\n- b»");
  assert.equal(format("«- a\n- b»", "bullet"), "«a\nb»");
  assert.equal(format("«a\nb\nc»", "number"), "«1. a\n2. b\n3. c»");
});

test("a list or quote replaces the one already there rather than stacking", () => {
  assert.equal(format("- a|", "quote"), "> a|");
  assert.equal(format("> a|", "number"), "1. a|");
});

test("a code block goes on lines of its own", () => {
  assert.equal(format("x «y»", "codeblock"), "x \n```\n«y»\n```");
  assert.equal(format("«y»", "codeblock"), "```\n«y»\n```");
});

const enter = (marked: string) => {
  const b = box(marked);
  const handled = continueList(b);
  return { handled, shown: b.shown() };
};

test("↩ in a list carries it on", () => {
  assert.deepEqual(enter("- a|"), { handled: true, shown: "- a\n- |" });
  assert.deepEqual(enter("* a|"), { handled: true, shown: "* a\n* |" });
  assert.deepEqual(enter("3. a|"), { handled: true, shown: "3. a\n4. |" });
  assert.deepEqual(enter("> q|"), { handled: true, shown: "> q\n> |" });
  assert.deepEqual(enter("  - nested|"), { handled: true, shown: "  - nested\n  - |" });
});

test("↩ on an empty item ends the list", () => {
  assert.deepEqual(enter("- a\n- |"), { handled: true, shown: "- a\n|" });
});

test("↩ outside a list, or with text selected, is left to the box", () => {
  assert.deepEqual(enter("plain|"), { handled: false, shown: "plain|" });
  assert.deepEqual(enter("- «a»"), { handled: false, shown: "- «a»" });
});

const key = (code: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  formatForKey({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, code, ...mods });

test("format shortcuts: ⌘B ⌘I ⌘E ⌘⇧X ⌘⇧K (or Ctrl)", () => {
  assert.equal(key("KeyB", { metaKey: true }), "bold");
  assert.equal(key("KeyI", { ctrlKey: true }), "italic");
  assert.equal(key("KeyE", { metaKey: true }), "code");
  assert.equal(key("KeyX", { metaKey: true, shiftKey: true }), "strike");
  assert.equal(key("KeyK", { metaKey: true, shiftKey: true }), "link");
});

test("other keys aren't formats", () => {
  assert.equal(key("KeyB"), null);
  assert.equal(key("KeyB", { metaKey: true, altKey: true }), null);
  assert.equal(key("KeyB", { metaKey: true, shiftKey: true }), null);
  assert.equal(key("KeyX", { metaKey: true }), null);
});

test("looksLikeMarkdown: spots formatting", () => {
  for (const t of ["**bold**", "an _italic_ word", "~~gone~~", "run `npm i`", "# Title", "- item", "1. first", "> quoted", "[docs](https://x.dev)", "```\ncode\n```"]) {
    assert.ok(looksLikeMarkdown(t), t);
  }
});

test("looksLikeMarkdown: ignores ordinary text", () => {
  for (const t of ["hello world", "my_snake_case_name", "2 * 3 * 4", "a - b", "costs $5 - $10", "see [this] later"]) {
    assert.ok(!looksLikeMarkdown(t), t);
  }
});

test("keepLineBreaks: a single line break shows as one", () => {
  assert.equal(keepLineBreaks("line one\nline two"), "line one\\\nline two");
});

test("keepLineBreaks: leaves paragraphs, lists, headings and code alone", () => {
  for (const t of ["para\n\nnext", "intro\n- a\n- b", "# Head\ntext", "```\na\nb\n```", "one line"]) {
    assert.equal(keepLineBreaks(t), t);
  }
});
