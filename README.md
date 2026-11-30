<p align="center">
  <img src="app/src-tauri/icons/128x128@2x.png" alt="Kuroko" width="128" height="128">
</p>

<h1 align="center">Kuroko</h1>

<p align="center">
  Run several Claude Code agents side by side on your Mac, each in its own git worktree.
  <br>
  <a href="https://github.com/Huynha1/kuroko/releases/latest"><strong>Download for Apple Silicon</strong></a>
</p>

Named after the kuroko of kabuki theatre: the stagehands in black who help the
performance along unseen. (Formerly "Agent Orchestrator".)

A local macOS app for running several Claude Code agents in parallel, each in its
own git worktree and tmux session. It has a chat view built from the Agent SDK's event stream
and a real terminal for each task.

## Install (Apple Silicon Mac)

You need [Claude Code](https://docs.claude.com/en/docs/claude-code) signed in,
Node 22.18 or newer, git and tmux (`brew install node tmux`). Add `gh`
(`brew install gh`, then `gh auth login`) if agents should open pull requests.

1. Download `Kuroko_<version>_aarch64.dmg` from the
   [latest release](https://github.com/Huynha1/kuroko/releases/latest).
2. Open it and drag Kuroko into Applications.
3. The first time only: Kuroko isn't notarised by Apple, so macOS blocks it.
   Either run `xattr -cr /Applications/Kuroko.app` in Terminal, or try to open it
   and then click **Open Anyway** in System Settings → Privacy & Security.

After that Kuroko updates itself: it checks for a new release on launch and every
6 hours, downloads it in the background and offers to restart into it
(Settings → About → Check now looks straight away).

Your tasks, chats and settings live in `~/.agent-orchestrator`, so reinstalling or
updating never touches them.

### Or build it yourself

macOS doesn't block an app you built on your own Mac, so this also works where
downloaded apps aren't allowed. You also need Rust (below) and Xcode's command-line tools.

```sh
git clone https://github.com/Huynha1/kuroko ~/projects/kuroko
cd ~/projects/kuroko/daemon && npm ci --omit=dev
cd ../app && npm ci && npx tauri build --bundles app
open src-tauri/target/release/bundle/macos   # drag Kuroko.app into Applications
```

A copy you build still updates itself from the GitHub releases.

## Layout

| Path | What |
|---|---|
| `app/` | Tauri v2 app: React + TypeScript + Tailwind + shadcn/ui frontend, Rust in `app/src-tauri/` |
| `daemon/` | Node background process that owns the agent sessions, git worktrees, tmux and SQLite. Listens on `~/.agent-orchestrator/daemon.sock`; the installed app runs its bundled copy |
| `spike/` | Phase 0 test scripts (worktree/tmux tasks, SDK runner) |

## Development

### Prerequisites

- Node ≥ 22.18, tmux, Xcode
- Rust: `brew install rustup && rustup default stable`, then put it on your PATH:
  `export PATH="/opt/homebrew/opt/rustup/bin:$PATH"` (Homebrew's rustup is keg-only)

### Run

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

### Browser preview (for visual review)

While `npm run tauri dev` (or `npm run dev`) is running, open http://localhost:1420 in a
normal browser. Outside Tauri the UI runs on sample data instead of the daemon
(`app/src/dev/browserPreview.ts`), so layouts, menus and dialogs can be checked in
Chrome. Terminals don't run there. It's never part of the real app or a production build.

## Releasing

Versions follow [semantic versioning](https://semver.org): **major** (1.0.0) for
changes that break how you use it, **minor** (0.2.0) for new features, **patch**
(0.1.1) for fixes.

1. As you make changes, note them under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).
2. Make the version: `node scripts/version.mjs 0.2.0`. That section becomes the
   version's notes (dated), and the version number is set everywhere. Commit.
3. Start the release: `node scripts/release.mjs`. It pushes `main` and the tag
   `v0.2.0`, then opens a **draft** release with the changelog notes (from your own
   `gh` login: GitHub won't let the workflow create releases in this repo, only
   upload to one).
4. The **Release** workflow builds the app on GitHub, signs the update and adds
   the `.dmg` and the update files to the draft (about 10 minutes).
5. Check it, then **Publish** it (`gh release edit v0.2.0 --draft=false --latest`). Only published releases (not drafts or
   pre-releases) reach installed apps.

Updates are signed with a key that only the release workflow has
(the `TAURI_SIGNING_PRIVATE_KEY` secret; its public half is in
`app/src-tauri/tauri.conf.json`). An app only installs updates signed with it.

## Licence

[MIT](LICENSE)
