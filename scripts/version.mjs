#!/usr/bin/env node
// Makes a new version: node scripts/version.mjs 0.2.0
// - CHANGELOG.md: what's under "Unreleased" becomes this version's notes (the
//   release page on GitHub shows them);
// - the version number, everywhere it's written.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const version = process.argv[2];
const fail = (m) => (console.error(m), process.exit(1));
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) fail("usage: node scripts/version.mjs <major.minor.patch>");

const current = JSON.parse(readFileSync("app/src-tauri/tauri.conf.json", "utf8")).version;
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
if (newer(version, current) <= 0) fail(`${version} isn't newer than the current ${current}`);

// Check the changelog before changing anything.
const log = "CHANGELOG.md";
const text = readFileSync(log, "utf8");
if (text.includes(`## v${version} `)) fail(`CHANGELOG.md already has v${version}`);
const unreleased = text.split("## Unreleased")[1]?.split(/\n## /)[0].trim();
if (!unreleased) fail("Nothing under ## Unreleased in CHANGELOG.md: write what changed first");

const now = new Date(); // local date, not UTC
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
writeFileSync(log, text.replace("## Unreleased\n", `## Unreleased\n\n## v${version} (${today})\n`));

const json = (path, edit) => {
  const data = JSON.parse(readFileSync(path, "utf8"));
  edit(data);
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
};
json("app/src-tauri/tauri.conf.json", (c) => (c.version = version));
json("app/package.json", (c) => (c.version = version));
json("daemon/package.json", (c) => (c.version = version));
const cargo = "app/src-tauri/Cargo.toml";
writeFileSync(cargo, readFileSync(cargo, "utf8").replace(/^version = ".*"$/m, `version = "${version}"`));
// Keep the lock files in step.
execFileSync("npm", ["install", "--package-lock-only", "--silent"], { cwd: "app", stdio: "inherit" });
execFileSync("npm", ["install", "--package-lock-only", "--silent"], { cwd: "daemon", stdio: "inherit" });
execFileSync("cargo", ["update", "-p", "kuroko", "--offline"], { cwd: "app/src-tauri", stdio: "inherit" });

console.log(`Kuroko is now ${version}. Commit, then: git tag v${version} && git push origin main v${version}`);
