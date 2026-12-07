# Releasing Kuroko

Versions follow [semantic versioning](https://semver.org): **major** (1.0.0) for
changes that break how you use it, **minor** (0.2.0) for new features, **patch**
(0.1.1) for fixes.

1. As you make changes, note them under **Unreleased** in [CHANGELOG.md](../CHANGELOG.md).
   Update the Claude Agent SDK too (`cd daemon && npm install @anthropic-ai/claude-agent-sdk@latest`,
   then typecheck and test): it carries the Claude Code that Kuroko's chats use on a Mac
   without its own, and `release.mjs` won't release with an older one.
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
