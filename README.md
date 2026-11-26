# Kuroko

Formerly "Agent Orchestrator". Named after the kuroko of kabuki theatre: the
stagehands in black who help the performance along unseen.

A local macOS app for running several Claude Code agents in parallel, each in its
own git worktree and tmux session. It has a chat view built from the Agent SDK's event stream
and a real terminal for each task.

Plans, decisions and status live in the Obsidian vault:
`~/Documents/HenryObsidian/Projects/Agent Orchestrator/`.

## Layout

| Path | What |
|---|---|
| `app/` | Tauri v2 app: React + TypeScript + Tailwind + shadcn/ui frontend, Rust in `app/src-tauri/` |
| `daemon/` | Node background process that will own the agent sessions and SQLite. Listens on `~/.agent-orchestrator/daemon.sock` |
| `spike/` | Phase 0 test scripts (worktree/tmux tasks, SDK runner) |

## Prerequisites

- Node ≥ 22.18, tmux, Xcode
- Rust: `brew install rustup && rustup default stable`, then put it on your PATH:
  `export PATH="/opt/homebrew/opt/rustup/bin:$PATH"` (Homebrew's rustup is keg-only)

## Run

```sh
# App (first run compiles Rust, takes a few minutes)
cd app && npm install && npm run tauri dev

# The app starts the daemon automatically (log: ~/.agent-orchestrator/daemon.log).
# To run it by hand instead, or poke at it:
cd daemon && npm install && npm start
npm run ping            # → "pong"
node src/client.ts state
node src/client.ts projects.add '{"repoPath":"~/projects/some-repo"}'
```

Attach to any task's terminal from your own terminal app:
`tmux -L agent-orchestrator attach -t '=<project>_<task>'`

## Browser preview (for visual review)

While `npm run tauri dev` (or `npm run dev`) is running, open http://localhost:1420 in a
normal browser. Outside Tauri the UI runs on sample data instead of the daemon
(`app/src/dev/browserPreview.ts`), so layouts, menus and dialogs can be checked in
Chrome. Terminals don't run there. It's never part of the real app or a production build.
