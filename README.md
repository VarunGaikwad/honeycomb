# Honeycomb

Honeycomb extends the [Pi coding agent](https://pi.dev) with permission-aware tools,
workflow commands, and a customizable terminal UI. Launch it with `bee` or load it directly in Pi.

[Quick start](#usage) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [ISC license](LICENSE)

## What Honeycomb adds

- Inspect and manage your session with `/diff`, `/doctor`, `/tasks`, and `/stats`.
- Track multi-step work with `/goal`, branch-local todos, and project notes.
- Control tool access with permission modes, per-tool rules, and interactive approvals.
- Customize the terminal with compact or detailed status footers and bundled light and dark themes.

## Usage

You'll need Node.js 22.19 or later, npm, and `pi` on your `PATH`.

```bash
npm install -g @preapexis/honeycomb
bee
```

`bee` starts Pi with Honeycomb loaded and forwards Pi session arguments. The existing
`--bi-*` flags keep their names for compatibility. If you prefer to keep using `pi`,
install Honeycomb through Pi instead:

```bash
pi install npm:@preapexis/honeycomb
```

To work from source, clone this repository and run these commands from the checkout:

```bash
# Try for one session (no install needed)
pi -e ./

# Install as a local package
pi install ./

# Or copy into the global extensions directory
mkdir -p ~/.pi/agent/extensions/honeycomb
cp -r . ~/.pi/agent/extensions/honeycomb
```

### Read-only subagents

Ask `Use a subagent to review src/cart.ts for bugs.` or, for a specific profile,
`Use the reviewer subagent to check src/cart.ts.` The main agent otherwise works
on its own. Submit the request when Pi is idle in a trusted workspace, outside
Plan and No prompts modes. Queued, quoted, negated, slash-template, and
extension-injected requests do not authorize delegation.

To define a profile, create `.pi/agents/reviewer.md`:

```markdown
---
name: reviewer
description: Finds correctness bugs and missing tests.
tools: [read]
model: inherit
---
Review the assigned files. Cite file and line numbers and explain each finding.
```

Use `read` for workspace text, `glob` for permitted filenames, or `[]` for no
tools. Omitted `tools` defaults to `[read]`. Omit `model` or use `inherit` for the
main agent's model; `provider/model-id` must be available in Pi and in the session's
model scope. A different provider or endpoint needs explicit consent before it
receives the task, role, or workspace text. Provider retention policies apply.
Profiles are reloaded per request without a restart; no files are generated.
Ignored Markdown files work locally, and teams can opt to track just those profiles.
If no profiles are available, a generic request uses a bundled reader. An unknown
named profile never falls back to another agent.

Children get only the assigned task, their role, and permitted tool results—not
the main transcript. They cannot edit, run commands or tests, attach images, or
call another agent. The main agent verifies findings and makes any edits or runs
tests through normal approvals. Existing rules still apply: restricted files
and profiles that would prompt for access are not sent to children. Only one
child runs at a time; several can run in one request within the shared time and
token budget. Escape cancels delegation and discards late results.

### Bash approvals

In a trusted interactive project, an eligible Bash prompt can remember an exact
command for the current session. The command, arguments, working directory and
shell must match; explicit ask/deny rules still apply. Approvals are in memory
and are cleared on session, branch, or permission-mode changes and reloads.
Only literal standalone commands and the command after a simple
`cd /absolute/path && command` are eligible. Remembering a command from that
chain approves the displayed chain once, not future chains. Other shell syntax
continues to require its normal approval. A remembered command may still behave
differently if its executable, files or environment change.

Inside pi:

- `/init` — analyzes the codebase and generates/updates `AGENTS.md` at the project root
- `/goal <objective>` — starts a persistent goal with a bounded automatic continuation loop
- `/goal` or `/goal status` — show the saved goal and its progress
- `/goal pause`, `/goal resume`, `/goal clear` — manage the current goal
- `/goal edit <objective>`, `/goal budget <1-50>` — update the objective or iteration limit
- `/diff [staged|unstaged]` — browse tracked Git changes without a model call
- `/doctor` — diagnose Honeycomb preferences, permission rules, inactive tools, and Git availability
- `/tasks [jobs]` — view the current branch's goal and todos, or inspect managed jobs
- `/allowed-tools` — read-only alias for `/permissions`; `/checkpoint` — alias for `/rewind` (latest eligible Honeycomb file operation only)
- `/verify [focus]` — ask the current agent to inspect and run permitted checks; in Plan mode, propose checks only
- `/plan [request]` — enter Plan mode or start a planning turn; `/plan show` displays the session note subject to read rules
- `/security-review staged|unstaged` — explicitly approve a bounded local diff for a separate tool-free model review
- `/help`, `/skills`, `/context [details]`, `/status` — local command discovery and session metadata
- **Tldr** keeps replies short by default; ask for more detail when you want it. This guides reply length, not the model's token limit.
- **Minimal-code** favors the simplest readable code that does the job and checks it with a focused test or runnable example.
- **Sherlock** asks one question at a time when a request is unclear, using each answer to narrow down what you want before acting. Clear requests need no questions. All three skills apply by default in their scope; you can also use `/skill:tldr <request>`, `/skill:minimal-code <task>`, or `/skill:sherlock <request>`.
- `/stats [recent <1–10>]` — local session usage, not provider billing
- `/memory [note-number]`, `/remember <note>` — browse project notes or append one with confirmation
- `/rules [relative-path|clear]` — select or clear a branch-local path for scoped project instructions
- `/hooks [jobs on|off]` — opt in to local job completion notifications
- `/tool-search [name]` — search registered tool names and see which are active without calling them
- `/lsp` — open the optional language server setup menu
- `/worktree [list|create <directory-name>|leave]` — list Git checkouts, create a detached checkout, or find your way back to the main checkout
- `/btw [question]` — ask a standalone question without adding it to the main transcript
- `/rewind` — preview and restore the latest tracked Honeycomb file operation; `/rewind history [turn]` is preview only
- `/review` — reviews the current changes
- `/review-diff quality|tests staged|unstaged [--json]` — a separate, tool-free review of an approved local diff
- `/simplify` — looks for opportunities to simplify code
- `/council [task]` — runs the independent council agents (architect, critic, jester, pragmatist) in parallel via the `subagent` tool
- `/orchestrator [task]` — runs planner → implementer → tester in sequence via the `subagent` tool
- Interactive mode uses a responsive welcome panel, prompt chevron, status footer, and collapsible tool output. A session named with Pi's `/name <name>` appears on the prompt border, or in the footer when another extension supplies the editor. The detailed footer shows session usage across all recorded entries (including other branches), estimated cost, and elapsed wall time including time away. Set `ui.footerStyle` to `"compact"` in `.pi/config.json` for a two-line footer with the model, directory and Git status, estimated cost per session and per prompt, and permission mode. The `esc to interrupt` hint appears while the agent is running. The package default is `"detailed"`. Use **Ctrl+O** (Pi's default) to expand tool output and `/session` to see usage statistics.
- Select a bundled theme in `/settings` → **Theme**: `honeycomb-light`, `honeycomb-dark`,
  `catppuccin-mocha`, `github-dark`, `tokyo-day`, `tokyo-night`, `vercel-black`, or `vercel-light`.
  To try the Honeycomb pair and match your terminal's appearance: `pi -e ./ --theme ./themes/honeycomb-light.json --theme ./themes/honeycomb-dark.json --use-theme honeycomb-light/honeycomb-dark`.
  If you previously selected `honeycomb`, switch to `honeycomb-dark` to keep the original palette.

Goal state is stored in the current Pi session transcript, so it survives session
resume and follows session branches. Active goals continue through Pi's
`agent_before_settle` lifecycle hook, up to 8 automatic iterations by default
(configurable with `/goal budget`). `/goal resume` grants another bounded run
after budget exhaustion. Pressing Escape pauses the goal; use `/goal resume` to
continue. Each turn must send exactly one `goal_report`; missing or duplicate
reports stop the loop. When blocked, the agent should ask one focused question
rather than guess. Honeycomb relies on the agent's report and verification evidence for
completion/blocker decisions; this is not an independent verifier, and it does
not guarantee a goal will finish within the iteration budget.

### Reviewing and managing a session

| Command | Behavior and limits |
| --- | --- |
| `/diff` | TUI only. Tab switches staged/unstaged; use arrows and Enter to load one file's patch on demand. `n`/`p` opens the next/previous patch; Esc goes back or closes the picker. Untracked files and submodule changes are omitted. The viewer honors `git_diff` rules, asks before showing sensitive paths, and does not modify the worktree or index. |
| `/doctor` | Read-only diagnostics in TUI or RPC. Shows effective settings and why supported preferences were ignored, without printing raw config or credential values. TUI also shows whether Honeycomb's editor is active and how that affects its shortcuts. Use `/permissions` for rule details and `/hotkeys` for all bindings. |
| `/tasks [jobs]` | Read-only. Todos and goal state follow the active branch; verification is agent-reported. In TUI press Tab for the newest 100 managed jobs (`background` and `terminal`); Enter shows up to 8,000 characters of permitted output, `r` refreshes, Esc goes back. RPC `/tasks jobs` shows status only. Plan mode and restrictive `process` rules can hide jobs. The view never starts, stops or sends input to jobs. |
| `/help [command]` | Lists discovered extension, prompt and skill commands. Pi TUI built-ins are not included in discovery; `/clear` corresponds to `/new`, `/config` to `/settings`, and `/exit` to `/quit`. |
| `/skills` | Lists loaded skill metadata and separately lists exposed skill commands; does not read skill bodies. |
| `/context [details]` | Shows estimated token usage and metadata counts. `details` lists permitted workspace instruction paths from Pi's prompt metadata, not file contents or exact context after compaction. |
| `/stats [recent <1–10>]` | Current-session totals in TUI or RPC. In a trusted idle TUI outside Plan and No prompts, `recent` asks before aggregating logs from Pi's active session directory. Only same-workspace logs up to 4 MiB are counted; saved branches are included and forks may duplicate history. No transcript text or provider quota is shown. Use `session_stats:*` to restrict access. |
| `/status` | Shows local model, trust, permission mode, active tool count and goal status. No provider quota request is made. |
| `/verify [focus]` | Starts a model turn with the focus text and current conversation. The agent inspects checks and uses existing tool permissions; in Plan mode it is instructed to propose checks only. |
| `/plan [request]` | Idle TUI only. Enters Plan without starting a turn unless a request is supplied; `/plan show` displays the session note if read rules allow it. It does not leave No prompts or Bypass, or approve implementation. |
| `/security-review staged\|unstaged` | Idle TUI only, outside Plan and No prompts. Sends the selected tracked local diff (maximum 12 KB) to the selected provider only after confirmation; protected diffs are refused. No conversation or tools are sent. Provider retention policies apply. |
| `/review-diff quality\|tests staged\|unstaged [--json]` | Same consent and scope as `/security-review`, in a trusted project. Choose correctness/maintainability or test coverage. `--json` displays a schema-validated report locally or rejects malformed output. Neither role runs tests, tools, or a separate agent. `/review` still reviews the local working tree as before. |
| `/btw` | Idle TUI only, outside Plan and No prompts. After confirmation, the active provider receives the question, but no main transcript, project files, or tools. Esc cancels. Usage is shown separately in the overlay. Provider retention policies still apply. Inline questions can appear in Pi's input history; use bare `/btw` for a separate input field. |
| `/rewind` | Idle TUI only, outside Plan and No prompts. Previews the affected paths and always asks for confirmation. Supports tracked `edit`, `write`, `apply_patch`, and `notebook_edit`; a newly created file can be removed, but parent directories are left in place. Refuses changed files. Multi-file rollback is best-effort and reports incomplete restores. History is bounded and in memory; it does not survive branch changes, reload, or session switch. Shell commands, Git state, and conversation history are not rewound. |
| `/rewind history [turn]` | List tracked turns or preview created/modified paths for one turn. Turn numbers are local to the current branch lifetime. This does not restore files, show file bodies, or navigate the conversation; use bare `/rewind` for the last operation and Pi `/tree` for conversation navigation. |
| `/hooks [jobs on\|off]` | Local completion notifications for permitted managed jobs. Off by default and reset on branch/session changes or reload. Does not run scripts or display job output. |

The `todo` tool also supports `update`, optional `description`, `status`
(`pending`, `in_progress`, `completed`), and `blockedBy` (existing task IDs).
`blockedBy: []` clears dependencies. Older todo entries remain readable. These
fields are for tracking, not automatic job execution.

### Project notes and path-scoped instructions

Use `/memory` or `/memory <number>` to browse the same `.pi/memory.json` used by
the `memory` tool. `/remember <note>` previews and appends a note after approval.
These commands need an idle trusted TUI outside Plan and No prompts; they don't
send notes to a provider or add them to the model prompt. Inline notes may appear
in Pi's input history. Avoid saving secrets: project notes are plain text on disk.

To opt in to path-scoped instructions, put patterns and instructions in your
trusted project's `.pi/config.json`, for example:

```json
{
  "systemPrompt": {
    "pathRules": [{ "pattern": "src/ui/**/*.ts", "instructions": "Use the shared terminal render helpers." }]
  }
}
```

In the TUI, run `/rules src/ui/panel.ts` to select an eligible file path on this
branch (the file may not exist yet), `/rules` to show the selection, or `/rules clear`
to clear it. Future turns receive only matching rules for that explicitly selected path.
`*`, `?` and path components of `**` are supported. Rules do not change permissions,
run hooks, or automatically import `.claude/rules/`.

### Tool discovery and file matching

`/tool-search [name]` shows tool names and active/inactive status for the current
session in TUI or RPC. Active means exposed to the model, not authorized to run.
This is not a usage log. See the [tool parity matrix](plan/tools/tool-parity.md).

`glob` lists files matching a relative pattern such as `src/**/*.ts`, with an
optional workspace subdirectory as its search root. Patterns support `*`, `?`,
and `**` as a path component. `find` searches names by substring. `glob` skips
symlinks, protected paths, and `.pi`/`.bi` state directories, and bounds both the
scan and the results. It does not parse project `.gitignore` files.

`grep` searches a workspace file or directory and returns matching lines as
`path:line:text` by default. Supply exactly one of `query` and `pattern`.

| Call | Matches |
| --- | --- |
| `{"query":"foo\|bar"}` | The literal text `foo\|bar`, including the pipe |
| `{"pattern":"foo\|bar"}` | Lines containing `foo` or `bar` |
| `{"path":"src","query":"TODO","glob":"*.{ts,tsx}","-i":true}` | Case-insensitive literal text in TypeScript and TSX files under `src` |

Regex and filtered searches use ripgrep from Pi's agent `bin` directory or
`PATH`. They follow ripgrep's traversal and file selection rules. Use `type`
for a named ripgrep file type. Plain literal search also works without ripgrep
and includes hidden and ignored files. `output_mode: "files_with_matches"` lists
file names; `"count"` returns `path:count` for files with matching lines (not the
number of occurrences within a line). In `"content"` mode, `context: 0–10` adds
surrounding lines marked `path-line-text`. `filesystem.maxGrepMatches` caps matches
in content mode or the number of files in the other modes.

Honeycomb's `read` can attach a workspace PNG or JPEG up to 2 MiB and 4,096 pixels
on either axis. Omit `offset` and `limit`. Attachments require a trusted project,
an interactive approval for that file, and an image-capable model. Protected,
linked, and outside-workspace images are refused. The provider and local session
may retain the attachment; don't approve files with secrets.

`notebook_edit` edits the source of one existing cell in a local nbformat 4
`.ipynb` file (up to 1 MiB). Read the notebook first, then provide `path`,
zero-based `cell_index`, exact `old_source`, and `new_source`. For array sources,
join the strings without adding separators. Honeycomb previews the change and requires
one-time approval; cells are never executed, and bytes outside the selected
source value are preserved. Both the filesystem and agent groups must be enabled
so the edit can be tracked by `/rewind`. This tool is unavailable in Plan mode.

### Optional local language-server queries

In an idle, trusted Pi terminal, open `/lsp`. Use the arrow keys and Enter to
choose **TypeScript / JavaScript** or **Use an existing server**, or Esc to exit.
On macOS/Linux with npm on `PATH`, Honeycomb can download the displayed versions from
npm and install them under `~/.bi-lsp/` only after confirmation. npm lifecycle
scripts are disabled, and project and global npm packages are not changed. The
existing-server option takes an absolute executable path outside the workspace
and requires `--stdio` support. Managed setup needs a data folder outside the workspace.

Enabling a server for the current session is a separate confirmation. You can
also opt in at launch with `--bi-lsp-server /absolute/path/to/server`. If no
managed, configured or `PATH` TypeScript server is found, rotating working tips
point to `/lsp`. The tool starts one process per approved query and is blocked
in Plan and No prompts modes.
For example, send `{"action":"definition","path":"src/index.ts","language_id":"typescript","line":0,"character":0}`.
Positions are zero-based UTF-16. `implementation`, `references`, and `hover` also take a position.
`document_symbols` shows symbols in one file; it and `diagnostics` omit the
position. Diagnostics require a server that supports pull or publishes on open.

Only use a server you trust: it receives the source file and workspace path,
and can read other files or run code under your user account. This is not a
sandbox. Honeycomb does not honor server requests for client actions (such as applying
edits); returned locations are limited to permitted workspace files. Each request
has an eight-second deadline, so cold or large projects may time out.

### Git worktrees

From the root of a trusted Git checkout in an idle Pi terminal:

- `/worktree` or `/worktree list` lists linked checkouts and marks the current one.
- `/worktree create <directory-name>` previews a new subdirectory and the exact
  commit to check out in detached HEAD state. Creation needs explicit confirmation
  and a clean checkout. Ordinary untracked files still block creation; registered
  nested worktrees are separate checkouts and don't count as parent changes, even
  if `git status` lists them as untracked. Changes inside submodules are ignored.
  Checkout hooks and external Git filters are disabled for this command.
- `/worktree leave` identifies the main checkout and warns about local changes
  in the current linked checkout. It leaves the checkout and all files intact.

Open a new Pi session to use a different checkout. These commands never switch
Pi's working directory, remove worktrees, or create branches.

### Optional public web fetch

Launch Pi with `pi -e ./ --bi-web-fetch` in a trusted workspace. Ask the model,
for example, “Read `https://example.org/` and summarize it.” The model proposes
URLs via `web_fetch`; Honeycomb previews the full destination and asks for approval on
**each** request. Plan, No prompts, and noninteractive sessions cannot fetch.

The tool issues an HTTPS GET to a public IPv4 address on the default port. It
uses no cookies, credentials, or proxy and does not execute page scripts. The
site sees the requested URL (including query parameters) and your network address.
Never put secrets in URLs. Redirects are not followed: the model must request
any new destination separately. Only uncompressed text, HTML, Markdown, and JSON
are supported, with a 10-second deadline, a 128 KiB response cap, and truncated
model output. Returned text is untrusted. This feature does not search the web.

### Optional Tavily web search

Set `TAVILY_API_KEY` in the shell that launches Pi, then run
`pi -e ./ --bi-web-search` in a trusted workspace. Do not put the key in
`settings.json`, project files, or chat. If the key is missing, Honeycomb leaves
`web_search` inactive and shows a startup warning and a working tip.

Ask the model to search for a topic. Honeycomb previews the exact query and requires
one-time approval before sending it to Tavily. Tavily receives the query and
returns up to five results to Honeycomb; the model sees those results, not the API
key. Avoid sending secrets in queries. Plan, No prompts, and noninteractive
sessions cannot search. `web_fetch` remains separate and does not need a key.

### Optional Pi MCP resource access

Configure an MCP server you trust in Pi and check its name and source in `/mcp`.
Then launch `pi -e ./ --bi-mcp-resource-server docs`, replacing `docs` with the
exact configured server name. The flag does not configure or connect a server;
Pi still owns connections, authentication and tool exposure.

If Pi exposes `list_mcp_resources`, `list_mcp_resource_templates`, or
`read_mcp_resource`, Honeycomb requires the selected server explicitly and asks for
one-time approval for each call. Resource reads show the URI before approval.
Honeycomb blocks these calls without the flag, in untrusted projects, in Plan or No
prompts mode, and without an interactive UI. Existing deny rules can match the
server name or URI, for example `read_mcp_resource:docs`.

This gate applies only to those three resource tools, not other MCP capabilities.
Pi controls output handling: listed metadata and returned text or images can
reach the model, and binary data can be saved to temporary files. This is not a
text-only mode. Check which server a project config selects before approving.

### Tool execution safety

On Windows, `powershell` runs native PowerShell commands, preferring PowerShell
7 (`pwsh.exe`) and falling back to Windows PowerShell. `bash` is available
when Pi can locate a working POSIX shell. `background` and `terminal` prefer
PowerShell on Windows and name the selected shell in their descriptions.
On Linux and macOS these shell tools use `/bin/sh -c`. On every platform
`run_code` passes JavaScript directly to the current Node executable.

PowerShell commands require one-time approval and honor matching deny rules,
including when started through `background` or `terminal`. Plan and No prompts
modes block PowerShell execution.

Shell, background, terminal, and code-execution tools require either an
`allowCommand` policy supplied to `createExecutionTools()` or per-command
approval through the tool context. Destructive filesystem and Git operations
also require a UI approval callback; both kinds of operation are denied when
the extension has no UI or configured policy.

Managed process IDs and output belong to the Pi session that started them.
Session replacement, branch changes, and shutdown (including reload) retire
those IDs and cancel in-flight execution. Honeycomb closes its process pipes and
terminates still-running managed process groups on POSIX and process trees on Windows.
Commands that leave their process group or outlive its exited leader are not
covered by cleanup.

### TUI activity indicator

Thinking starts with `Thoughtweaving… · Model is reasoning` and a slowly pulsing lavender (`#B7A2ED`) `✧`.
General work starts with `Materializing… · Agent is active` and a mint (`#90CEBA`) `✦` with an orbiting dot.
Both phases have 15 wordings and cycle through alternatives such as `Synapsing…` and `Sparkforging…`.
Each activity keeps its phrase for the current run and advances to the next one the
next time that activity occurs in a new run. Tool and reply statuses pair a creative
phrase with a plain description, for example `Pageflipping… · Reading files`,
`Taskjuggling… · Running tools`, or `Wordsmithing… · Writing reply`. Descriptions come
from events, not tool arguments, so they don't show filenames, search terms, or commands.
When input or approval is needed, a static `◇ Waiting for your input…` takes priority.
`BI_ASCII=1` uses ASCII symbols, separators, and ellipses; `NO_COLOR=1` disables the custom colors.

### Low-code configuration

Edit [`src/config/bi.config.json`](src/config/bi.config.json) for common defaults;
all tool groups are enabled by default:

| Setting | What it changes |
| --- | --- |
| `toolGroups.filesystem` / `execution` / `git` / `agent` / `advanced` | Registers or disables the corresponding tool group |
| `filesystem.defaultReadLimit` | Default number of lines returned by `read` |
| `filesystem.maxReadLineLength` | Maximum displayed characters per line before truncation |
| `filesystem.maxGrepMatches` | Maximum matching lines or files returned by `grep`, depending on the mode |
| `git.defaultLogLimit` | Default number of commits shown by `git_log` (1–100) |
| `execution.timeoutMs` | Timeout for foreground shell and JavaScript execution, in milliseconds |
| `output.maxChars` | Maximum output returned/captured for a tool call |
| `startup.autoEnableQuietStartup` | Adds `quietStartup: true` only when the project's Pi setting is unset; false disables this automatic change |
| `systemPrompt.additional` | Extra project instructions, up to 8,000 characters; applied only when Pi trusts the project |
| `systemPrompt.pathRules` | Optional project instructions for the path explicitly selected with `/rules`; at most 16 rules and 8,000 characters total |
| `ui.startupMessage` | Session-start notification text outside the TUI |
| `ui.workingTips` | Enable TUI tips while waiting for a reply and set their delay (default: 20 seconds) |
| `ui.tagline`, `gettingStartedTitle`, `gettingStarted` | Welcome/header copy |
| `ui.commands`, `ui.keys`, `commandsTitle`, `keysTitle` | Header commands, key hints, and their headings |
| `systemPrompt.core` | Honeycomb's identity and workflow instructions (each array item is one prompt line) |

### Bundled subagents

Ask the main agent to use a subagent, then name any Markdown profile in `src/agents/` (for example `implementer`, `planner`, `reviewer`, `tester`, `summarizer`, `docs-writer`, `formatter`, `explorer`, `researcher`, `debugger`, `developer`, or `architect`). Profiles are discovered at runtime and each runs in an isolated Pi session with its own role prompt and tool allowlist. Pass independent work through `tasks`; up to four run concurrently (32 per call).

Profiles declare a provider-neutral model tier: `fast` for exploration and research, `balanced` for planning and review, and `strong` for implementation, debugging, and testing. On the first session start, Honeycomb creates the `honeycomb.subagentModels` block in Pi's user-level `~/.pi/agent/settings.json` and points every tier at Pi's active model, so the file is ready to edit without any setup. Existing mappings are never overwritten, and missing tiers are filled in with the active model.

Map those tiers to any models you have configured in Pi's user-level `~/.pi/agent/settings.json` (or a trusted project's `.pi/settings.json`):

