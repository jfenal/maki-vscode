# AGENTS.md

Guidance for coding agents working in this repository.

## Temporary files

- Use the project-local `tmp/` directory (`<repo>/tmp/`) for all temporary files: scratch scripts, probes, dumps, downloads, test fixtures.
- Never use `/tmp`, `/var/tmp`, or any other tmpfs mount for temporary files.
- `tmp/` is git-ignored; never commit anything from it.

## Search

- Use `rg` (ripgrep) for all code/file searches; avoid `grep -r`, `find | xargs grep`, etc.

## Project

- `maki-vscode` is a VS Code extension (TypeScript) that runs parallel `maki` (AI coding agent) sessions in a sidebar, across git worktrees, with a Cursor-style commit message generator.
- Build: `npm run build` (tsc host compile + esbuild webview bundle). Debug via F5 (Extension Development Host).
- Key paths:
  - `src/acp/` — ACP (Agent Client Protocol) stdio JSON-RPC client for `maki acp`
  - `src/sessions/` — session manager (lifecycle, transcripts, permissions, archive/delete) + git worktree helpers
  - `src/ui/` — webview sidebar provider + bundled vanilla-DOM app (`dist/webview/app.js`)
  - `src/flows.ts` — quick-pick flows (new session, worktree, manage sessions)
  - `src/commitMessage.ts` — staged diff → `maki --print` → SCM input box
- The maki binary is at `~/.local/bin/maki`; `maki acp` speaks ACP over newline-delimited JSON-RPC on stdio.
- The SCM "Generate Commit Message" sparkle button uses the proposed API `contribSourceControlInputBoxMenu` and is **dev-only by decision**: it only appears when the dev host is launched with `--enable-proposed-api jfenal.maki-vscode` (stable VS Code strips `enabledApiProposals` regardless of package.json).