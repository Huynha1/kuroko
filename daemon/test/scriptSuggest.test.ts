import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSuggestion } from "../src/scriptSuggest.ts";

const reply = (o: unknown) => "Here it is:\n```json\n" + JSON.stringify(o) + "\n```";

test("reads the command from a ```json block", () => {
  const s = parseSuggestion(
    reply({ name: "Portkey key", label: "PK", labelColor: "yellow", color: "default", command: "~/bin/portkey-days", everySec: 600, onClick: "update-portkey", note: "Uses your script." }),
  );
  assert.deepEqual(s, {
    name: "Portkey key",
    label: "PK",
    labelColor: "yellow",
    color: "default",
    command: "~/bin/portkey-days",
    everySec: 600,
    onClick: "update-portkey",
    note: "Uses your script.",
  });
});

test("reads bare JSON with prose around it", () => {
  const s = parseSuggestion('Sure. {"command": "date +%H:%M", "label": "⏰"} Hope that helps.');
  assert.equal(s.command, "date +%H:%M");
  assert.equal(s.label, "⏰");
});

test("fills gaps: a name, default colours, every 5 minutes", () => {
  const s = parseSuggestion(reply({ command: "echo hi" }));
  assert.equal(s.name, "Command");
  assert.equal(s.labelColor, "default");
  assert.equal(s.color, "default");
  assert.equal(s.everySec, 300);
  assert.equal(s.onClick, "");
});

test("an unknown colour becomes the default", () => {
  const s = parseSuggestion(reply({ command: "echo hi", labelColor: "chartreuse", color: "BLUE" }));
  assert.equal(s.labelColor, "default");
  assert.equal(s.color, "default");
});

test("the interval is kept between 10 seconds and a day", () => {
  assert.equal(parseSuggestion(reply({ command: "x", everySec: 1 })).everySec, 10);
  assert.equal(parseSuggestion(reply({ command: "x", everySec: 999999 })).everySec, 86400);
  assert.equal(parseSuggestion(reply({ command: "x", everySec: "soon" })).everySec, 300);
});

test("a label is at most 12 characters", () => {
  assert.equal(parseSuggestion(reply({ command: "x", label: "A very long label indeed" })).label.length, 12);
});

test("a reply with no command, or not JSON, is an error", () => {
  assert.throws(() => parseSuggestion(reply({ label: "PK" })), /no command/);
  assert.throws(() => parseSuggestion("I couldn't find a script for that."), /wasn't the command/);
});