```json
{
  "honeycomb": {
    "subagentModels": {
      "fast": "minimax/MiniMax-M3",
      "balanced": "anthropic/claude-sonnet-4-5",
      "strong": "anthropic/claude-opus-5-5"
    },
    "subagentModelOverrides": {
      "tester": "anthropic/claude-opus-5-5"
    }
  }
}
```

Model IDs use the exact `provider/model` form. Resolution prefers an agent-specific override, then the profile's tier, then the current session model. Missing tier mappings therefore work without configuration. If a configured model is invalid or its provider credentials are unavailable, Honeycomb reports a warning and falls back to the current session model. Run `/reload` after manually changing Pi settings.

Subagents run as plain Pi sessions without extensions and with only the profile's tool allowlist, so Honeycomb's permission rules do not apply inside them. The `subagent` tool call itself still needs approval in Manual mode.

On the first session start outside Plan mode, Honeycomb creates `.pi/config.json` with the current safe
package defaults if it does not exist. Existing files are never overwritten.
Projects may edit and commit this file; other `.pi` runtime data remains ignored:

```json
{
  "filesystem": { "defaultReadLimit": 500, "maxReadLineLength": 1500, "maxGrepMatches": 200 },
  "git": { "defaultLogLimit": 20 },
  "output": { "maxChars": 50000 },
  "startup": { "autoEnableQuietStartup": false },
  "systemPrompt": { "additional": "Follow this project's coding conventions and test commands." }
}
```

