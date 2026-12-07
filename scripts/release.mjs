#!/usr/bin/env node
// Starts a release of the current version: node scripts/release.mjs
// Run it after scripts/version.mjs and committing. It stops if a newer Claude Agent
// SDK (and so Claude Code) is out. Then it pushes main and the tag,
// then opens the draft release (with this version's CHANGELOG notes) from your
// own gh login: GitHub won't let the workflow's token create releases in this
// repo, only upload to one. The Release workflow then builds the app and adds
// the .dmg and update files to the draft; publish it when they're there.
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
const out = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const fail = (m) => (console.error(m), process.exit(1));

const version = JSON.parse(readFileSync("app/src-tauri/tauri.conf.json", "utf8")).version;
const tag = `v${version}`;
if (out("git", ["status", "--porcelain"])) fail("Commit your changes first.");
if (out("git", ["branch", "--show-current"]) !== "main") fail("Release from main.");

// Kuroko's built-in Claude Code (for Macs without their own) comes with the Agent SDK:
// release only with the newest, so it's current as of every release.
const SDK = "@anthropic-ai/claude-agent-sdk";
const sdkInstalled = JSON.parse(readFileSync(`daemon/node_modules/${SDK}/package.json`, "utf8")).version;
const sdkLatest = out("npm", ["view", SDK, "version"]);
if (sdkInstalled !== sdkLatest)
  fail(
    `The Claude Agent SDK is ${sdkInstalled}; ${sdkLatest} is out. Update it, check it, then make the version again:\n` +
      `  (cd daemon && npm install ${SDK}@latest && npm run typecheck && npm test)`,
  );

const log = readFileSync("CHANGELOG.md", "utf8");
const notes = log.split(`\n## ${tag} `)[1]?.split("\n").slice(1).join("\n").split(/\n## /)[0].trim();
if (!notes) fail(`CHANGELOG.md has no notes for ${tag}: run scripts/version.mjs first.`);

const body = `${notes}\n\n---\n\n${readFileSync(".github/release-install.md", "utf8")}`;
const file = join(mkdtempSync(join(tmpdir(), "kuroko-release-")), "notes.md");
writeFileSync(file, body);

run("git", ["tag", tag]);
run("git", ["push", "origin", "main", tag]);
run("gh", ["release", "create", tag, "--draft", "--verify-tag", "--title", `Kuroko ${tag}`, "--notes-file", file]);
console.log(`\nDraft ${tag} is open. The Release workflow adds the files (about 10 minutes): gh run watch`);
console.log(`Then publish it: gh release edit ${tag} --draft=false --latest`);
