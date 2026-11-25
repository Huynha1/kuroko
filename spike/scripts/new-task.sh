#!/usr/bin/env bash
# Create an isolated task: a git worktree on its own branch plus a detached
# tmux session whose shell starts inside that worktree.
#
# Usage: scripts/new-task.sh <repo-path> <task-name>
set -euo pipefail

repo="$(cd "${1:?repo path required}" && pwd)"
task="${2:?task name required}"
branch="agent/$task"
worktree="$HOME/.agent-orchestrator/worktrees/$(basename "$repo")/$task"

if tmux has-session -t "$task" 2>/dev/null; then
  echo "tmux session '$task' already exists" >&2; exit 1
fi

mkdir -p "$(dirname "$worktree")"
git -C "$repo" worktree add -b "$branch" "$worktree"

# Roll back the worktree if tmux fails, so the operation is all-or-nothing.
if ! tmux new-session -d -s "$task" -c "$worktree"; then
  git -C "$repo" worktree remove --force "$worktree"
  git -C "$repo" branch -D "$branch"
  exit 1
fi

echo "worktree: $worktree"
echo "branch:   $branch"
echo "tmux:     $task"