Package defaults are used for missing, invalid, or out-of-range values. Project
config is size-limited and allowlisted; tool preferences are reread on each call
(startup settings at session start). Project instructions add to—not replace—the
package core prompt, and are ignored until Pi trusts the project. Config cannot
change tool groups, command authorization, execution timeouts, or destructive-operation approvals.
Output is capped at 1,000,000 characters, grep at 10,000 matches, and Git history
at 100 commits even if a package default is changed.

`createToolSystem({ config })` also accepts a `BiConfig` override for callers
and tests. Timeout must be a positive integer. Tool implementations, argument
validation, command authorization, and destructive-operation approvals remain
in TypeScript. Use TypeScript to change how a tool works or add a new tool.

### How `/init` works

1. Checks `AGENTS.md` doesn't already exist (asks before overwriting)
2. Sends a user prompt to the agent instructing it to explore the project
   (docs, manifests, directory structure) and write a concise `AGENTS.md`
   with overview, build/test/lint commands, architecture notes, and code style
3. The agent runs with its normal tools (read, edit, write) to produce the file

## Permission modes

Press **Shift+Tab** in bi's prompt (or **Alt+M**) to cycle Manual → Edits → Plan → Auto → Manual. The mode appears below the prompt. With the default Pi keybinding, **Alt+T** cycles thinking in bi's editor instead. If another extension already supplies an editor, bi leaves it alone and only registers Alt+M. Modes follow the session branch and take effect for the next tool call. `/reload` preserves the selected mode but clears temporary approvals. Plan startup does not change bi's project config or quiet-startup setting.

