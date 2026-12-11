import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_STATUS_LINE,
  commandOf,
  formatCost,
  formatCountdown,
  formatDuration,
  formatTokens,
  levelColor,
  parseStatusLine,
  textColor,
} from "@/lib/statusLine";

const now = Date.parse("2026-12-02T12:00:00Z");
const inSec = (s: number) => new Date(now + s * 1000).toISOString();

test("formatCountdown: the biggest unit left", () => {
  assert.equal(formatCountdown(inSec(3 * 86400 + 100), now), "3d");
  assert.equal(formatCountdown(inSec(5 * 3600 + 100), now), "5h");
  assert.equal(formatCountdown(inSec(45 * 60 + 10), now), "45m");
  assert.equal(formatCountdown(inSec(30), now), "<1m");
});

test("formatCountdown: past or unknown is null", () => {
  assert.equal(formatCountdown(inSec(-10), now), null);
  assert.equal(formatCountdown(null, now), null);
  assert.equal(formatCountdown("not a date", now), null);
});

test("formatTokens", () => {
  assert.equal(formatTokens(950), "950");
  assert.equal(formatTokens(12_345), "12.3k");
  assert.equal(formatTokens(12_000), "12k");
  assert.equal(formatTokens(450_400), "450k");
  assert.equal(formatTokens(1_200_000), "1.2M");
  assert.equal(formatTokens(2_000_000), "2M");
});

test("formatCost", () => {
  assert.equal(formatCost(0), "$0.00");
  assert.equal(formatCost(0.004), "$0.004");
  assert.equal(formatCost(0.42), "$0.42");
  assert.equal(formatCost(12.3), "$12.30");
});

test("formatDuration", () => {
  assert.equal(formatDuration(8_000), "8s");
  assert.equal(formatDuration(252_000), "4m 12s");
  assert.equal(formatDuration(3_900_000), "1h 05m");
});

test("levelColor: green, then yellow from 35%, orange from 60%, red from 85%", () => {
  assert.equal(levelColor(34).text, "text-emerald-400");
  assert.equal(levelColor(35).text, "text-yellow-400");
  assert.equal(levelColor(60).text, "text-orange-400");
  assert.equal(levelColor(85).text, "text-red-400");
  assert.equal(levelColor(120).bar, "bg-red-400");
});

test("textColor: a named colour, or nothing for default and unknown", () => {
  assert.equal(textColor("yellow"), "#facc15");
  assert.equal(textColor("default"), undefined);
  assert.equal(textColor("chartreuse"), undefined);
});

// ── Saved settings ──

const save = (o: unknown) => JSON.stringify(o);
const ALL_KNOWN = save(["context", "fiveHour", "weekly", "portkey", "portkeyKey", "cost", "tokens", "cache", "time", "turns", "branch", "changes", "prs", "mcp", "dev", "script"]);

test("nothing saved: the defaults", () => {
  assert.deepEqual(parseStatusLine(null, null), DEFAULT_STATUS_LINE);
});

test("broken JSON: the defaults", () => {
  assert.deepEqual(parseStatusLine("{oops", null), DEFAULT_STATUS_LINE);
});

test("the old single command becomes your first command, in the same place", () => {
  const s = parseStatusLine(save({ segments: ["context", "script", "cost"], script: { command: "~/bin/pk", everySec: 60, onClick: "renew" } }), ALL_KNOWN);
  assert.equal(s.commands.length, 1);
  const c = s.commands[0];
  assert.equal(c.command, "~/bin/pk");
  assert.equal(c.everySec, 60);
  assert.equal(c.onClick, "renew");
  assert.equal(c.name, "Custom command");
  assert.equal(c.labelColor, "default");
  assert.deepEqual(s.segments, ["context", `cmd:${c.id}`, "cost"]);
  assert.equal(commandOf(s, s.segments[1]), c);
  assert.ok(!("script" in s));
});

test("an old empty command just goes", () => {
  const s = parseStatusLine(save({ segments: ["context", "script", "cost"], script: { command: "  ", everySec: 300, onClick: "" } }), ALL_KNOWN);
  assert.deepEqual(s.commands, []);
  assert.deepEqual(s.segments, ["context", "cost"]);
});

