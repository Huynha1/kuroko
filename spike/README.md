# Phase 0 spike

Tests the riskiest part of the orchestrator before any UI exists:

1. A task gets its own git worktree and tmux session (`scripts/new-task.sh`).
2. Claude runs headlessly in that worktree through the Agent SDK, with every
   event written to `logs/<task>.jsonl`. That stream is what the chat pane will render.
3. Permission requests come through `canUseTool` and are answered in the terminal.
   In the app, these become the "Needs Approval" state.
4. The same session is handed to the terminal with `claude --resume <id>` inside tmux.

## Prerequisites

```sh
brew install tmux
npm install
```

## Run it

```sh
# 1. A throwaway repo to experiment on
mkdir -p /tmp/sandbox-repo && cd /tmp/sandbox-repo && git init && git commit --allow-empty -m init
cd ~/projects/agent-orchestrator/spike

# 2. Create the task
scripts/new-task.sh /tmp/sandbox-repo hello

# 3. Run the agent (Write and Bash will ask for permission)
node run-agent.mjs --task hello \
  --cwd ~/.agent-orchestrator/worktrees/sandbox-repo/hello \
  --prompt "Create HELLO.md with a one-line greeting, then run ls -la"

# 4. Hand off to the terminal using the command printed at the end
tmux send-keys -t hello "claude --resume <session-id>" Enter && tmux attach -t hello

# 5. Clean up
scripts/teardown-task.sh /tmp/sandbox-repo hello --delete-branch
```

## What to check

- Does the `init` line show `apiKeySource=none`? That means the run is billed to your
  Claude login, not an API key.
- Does `logs/hello.jsonl` contain enough structure to render chat bubbles, tool
  cards and diffs?
- Does `claude --resume` in tmux pick up the full conversation?
- Can you continue headlessly after the terminal session with `--resume <id>`?