Permission dialogs show what is being requested, including proposed file changes, the shell command, or what `grep` will search and return. TUI tool-call approval dialogs highlight one-time approval by default: **Enter approves the call once**. Use the numbered choices or arrow keys to select a different option; Esc cancels. Separate confirmations and Plan approval keep their own defaults. PageUp/PageDown scroll long previews. A saved plan is shown before implementation can start. `/permissions` shows effective Allow, Ask, and Deny rules with their sources, the number of session approvals, and recent mode-gate denials. It does not add or modify rules.

| Mode | Behavior |
| --- | --- |
| Manual (`default`) | Ordinary reads pass the mode gate; edits and uncertain calls require approval. |
| Edits (`acceptEdits`) | Also permits ordinary project edits after path checks. Sensitive operations still require approval when eligible. |
| Plan (`plan`) | Restricts the active tools to investigation and session bookkeeping. `plan_note` writes only `.pi/plans/<session-id>.md`; after a change, choose whether to start in Edits or Manual, keep planning, or discard the note. |
| Auto (`auto`) | Uses the Edits rules. With no configured reviewer it falls back to asking; the injectable reviewer receives only a safe summary and times out after 15 seconds. |
| No prompts (`dontAsk`) | Declines calls whenever either the mode gate or a Honeycomb tool requires confirmation. Launch only with `--permission-mode dontAsk`. |
| Bypass (`bypassPermissions`) | Skips routine mode prompts for eligible calls, after interactive confirmation at launch with `--permission-mode bypassPermissions`. |

