// Short titles for chats (and untitled tasks), written by a small model.
//
// Kept cheap on purpose: Haiku (or the next model up, if a gateway refuses it), one turn, no tools, no settings, skills,
// plugins or MCP servers, and our own short system prompt instead of Claude
// Code's, so a title costs a few hundred tokens rather than the ~25k a normal
// session starts with. Nothing is saved as a session.

import { query } from "@anthropic-ai/claude-agent-sdk";
import { claudeExecutable } from "./claudeCode.ts";
import { claudeEnv } from "./gateway.ts";

const SYSTEM = [
  "You name conversations between a developer and a coding agent.",
  "Reply with only the title: 3 to 5 words, sentence case, no quotes, no punctuation at the end.",
  "Describe the task, not the conversation (e.g. 'Fix checkout total rounding', not 'User asks about a bug').",
].join(" ");

/**
 * The models tried for titles, cheapest first. A gateway may refuse one (at work,
 * Portkey's key isn't allowed Bedrock's Haiku: "412 … not allowed for this
 * integration"), so the next is tried, and the one that worked is used from then on.
 */
const MODELS = ["haiku", "sonnet", "opus"];
let working: Attempt | null = null;
/** Why the last title failed (every model refused), for the log and Settings. */
export let lastTitleError: string | null = null;

/**
 * One way to ask: a model, and whether to load Claude Code's settings files like a chat
 * does (`full`). Lean is the cheap default; full costs more (CLAUDE.md files and the
 * like come along) but carries whatever the chat's login needs that isn't in the env,
 * e.g. a gateway key from an apiKeyHelper script or a project's settings.
 */
export type Attempt = { model: string; full: boolean };
const key = (a: Attempt) => `${a.model}|${a.full}`;

/**
 * What to try, the way that worked last first: Haiku, Sonnet and Opus lean, then the
 * chat's own model (known to work through the gateway) lean, then with full settings.
 * "" is Claude Code's default model, as a chat without one of its own uses.
 */
export function attemptOrder(chatModel: string | null | undefined, last: Attempt | null): Attempt[] {
  const own = chatModel ?? "";
  const all: Attempt[] = [...MODELS.map((model) => ({ model, full: false })), { model: own, full: false }, { model: own, full: true }];
  const unique = all.filter((a, i) => all.findIndex((b) => key(b) === key(a)) === i);
  return last ? [last, ...unique.filter((a) => key(a) !== key(last))] : unique;
}

/** Options for a one-turn, tool-less request, lean or with a chat's settings. */
export function requestOptions(a: Attempt, cwd: string, systemPrompt: string) {
  return {
    ...claudeExecutable(),
    cwd,
    ...(a.model ? { model: a.model } : {}),
    systemPrompt,
    tools: [],
    // Lean: no settings files, but their "env" still (a gateway, with its key and what
    // "haiku" maps to, often lives there). Full: the same settings a chat loads.
    settingSources: a.full ? (["user", "project", "local"] as ("user" | "project" | "local")[]) : [],
    env: claudeEnv(),
    strictMcpConfig: true,
    mcpServers: {},
    maxTurns: 1,
    persistSession: false,
  };
}

/** A title for a conversation, or null if the model didn't give a usable one. */
export async function generateTitle(conversation: string, cwd: string, chatModel?: string | null): Promise<string | null> {
  const order = attemptOrder(chatModel, working);
  const errors: string[] = [];
  for (const attempt of order) {
    try {
      const title = await titleWith(attempt, conversation, cwd);
      working = attempt;
      lastTitleError = null;
      return title;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  lastTitleError = errors.join(" · ");
  throw new Error(`No model could write a title: ${lastTitleError}`);
}

async function titleWith(attempt: Attempt, conversation: string, cwd: string): Promise<string | null> {
  const model = attempt.model + (attempt.full ? " (with settings)" : "");
  const run = query({
    prompt: `Name this conversation:\n\n${conversation.slice(0, 3000)}`,
    options: requestOptions(attempt, cwd, SYSTEM),
  });
  let text = "";
  for await (const msg of run) {
    if (msg.type !== "result") continue;
    // An API error can come back as the reply's text ("API Error: 412 …"): never a title.
    if (msg.subtype !== "success" || msg.is_error || /^API Error\b/i.test(msg.result)) {
      throw new Error(`${model || "default model"}: ${msg.subtype === "success" ? msg.result : msg.subtype}`.slice(0, 300));
    }
    text = msg.result;
  }
  return cleanTitle(text);
}

/** The title in a model's reply: its first line, without "Title:", quotes or end punctuation. */
export function cleanTitle(raw: string): string | null {
  const line = raw.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const t = line
    .replace(/^(title:\s*)/i, "")
    .replace(/^["'`*]+|["'`*]+$/g, "")
    .replace(/[.!?:;,]+$/, "")
    .trim();
  if (!t || t.length > 60) return t ? t.slice(0, 57).trimEnd() + "…" : null;
  return t;
}
