#!/usr/bin/env node
// Sets Kuroko's version everywhere it's written: node scripts/version.mjs 0.2.0
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("usage: node scripts/version.mjs <major.minor.patch>");
  process.exit(1);
}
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
