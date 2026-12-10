import { test } from "node:test";
import assert from "node:assert/strict";
import { splitUrls } from "@/lib/urls";

const links = (text: string) => splitUrls(text).filter((p) => p.url).map((p) => p.url);

test("splitUrls: finds links and keeps the rest of the text", () => {
  const text = "read this ticket and plan on it https://tickets.example.com/browse/ABC-123 thanks";
  const parts = splitUrls(text);
  assert.deepEqual(parts, [
    { text: "read this ticket and plan on it " },
    { text: "https://tickets.example.com/browse/ABC-123", url: "https://tickets.example.com/browse/ABC-123" },
    { text: " thanks" },
  ]);
  assert.equal(parts.map((p) => p.text).join(""), text);
});

test("splitUrls: trailing punctuation and brackets aren't part of a link", () => {
  assert.deepEqual(links("see https://example.com/a."), ["https://example.com/a"]);
  assert.deepEqual(links("(https://example.com/a)"), ["https://example.com/a"]);
  assert.deepEqual(links("https://example.com/wiki/A_(b), ok"), ["https://example.com/wiki/A_(b)"]);
  assert.deepEqual(links("a https://example.com/x?y=1&z=2#top! b http://example.com"), ["https://example.com/x?y=1&z=2#top", "http://example.com"]);
});

test("splitUrls: plain text and bare schemes stay text", () => {
  assert.deepEqual(splitUrls("no links here"), [{ text: "no links here" }]);
  assert.deepEqual(links("just https:// on its own"), []);
  assert.deepEqual(splitUrls(""), []);
});
