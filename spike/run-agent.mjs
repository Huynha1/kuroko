#!/usr/bin/env node
// Phase 0 spike: run Claude headlessly via the Agent SDK in a task worktree,
// stream every event to a JSONL log, answer permission prompts from the
// terminal, then print the command to resume the same session in tmux.
//
// Usage:
//   node run-agent.mjs --task <name> --cwd <worktree> --prompt "..." [--resume <session-id>]

import { query } from '@anthropic-ai/claude-agent-sdk';
import { createInterface } from 'node:readline/promises';
import { mkdirSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    task: { type: 'string' },
    cwd: { type: 'string' },
    prompt: { type: 'string' },
    resume: { type: 'string' },
  },
});

if (!args.task || !args.cwd || !args.prompt) {
  console.error('Usage: node run-agent.mjs --task <name> --cwd <worktree> --prompt "..." [--resume <session-id>]');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const logDir = join(here, 'logs');
mkdirSync(logDir, { recursive: true });
const logFile = join(logDir, `${args.task}.jsonl`);
const log = (event) => appendFileSync(logFile, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');

const rl = createInterface({ input: process.stdin, output: process.stdout });

// In the real app this becomes a "Needs Approval" card in the sidebar/chat.
async function canUseTool(toolName, input, { suggestions }) {
  log({ type: 'permission_request', toolName, input });
  console.log(`\n⚠️  Permission requested: ${toolName}`);
  console.log(indent(JSON.stringify(input, null, 2)));
  const answer = (await rl.question('   Allow? [y]es / [a]lways / [n]o: ')).trim().toLowerCase();

  let result;
  if (answer === 'a') result = { behavior: 'allow', updatedInput: input, updatedPermissions: suggestions };
  else if (answer === 'y' || answer === '') result = { behavior: 'allow', updatedInput: input };
  else result = { behavior: 'deny', message: 'User denied this action.' };

  log({ type: 'permission_response', toolName, behavior: result.behavior });
  return result;
}

let sessionId = args.resume;

const run = query({
  prompt: args.prompt,
  options: {
    cwd: args.cwd,
    resume: args.resume,
    permissionMode: 'default',
    canUseTool,
  },
});

try {
  for await (const msg of run) {
    log({ type: 'sdk', msg });
    if (msg.session_id) sessionId = msg.session_id;
    render(msg);
  }
} finally {
  rl.close();
}

console.log('\n────────────────────────────────────────');
console.log(`Session: ${sessionId}`);
console.log(`Log:     ${logFile}`);
console.log('Hand off to the terminal with:');
console.log(`  tmux send-keys -t ${args.task} "claude --resume ${sessionId}" Enter && tmux attach -t ${args.task}`);

// Compact rendering of the stream — a stand-in for the chat pane.
function render(msg) {
  switch (msg.type) {
    case 'system':
      if (msg.subtype === 'init') {
        console.log(`▶ session ${msg.session_id}  cwd=${msg.cwd}  model=${msg.model}  apiKeySource=${msg.apiKeySource}`);
      }
      break;
    case 'assistant':
      for (const block of msg.message.content) {
        if (block.type === 'text') console.log(`\n🤖 ${block.text}`);
        else if (block.type === 'tool_use') console.log(`\n🔧 ${block.name} ${summarize(block.input)}`);
      }
      break;
    case 'user':
      for (const block of Array.isArray(msg.message?.content) ? msg.message.content : []) {
        if (block.type === 'tool_result') {
          const text = typeof block.content === 'string' ? block.content
            : (block.content ?? []).map((c) => c.text ?? '').join('');
          console.log(`   ↳ ${block.is_error ? '❌ ' : ''}${truncate(text, 300)}`);
        }
      }
      break;
    case 'result':
      console.log(`\n✅ ${msg.subtype}  turns=${msg.num_turns}  cost=$${msg.total_cost_usd?.toFixed(4)}  ${msg.duration_ms}ms`);
      break;
  }
}

function summarize(input) {
  return truncate(input.command ?? input.file_path ?? input.pattern ?? JSON.stringify(input), 120);
}
function truncate(s, n) {
  s = String(s).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
}
function indent(s) {
  return s.split('\n').map((l) => '   ' + l).join('\n');
}
