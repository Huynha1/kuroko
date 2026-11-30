// Short titles for chats (and untitled tasks), written by a small model.
//
// Kept cheap on purpose: Haiku (or the next model up, if a gateway refuses it), one turn, no tools, no settings, skills,
// plugins or MCP servers, and our own short system prompt instead of Claude
// Code's, so a title costs a few hundred tokens rather than the ~25k a normal
// session starts with. Nothing is saved as a session.

import { query } from "@anthropic-ai/claude-agent-sdk";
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
let working: string | null = null;

/** A title for a conversation, or null if the model didn't give a usable one. */
export async function generateTitle(conversation: string, cwd: string): Promise<string | null> {
  const order = working ? [working, ...MODELS.filter((m) => m !== working)] : MODELS;
  let lastError: unknown = null;
  for (const model of order) {
    try {
      const title = await titleWith(model, conversation, cwd);
      working = model;
      return title;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function titleWith(model: string, conversation: string, cwd: string): Promise<string | null> {
  const run = query({
    prompt: `Name this conversation:\n\n${conversation.slice(0, 3000)}`,
    options: {
      cwd,
      model,
      systemPrompt: SYSTEM,
      tools: [],
      // No settings files (for a lean, cheap call), but their "env" still: a gateway
      // (Portkey at work) lives there, with its key and what "haiku" maps to. Without
      // it the title request goes straight to Anthropic, unauthenticated, and fails.
      settingSources: [],
      env: claudeEnv(),
      strictMcpConfig: true,
      mcpServers: {},
      maxTurns: 1,
      persistSession: false,
    },
  });
  let text = "";
  for await (const msg of run) {
    if (msg.type !== "result") continue;
    // An API error can come back as the reply's text ("API Error: 412 …"): never a title.
    if (msg.subtype !== "success" || msg.is_error || /^API Error\b/i.test(msg.result)) {
      throw new Error(`${model}: ${msg.subtype === "success" ? msg.result : msg.subtype}`.slice(0, 300));
    }
    text = msg.result;
  }
  return clean(text);
}

function clean(raw: string): string | null {
  const line = raw.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const t = line
    .replace(/^(title:\s*)/i, "")
    .replace(/^["'`*]+|["'`*]+$/g, "")
    .replace(/[.!?:;,]+$/, "")
    .trim();
  if (!t || t.length > 60) return t ? t.slice(0, 57).trimEnd() + "…" : null;
  return t;
}
