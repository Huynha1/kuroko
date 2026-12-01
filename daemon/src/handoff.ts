// "Continue in new chat": a handoff note for a fresh chat, written by a small model
// from the old chat's conversation and the task's uncommitted changes.
//
// Cheap like titles (titles.ts): one turn, no tools, no settings, skills, plugins or
// MCP servers, our own short system prompt, nothing saved as a session. The note
// becomes the new chat's first message (as an editable draft), so the user sees and
// can correct everything the new chat is told.

import { query } from "@anthropic-ai/claude-agent-sdk";
import { attemptOrder, requestOptions, type Attempt } from "./titles.ts";

const SYSTEM = [
  "You write handoff notes so a fresh coding agent can carry on a developer's task where an earlier conversation stopped.",
  "You get the earlier conversation (most recent part) and the task's uncommitted changes.",
  "Write it to the new agent, in Markdown, under these headings: ## Goal, ## Decided so far, ## Done, ## What's left, ## Files changed.",
  "Be specific: file paths, commands, names, errors, the user's preferences and constraints. Leave out greetings and anything settled that no longer matters.",
  "Under 350 words. Start with '## Goal'; no preamble, no closing line.",
].join(" ");

/** Cheapest first (titles.ts' list); a gateway may refuse one, so the next is tried and remembered. */
let working: Attempt | null = null;

/** `chatModel`: the chat's own model, tried last (the gateway is known to accept it). */
export async function writeHandoff(material: string, cwd: string, chatModel?: string | null): Promise<string> {
  const order = attemptOrder(chatModel, working);
  let lastError: unknown = null;
  for (const attempt of order) {
    try {
      const note = await writeWith(attempt, material, cwd);
      working = attempt;
      return note;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function writeWith(attempt: Attempt, material: string, cwd: string): Promise<string> {
  const model = attempt.model || "default model";
  const run = query({
    prompt: `Write the handoff note for this task.\n\n${material}`,
    options: requestOptions(attempt, cwd, SYSTEM),
  });
  let text = "";
  for await (const msg of run) {
    if (msg.type !== "result") continue;
    if (msg.subtype !== "success" || msg.is_error || /^API Error\b/i.test(msg.result)) {
      throw new Error(`${model}: ${msg.subtype === "success" ? msg.result : msg.subtype}`.slice(0, 300));
    }
    text = msg.result.trim();
  }
  if (!text) throw new Error(`${model}: empty handoff`);
  return text;
}
