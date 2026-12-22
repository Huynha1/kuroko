import { test } from "node:test";
import assert from "node:assert/strict";
import { headlines } from "../src/lib/headlines.ts";

test("headlines: bold lead first, else the first sentence, cut short", () => {
  const notes = [
    "- **Spotify in Kuroko.**",
    "  - **Spotify tab.** Details.",
    "",
    "- A ticket's page shows who reported it. Its epic now also comes from somewhere else.",
    "",
    "- A pull request's Checks line is coloured by where things stand: red with a failure, amber while any check isn't through.",
    "",
    "- Settings → MCP servers: choose whether turning a server off applies to the task it's done in or every task.",
  ].join("\n");
  assert.deepEqual(headlines(notes), [
    "Spotify in Kuroko",
    "A ticket's page shows who reported it",
    "A pull request's Checks line is coloured by where things stand",
    "Settings → MCP servers: choose whether turning a server off applies to the…",
  ]);
});