The last two modes are not in the shortcut cycle. Bypass cannot be restored from a transcript without the launch flag and confirmation. An approval can be granted once or, for eligible file calls, for those exact arguments and resolved paths during the session. Honeycomb rejects hard policy blocks before its own approval dialog: workspace file tools cannot open paths outside the workspace, including through symlinks, and protected shell redirects (including `2>/dev/null`) stay blocked. An approval from Pi or another layer cannot override these restrictions. Eligible sensitive or outside-path calls still require fresh confirmation. Deny rules take precedence over Ask and Allow; none can override a hard boundary.

### Skip eligible local approvals

Run `bee --dangerously-skip-permissions` (or `pi -e ./ --dangerously-skip-permissions`
from this checkout) in a project Pi already trusts. Don't combine it with
`--permission-mode`. The flag itself is consent: there is no second launch
confirmation. It works in interactive and non-interactive sessions when Pi can
verify trust. It cannot be enabled from config, saved session entries, or the
mode shortcut. The footer, `/status`, and `/permissions` show
`Dangerous: skip approvals` while active.

Unlike Bypass, this also skips the tools' own confirmations for eligible local
calls: ordinary workspace edits and deletes, POSIX commands such as project test
scripts, and Git staging by explicit path and commits. Unlike No prompts, it
runs those calls instead of declining them. Explicit Ask and Deny rules,
protected paths, and recognized shell hard blocks still apply. Tools outside the
local allowlist (such as recursive `grep`, web and MCP calls, image attachments,
LSP, delegation, PowerShell, and terminal input) are declined rather than
prompting. This flag does not change task clarification, user-initiated slash
command dialogs, or Pi/OS authentication.

