// What a task's branch is called. Kuroko names it once a repo copy has changes, so the
// name has to follow the repo's own rules before anything is pushed:
//   1. the project's branch name template (set on the project's page), if it has one;
//   2. a rule written down in a repo copy (its CLAUDE.md, AGENTS.md, CONTRIBUTING or pull
//      request template) or in the project's CLAUDE.md: a line about branches with a
//      pattern in it, e.g. "Branch names: EEAC-<n>-<short-desc>";
//   3. otherwise agent/<task name>.
// A rule that needs a ticket the task doesn't have (no "EEAC-123" in its title) can't be
// followed yet: the task gets agent/<name>, and its notes tell the agent the rule.

import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/** A naming rule: `template` uses {ticket} (EEAC-435), {n} (435) and {slug} (fix-the-thing). */
export interface BranchRule {
  template: string;
  /** Where it came from, for the task's notes ("the project's settings", "repo/CLAUDE.md"). */
  source: string;
  /** As it was written there ("EEAC-<n>-<short-desc>"). */
  written: string;
}

// The names people give a pattern's parts, by what they stand for.
const NUMBER = new Set(["n", "num", "number", "no", "id", "ticketnumber", "ticketno", "ticketid", "issuenumber", "jiranumber"]);
const TICKET = new Set(["ticket", "ticketkey", "key", "jira", "jirakey", "jiraticket", "jiraid", "issue", "issuekey", "issueid"]);
const SLUG = new Set([
  "slug", "desc", "description", "shortdesc", "shortdescription", "short", "name", "summary", "title",
  "feature", "featurename", "topic", "change", "what", "kebabcase", "kebabdescription", "branchname",
]);

/**
 * A written pattern ("EEAC-<n>-<short-desc>", "feature/{ticket}-{slug}") as a template, or
 * null if it isn't one: no part Kuroko can fill, a part it can't ("<type>"), or not a
 * possible branch name.
 */
export function toTemplate(written: string): string | null {
  let unknown = false;
  let parts = 0;
  const template = written.replace(/<([^<>{}]+)>|\{([^<>{}]+)\}/g, (_, a: string | undefined, b: string | undefined) => {
    const key = (a ?? b ?? "").toLowerCase().replace(/[^a-z]/g, "");
    parts++;
    if (NUMBER.has(key)) return "{n}";
    if (TICKET.has(key)) return "{ticket}";
    if (SLUG.has(key)) return "{slug}";
    unknown = true;
    return "";
  });
  if (unknown || parts === 0) return null;
  // What's left must be fit for a branch name: letters, digits, - _ . /
  if (!/^[A-Za-z0-9._/{}-]+$/.test(template)) return null;
  return template;
}

/** The first branch naming rule in some text (a CLAUDE.md, a CONTRIBUTING.md…). */
export function findRule(text: string, source: string): BranchRule | null {
  for (const line of text.split("\n")) {
    if (!/branch/i.test(line)) continue;
    // `In backticks` first, then a bare word with a <part> or {part} in it.
    const quoted = [...line.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
    const bare = [...line.matchAll(/[^\s`'"(]*[<{][A-Za-z _-]+[>}][^\s`'"),;]*/g)].map((m) => m[0].replace(/[.:]+$/, ""));
    for (const written of [...quoted, ...bare]) {
      const template = toTemplate(written);
      if (template) return { template, source, written };
    }
  }
  return null;
}

/** Files in a repo copy where a branch naming rule is written down, in the order they're read. */
const RULE_FILES = [
  "CLAUDE.md",
  "AGENTS.md",
  "CONTRIBUTING.md",
  ".github/CONTRIBUTING.md",
  "docs/CONTRIBUTING.md",
  ".github/pull_request_template.md",
  ".github/PULL_REQUEST_TEMPLATE.md",
  "PULL_REQUEST_TEMPLATE.md",
];

/** A rule from the first of these repo folders that has one, else from the project's CLAUDE.md. */
export function ruleOnDisk(repoDirs: { dir: string; name: string }[], projectDir: string | null): BranchRule | null {
  const read = (file: string) => {
    try {
      return existsSync(file) ? readFileSync(file, "utf8") : "";
    } catch {
      return "";
    }
  };
  for (const { dir, name } of repoDirs) {
    for (const f of RULE_FILES) {
      const rule = findRule(read(join(dir, f)), `${name}/${relative(dir, join(dir, f))}`);
      if (rule) return rule;
    }
  }
  if (projectDir) return findRule(read(join(projectDir, "CLAUDE.md")), "the project's CLAUDE.md");
  return null;
}

/**
 * The project's own template as a rule. Written as a pattern ("EEAC-{n}-{slug}") or just a
 * prefix ("EEAC-", "feature/"), which then gets the ticket and the slug after it.
 */
export function projectRule(setting: string | null | undefined): BranchRule | null {
  const written = setting?.trim();
  if (!written) return null;
  const template = toTemplate(written) ?? (/^[A-Za-z0-9._/-]+$/.test(written) ? `${written}{ticket-}{slug}` : null);
  return template ? { template, source: "the project's settings", written } : null;
}

/**
 * The branch name a rule gives a task, or null when it can't: it needs a ticket the
 * task doesn't have, or nothing would be left of it.
 */
export function applyRule(template: string, task: { ticketKey: string | null; slug: string }): string | null {
  const ticket = task.ticketKey;
  const n = ticket?.match(/(\d+)$/)?.[1] ?? null;
  if ((/\{ticket\}|\{n\}/.test(template)) && !ticket) return null;
  const name = template
    // A prefix's optional ticket: "EEAC-435-" when there is one, nothing when not.
    .replace("{ticket-}", ticket ? `${ticket}-` : "")
    .replace(/\{ticket\}/g, ticket ?? "")
    .replace(/\{n\}/g, n ?? "")
    .replace(/\{slug\}/g, task.slug)
    // Tidy what an empty part leaves: "a--b", "a-/b", a trailing "-".
    .replace(/-{2,}/g, "-")
    .replace(/[-_.]+\//g, "/")
    .replace(/^[-_./]+|[-_./]+$/g, "")
    .slice(0, 100);
  return name && !name.includes("..") ? name : null;
}
