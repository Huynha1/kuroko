# Changelog

Every release of Kuroko, newest first. Versions follow [semantic versioning](https://semver.org):
**major** for changes that break how you use it, **minor** for new features,
**patch** for fixes. Add each change under **Unreleased** as you make it;
`node scripts/version.mjs <version>` turns that section into the release's notes.

## Unreleased

## v0.1.0 (2026-11-30)

The first release.

### Added
- **Tasks:** run several Claude Code agents side by side. Each task gets its own
  copy (git worktree) of every repo it works on, a branch, and a tmux terminal.
- **Chats:** live replies, Claude's thinking, approvals, attachments, a status line
  with usage and plan limits, and watching or stopping subagents.
- **Git bar** in the chat: what's changed, commit and push, rebase, and a link to
  the pull request or branch on GitHub.
- **Side panel:** a side chat, Changes, Files, Notes and Agents.
- **Projects:** group tasks, with shared instructions and reference files.
- **Native browser tabs**, split panes and terminals.
- **Settings:** Claude models and modes, MCP servers, appearance, status line, Storage.
- **Auto-update** from GitHub releases.