This is not a sandbox and does not grant additional OS privileges. Commands,
test scripts, and Git hooks can act with your user's full permissions. Use this
flag only with code you trust, preferably in an isolated environment.

Optional trusted user settings live in `~/.pi/agent/permission-modes.json`. For example:

```json
{ "defaultMode": "acceptEdits", "ask": ["write:docs/*"], "deny": ["read:.env*"] }
```

Rules use `tool:pattern`, where `*` and `?` are glob characters. User settings may also contain `allow`; project `.pi/permission-modes.json` can contain only `ask` and `deny`. Invalid configuration blocks tool calls until corrected. These files are separate from `.pi/config.json`.

Path-based allow rules match the resolved destination against the configured pattern. A rule such as `write:docs/*` stays scoped to `docs/` if that directory becomes a symlink. For calls without a path or shell input, rule patterns match the JSON-encoded arguments, so `git_diff:*` covers every diff call. Permission rules files are protected from tool writes and must be regular files with one link. The loader rejects symlinks in the path below the project root or home directory.

Read-only Git tools and the footer's Git status check disable optional index writes and repository-configured helpers such as filesystem monitoring and worktree filters. Worktree status and diff may therefore differ from a normal Git invocation, including for submodules. In-place file writes refuse hard-linked files.

The mode gate is a tool-call filter, not an operating-system sandbox. It blocks protected paths and recognized critical operations, but cannot inspect all effects of an approved command, script, external tool, or a process already running. bi's own command and destructive-operation confirmations still apply after the mode gate, including in Bypass. Auto ships without a network reviewer and asks when its static policy cannot decide.

## System prompt

Honeycomb uses its own system prompt — pi's default system instruction is fully
replaced via a `before_agent_start` handler that returns the complete prompt
for every run.

- Edit `systemPrompt.core` in `src/config/bi.config.json` to change bi's identity and workflow rules
- The builder in `src/extension/system-instruction.ts` re-embeds what pi's default prompt would have provided: tool
  guidance (`toolSnippets`/`toolGuidelines`), context files (`AGENTS.md`
  content), skills, custom sections, and `--append-system-prompt`
- User-supplied `--system-prompt` / `SYSTEM.md` prefixes are kept in front

## Development

Use Node.js 24 for local checks and install [ripgrep](https://github.com/BurntSushi/ripgrep)
on your `PATH` for the full test suite.

```bash
npm ci
npm run typecheck
npm test
node --experimental-transform-types --test tests/ui/footer-render.test.ts
```

See [AGENTS.md](AGENTS.md) for the source layout and project conventions.

Host-provided packages (`@earendil-works/pi-coding-agent`, `typebox`, etc.)
are declared as optional `peerDependencies` — pi supplies them at runtime.
