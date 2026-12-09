// "Describe it" for a status line command (Settings → Status line): Claude writes the
// command, its label and what clicking it runs, from what the user asks for.
//
// It may look around the home folder (read only: Read, Glob, Grep, nothing that runs or
// edits), so it can find the user's own scripts (in ~/bin, say) rather than guess.
// Settings then runs the command it wrote and shows what it prints. Models are tried as
// titles are (Haiku, then up; then the user's settings, for a gateway's key).

import { homedir } from "node:os";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { attemptOrder, requestOptions, type Attempt } from "./titles.ts";

const COLORS = ["default", "gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;

const SYSTEM = `You set up one figure in the status line under a chat in Kuroko, a desktop app for Claude Code.
The figure runs a shell command through the user's login shell (zsh -lc) in the task's folder every few minutes and shows the first line it prints, with a short label before it.
It gets Claude Code's status line JSON on stdin (session_id, cwd, model.display_name, workspace.current_dir, cost.total_cost_usd, context_window.used_tokens), so jq can read that.
Optionally, clicking the figure runs another command in a terminal (e.g. renewing a key).

Look around first when it helps (read only): the user's ~/bin, ~/.local/bin, ~/.zshrc and similar, to use their own scripts and tools rather than guess. Keep the command short, fast (under a few seconds) and safe to run often: it must only read, never change anything.
Print just the value, short (e.g. "7d", "3 open", "$1.20"): the label says what it is. ANSI colours work, but prefer the label and colour fields.

Reply with only a JSON object, no prose, in a \`\`\`json block:
{"name": "what it is, 1-3 words (e.g. Battery)", "label": "very short, e.g. PK, or empty", "labelColor": one of ${COLORS.join("|")}, "color": colour of the printed text, one of the same, "command": "the shell command", "everySec": seconds between runs (60-3600; longer for slow or rarely changing things), "onClick": "command run in a terminal when clicked, or empty (never one that renews or swaps a Portkey key: Kuroko manages those keys itself)", "note": "one short sentence on what it does or anything the user must set up"}`;

export interface SuggestedCommand {
  name: string;
  label: string;
  labelColor: string;
  color: string;
  command: string;
  everySec: number;
  onClick: string;
  note: string;
}

let working: Attempt | null = null;

/** What `request` asks for, given the command as it stands (and what it last printed). */
export async function suggestCommand(request: string, current: unknown): Promise<SuggestedCommand> {
  const prompt = [
    `What the user wants: ${request.trim().slice(0, 2000)}`,
    current ? `\nThe figure as it is now (change only what they ask; keep the rest):\n${JSON.stringify(current).slice(0, 3000)}` : "",
  ].join("\n");
  const errors: string[] = [];
  for (const attempt of attemptOrder(null, working)) {
    try {
      const out = await ask(attempt, prompt);
      working = attempt;
      return out;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      // A reply that wasn't JSON isn't a refused model: trying a bigger one is still worth it.
    }
  }
  throw new Error(`Couldn't write the command: ${errors.join(" · ")}`.slice(0, 600));
}

const READ_TOOLS = ["Read", "Glob", "Grep"];

async function ask(attempt: Attempt, prompt: string): Promise<SuggestedCommand> {
  const run = query({
    prompt,
    options: { ...requestOptions(attempt, homedir(), SYSTEM), tools: READ_TOOLS, allowedTools: READ_TOOLS, maxTurns: 12 },
  });
  let text = "";
  for await (const msg of run) {
    if (msg.type !== "result") continue;
    const name = attempt.model || "default model";
    if (msg.subtype !== "success" || msg.is_error || /^API Error\b/i.test(msg.result)) {
      throw new Error(`${name}: ${msg.subtype === "success" ? msg.result : msg.subtype}`.slice(0, 300));
    }
    text = msg.result;
  }
  return parseSuggestion(text);
}

/** The command in Claude's reply (a ```json block, or the first {…}), tidied and kept in range. */
export function parseSuggestion(raw: string): SuggestedCommand {
  const body = /```(?:json)?\s*([\s\S]*?)```/.exec(raw)?.[1] ?? raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new Error(`The reply wasn't the command: ${raw.slice(0, 160)}`);
  }
  const str = (k: string, max: number) => (typeof o[k] === "string" ? (o[k] as string).trim().slice(0, max) : "");
  const color = (k: string) => ((COLORS as readonly string[]).includes(str(k, 20)) ? str(k, 20) : "default");
  const command = str("command", 2000);
  if (!command) throw new Error("The reply had no command.");
  const every = Number(o.everySec);
  return {
    name: str("name", 40) || "Command",
    label: str("label", 12),
    labelColor: color("labelColor"),
    color: color("color"),
    command,
    everySec: Number.isFinite(every) ? Math.min(86400, Math.max(10, Math.round(every))) : 300,
    onClick: str("onClick", 2000),
    note: str("note", 300),
  };
}
