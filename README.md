# Maki for VS Code

Run parallel [maki](https://github.com/tontinton/maki) agent sessions inside VS Code — in a sidebar, across git worktrees — with a full graphical editor for all maki configuration.

![Sessions sidebar](resources/maki.svg)

## Features

### Sessions

- **Sidebar view** in the secondary (right) sidebar: one tab per session, live transcript streamed over [ACP](https://agentclientprotocol.com) (`maki acp`), permission prompts surfaced in the composer, and a details sub-panel.
- **Parallel sessions**: start as many agent sessions as you like; each runs its own `maki acp` process.
- **Git worktrees**: create a session in a dedicated worktree so agents work on isolated branches without disturbing your checkout.
- **Resume**: stopped or disconnected sessions can be restarted from the composer with one click.
- **Manage**: rename (F2), archive/unarchive, and delete sessions; transcripts persist per session.

### Commit messages

- **Generate Commit Message** turns the staged diff into a commit message via `maki --print` and drops it into the SCM input box.
  - The sparkle button inside the SCM input box uses a proposed VS Code API and only appears in a dev host launched with `--enable-proposed-api jfenal.maki-vscode`. The command itself (`Maki: Generate Commit Message`) works everywhere.

### Settings editor

A graphical editor for **both user-level** (`~/.config/maki/`) **and project-level** (`<git root>/.maki/`) configuration — no more hand-editing TOML:

- **MCP servers** — stdio (command array + environment) and HTTP (url, headers, oauth) servers, plus `defer_tools`.
  - **Import…** discovers MCP servers already configured in other agent tools — Claude Desktop, Claude Code (user & project), Cursor, Antigravity, Codex CLI, and `.agents/` directories — de-duplicates them (same endpoint across different names collapses into one entry with per-source chips), and lets you tick which servers land at user level, project level, or both.
- **Permissions** — default effect, per-tool allow/deny rules, per-MCP-server tool rules.
- **Providers** — custom model providers (OpenAI / OpenAI-responses / Anthropic / Google protocols), models, headers.
- **init.lua** — the `maki.setup()` options (UI, agent, provider, storage, net, telemetry, …) edited as form fields, with a safety warning when the existing file contains extra code.
- **Commands** — custom slash commands (`commands/*.md` with frontmatter).
- **Folder trust** — project-level config is trust-gated by maki; the editor shows the trust state and can add/remove trust in place.

All saves are validated before writing (unknown provider keys, invalid MCP names, timeouts, …), so the editor can never produce a config that breaks maki at startup.

## Requirements

- VS Code **1.106.0** or newer.
- The `maki` CLI installed and on your `PATH` (or set `maki.binary`). Check with `maki --version`.
- For project-level configuration, the workspace folder must be trusted by maki (`maki trust add --yes <path>`); the settings UI exposes this as a button.

## Extension settings

| Setting | Default | Description |
| --- | --- | --- |
| `maki.binary` | `maki` | Path to the maki executable. |
| `maki.yolo` | `false` | Run agent sessions with `--yolo` (skip all permission prompts). |

## Commands

| Command | Description |
| --- | --- |
| `Maki: New Session` | Start a session in the current folder. |
| `Maki: New Worktree Session` | Start a session in a new git worktree. |
| `Maki: Manage Sessions` | Quick-pick to switch, rename, archive, or delete sessions. |
| `Maki: Generate Commit Message` | Generate a commit message from staged changes. |
| `Maki: Open Sidebar` | Focus the sessions view. |
| `Maki: Open Settings` | Open the settings editor (project level when a folder is open). |
| `Maki: Open User Settings` | Open the settings editor at user level. |

## Building from source

```sh
npm install
npm run build   # tsc host compile + esbuild webview bundle
```

Then press <kbd>F5</kbd> (Extension Development Host) or package with `vsce`. Smoke tests for the config layer live in `tmp/smoke-*.cjs` (run `npm run compile` first, then `node tmp/smoke-import.cjs`, etc.).

## How it works

- `src/acp/` — minimal ACP client: newline-delimited JSON-RPC over the stdio of `maki acp`.
- `src/sessions/` — session manager (lifecycle, transcripts, permissions, persistence) and git worktree helpers.
- `src/config/` — parsers/serializers/validators for every maki config file (`mcp.toml`, `permissions.toml`, `providers.toml`, `init.lua`, `commands/`), the MCP import scanner, and folder-trust integration.
- `src/ui/` — webview sidebar and settings editor, bundled with esbuild into `dist/webview/`.

## License

Unlicensed — all rights reserved for now.