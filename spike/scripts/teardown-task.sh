#!/usr/bin/env bash
# Tear down a task: kill its tmux session and remove its worktree.
# The branch is kept unless --delete-branch is passed, so work isn't lost.
#
# Usage: scripts/teardown-task.sh <repo-path> <task-name> [--delete-branch]
set -euo pipefail

repo="$(cd "${1:?repo path required}" && pwd)"
task="${2:?task name required}"
branch="agent/$task"
worktree="$HOME/.agent-orchestrator/worktrees/$(basename "$repo")/$task"

tmux kill-session -t "$task" 2>/dev/null || true

if [ -d "$worktree" ]; then
  if [ -n "$(git -C "$worktree" status --porcelain)" ]; then
    echo "worktree has uncommitted changes: $worktree" >&2
    echo "commit or discard them first" >&2
    exit 1
  fi
  git -C "$repo" worktree remove "$worktree"
fi

if [ "${3:-}" = "--delete-branch" ]; then
  git -C "$repo" branch -D "$branch"
fi

echo "torn down: $task"
