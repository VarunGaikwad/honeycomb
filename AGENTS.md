# Agent guide

## Overview
- Honeycomb extends the Pi coding agent with tools, slash commands, a custom system prompt, and a TUI. It uses TypeScript ES modules and TypeBox. Pi loads `src/index.ts` directly and discovers `themes/*.json` through `package.json`.

## Commands
Run from the repository root with npm and Node.js >=22.19.0 (`package.json` and `package-lock.json`).
Pi supplies the optional peers `@earendil-works/pi-coding-agent` and `typebox` at runtime; both are dev dependencies for local checks. Results below are local, on Node.js 24.22.2 and npm 11.19.1.

| Task | Command | Verification |
| --- | --- | --- |
| Install dev dependencies | `npm install` | Not run; dependencies already present |
| Try one session / install into Pi | `pi -e ./` / `pi install ./` | Requires `pi` on `PATH`; neither run |
| Install and launch the `bee` CLI | `npm install -g .` then `bee` | Requires `pi` on `PATH` to launch; neither run |
| Typecheck `src/` (not tests) | `npm run typecheck` | Passed (`tsc --noEmit`) |
| Run all `tests/**/*.test.ts` | `npm test` | Not run: creates and removes temporary fixtures, uses Git worktrees and POSIX shell processes |
| Run one test file | `node --experimental-transform-types --test tests/commands/goal.test.ts` | Passed (7 tests with an in-memory Pi harness); substitute another test file to change suites |

- The full suite's regex and filtered `grep` tests require ripgrep (`rg`) outside the workspace, in Pi's agent `bin/` directory or on `PATH`. Plain literal search does not need it.
- No build, codegen, dev-server, lint, or format script is defined. `.prettierrc` records formatting preferences. There are no checked-in CI workflows.

## Architecture
- `bin/bee.js` forwards arguments to Pi with this extension and preserves the caller's working directory.
  `src/index.ts` registers tools, permissions, the prompt and slash commands. On `session_start`,
  `src/tui/` installs the TUI header and footer without displacing another extension's editor.
- Grouped tools implement `Tool` (`src/types/tools.ts`). `createToolSystem()` in `src/tools/index.ts`
  builds the registry; `src/extension/register-tools.ts` binds each call to its session, signal and approval callbacks.
- `src/extension/permission-modes/` gates Pi's `tool_call` event before dispatch. `ToolDispatcher`
  (`src/tools/dispatcher.ts`) validates arguments, loads project preferences per call, executes the tool,
  normalizes the result and caps text output.
- Edit `src/config/bi.config.json` for default tool groups, limits, UI copy and core instructions.
  At `before_agent_start`, `src/extension/system-instruction.ts` rebuilds the prompt with Pi's context files,
  skills and tool guidance. Project `systemPrompt.additional` and `systemPrompt.pathRules` require trust;
  path rules match only the path explicitly selected with `/rules` on this branch.
- Goals (`src/commands/goal/`) and todos persist as custom entries on the active Pi branch. Each active
  goal turn requires exactly one `goal_report`; `agent_before_settle` decides whether to continue within budget.
  Process handles and undo history reset on branch/session changes or reload. Notes in `.pi/memory.json` are project-wide.

## Conventions
- Keep TypeScript source and test files under 1000 lines; split by responsibility. Use explicit `.ts`
  extensions for relative TypeScript imports: Pi and the Node test runner load source directly.
- Keep authorization in TypeScript: execution needs a command policy or per-command approval; destructive
  filesystem and Git operations need confirmation. Remembered Bash approvals bind the exact command, cwd and
  shell to a trusted session. They never override ask/deny rules and clear on mode, branch or session changes and reload.
- Slash commands do not pass through `tool_call`. Reuse the policy and prompter for protected operations;
  recheck the session and rules after approval (see `src/commands/diff.ts`).
- For TUI output, `literal()` in `src/tui/text.ts` escapes untrusted text; `fit()` clips to the available display width.
- Group `node:test` suites by feature under `tests/`, not at the flat paths in the README's structure sketch.
  Mock Pi for hooks and commands; use temporary repositories for Git behavior.

## Gotchas
- Outside Plan mode, startup creates `.pi/config.json` only if missing and may enable `quietStartup` in
  the ignored `.pi/settings.json` only if unset. This checkout's tracked config selects the compact footer;
  the package default is detailed.
- `src/config/project.ts` allowlists preferences; projects cannot change tool groups, timeouts or authorization there.
  The separate project `.pi/permission-modes.json` accepts only `ask` and `deny` rules; invalid rules block calls.
- `/init` prompts an idle agent to edit root guidance rather than writing a template. With a UI and an
  existing `AGENTS.md`, it asks before starting that analysis.
- The `bash` tool uses `/bin/sh -c` on Linux and macOS. On Windows, `src/tools/shells.ts` selects
  available backends and prefers PowerShell for `background` and `terminal`.
- Preserve the `--bi-*` flag names. Web fetch, web search, LSP and Pi-hosted MCP resources are separate opt-ins.
  `--bi-web-search` needs `TAVILY_API_KEY` in the launching shell, not in a project file or for local checks.
- The `honeycomb-light` and `honeycomb-dark` pair ships alongside other palettes in `themes/`.
  Treat rollout notes in `plan/` as design history; check current behavior against the source and tests.