test("your commands are kept; a figure for one that's gone is dropped", () => {
  const pk = { id: "pk1", name: "Portkey", label: "PK", labelColor: "yellow", color: "default", command: "x", everySec: 300, onClick: "" };
  const s = parseStatusLine(save({ segments: ["context", "cmd:pk1", "cmd:gone", "nonsense"], commands: [pk] }), ALL_KNOWN);
  assert.deepEqual(s.commands, [pk]);
  assert.deepEqual(s.segments, ["context", "cmd:pk1"]);
});

test("a command saved with fields missing gets the defaults for them", () => {
  const s = parseStatusLine(save({ segments: ["cmd:a"], commands: [{ id: "a", command: "date" }] }), ALL_KNOWN);
  assert.equal(s.commands[0].everySec, 300);
  assert.equal(s.commands[0].color, "default");
  assert.equal(s.commands[0].label, "");
});

test("figures added since you saved show up after Context; ones you hid stay hidden", () => {
  const s = parseStatusLine(save({ segments: ["context", "cost"] }), save(["context", "cost", "time"]));
  // MCP and the limits are new to these settings: switched on. Time was known and hidden: stays off.
  assert.equal(s.segments[0], "context");
  assert.ok(s.segments.includes("mcp"));
  assert.ok(s.segments.includes("fiveHour"));
  assert.ok(!s.segments.includes("time"));
  assert.equal(s.segments.at(-1), "cost");
});

test("gauges you didn't set keep their defaults", () => {
  const s = parseStatusLine(save({ segments: ["context"], gauges: { context: "ring" } }), ALL_KNOWN);
  assert.deepEqual(s.gauges, { ...DEFAULT_STATUS_LINE.gauges, context: "ring" });
});

test("blank commands in Hidden are dropped; set-up ones and ones in the line stay", () => {
  const blank = { id: "b1", name: "", label: "", labelColor: "default", color: "default", command: "", everySec: 300, onClick: "" };
  const s = parseStatusLine(
    save({
      segments: ["context", "cmd:b2"],
      commands: [blank, { ...blank, id: "b2" }, { ...blank, id: "b3" }, { ...blank, id: "named", name: "Portkey" }],
    }),
    ALL_KNOWN,
  );
  assert.deepEqual(s.commands.map((c) => c.id), ["b2", "named"]);
});

test("parseStatusLine: a command whose click ran update-portkey becomes the built-in Portkey key figure", () => {
  const saved = {
    segments: ["context", "cmd:pk1", "cost"],
    commands: [
      { id: "pk1", name: "Portkey key", label: "PK", labelColor: "yellow", color: "default", command: "~/bin/portkey-days", everySec: 300, onClick: "update-portkey" },
      { id: "x2", name: "Other", label: "", labelColor: "default", color: "default", command: "date", everySec: 60, onClick: "open ." },
    ],
  };
  const s = parseStatusLine(JSON.stringify(saved), ALL_KNOWN);
  assert.deepEqual(s.segments, ["context", "portkeyKey", "cost"]);
  // Its click is gone (the command itself is kept, hidden); other commands are untouched.
  assert.equal(s.commands.find((c) => c.id === "pk1")?.onClick, "");
  assert.equal(s.commands.find((c) => c.id === "x2")?.onClick, "open .");
  // Already showing the figure: not added twice.
  const again = parseStatusLine(JSON.stringify({ ...saved, segments: ["portkeyKey", "cmd:pk1"] }), ALL_KNOWN);
  assert.deepEqual(again.segments, ["portkeyKey"]);
});

test("parseStatusLine: the Portkey key figure is new for older saved settings", () => {
  const s = parseStatusLine(JSON.stringify({ segments: ["context", "cost"] }), JSON.stringify(["context", "cost", "portkey"]));
  assert.ok(s.segments.includes("portkeyKey"));
  assert.ok(DEFAULT_STATUS_LINE.segments.includes("portkeyKey"));
});
