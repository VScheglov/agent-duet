[← README](../README.md)

[Guide](guide.md) · [Pane](pane.md) · [Verification](verification.md) · [Engines](engines.md) · [Security](security.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

## Installation details

In Claude Code:

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

Or from a shell:

```bash
claude plugin install difftwice --marketplace VScheglov/difftwice
```

### Requirements

- Claude Code 2.1.326 or newer. Older versions draw the pane plainly or leave it empty.
- One installed, signed-in engine is enough. Use [Codex CLI](https://github.com/openai/codex) with `codex` on your `PATH`, or [agy](https://antigravity.google/docs/getting-started/) (Antigravity CLI, tested with 1.5.10) with `agy` on your `PATH`. To use another binary, set `DIFFTWICE_CODEX_BIN` or `DIFFTWICE_AGY_BIN`.
- To build in a project Codex does not know yet, use Codex CLI 0.169 or newer.
- Node.js 22 or newer: the runner is a Node script.
- git, for the code and build modes.

### Supported platforms

| Platform | Support |
|---|---|
| macOS | Everything |
| Linux | Everything except sound. Notifications and the status band work. The runner automatically reclaims locks left by dead processes. |
| Windows | Not supported: the runner and the module call `kill`, `tail`, `head`, `grep` and `diff`. WSL should behave like Linux but has not been tested |

If your organization manages Claude Code through managed settings, the `Stop` hook does not run for plugins you installed yourself, so the module cannot bring Claude back to the loop after its turn ends (see [Keeping the loop going](pane.md#keeping-the-loop-going)). Everything else works.

### Installing

`/plugin install` asks `Add marketplace?`. Plugins from a marketplace can run code on your computer, so answer `y` only if you trust it. Then choose a scope:

- **Install for you**: every project of yours.
- **Install for you, in this repo only**: this project, enough for a trial. To use it in another folder, install it there too.
- **Install for all collaborators**: the project's shared settings, so everyone who works in it.

The scope decides where the plugin loads. It does not limit what the plugin, Claude or the reviewer can read or change.

In the Claude app, where `/plugin` is not available: click **+** next to the input, then **Plugins**, **Add marketplace** with `VScheglov/difftwice`, and **Add plugin**.

If `/difftwice:run` and `/difftwice` do not appear after installation, open a new session or run `/reload-plugins`. `/difftwice:run` starts the work and `/difftwice` opens the pane. If another skill or plugin already has a `/difftwice` command, the pane answers to `/difftwice-pane`.

### Unattended sessions

In Manual mode, `claude -p` needs the [runner permission rule](security.md#what-runs-in-your-sessions) in your settings or through `--allowedTools`. Without it, Claude Code denies the reply and the loop stops after the first round.

In the terminal, the desktop app and VS Code, Claude Code sets no time limit on background commands. In unattended sessions (`claude -p`, the Agent SDK, CI and cloud runs), it stops them after at most two hours. To allow up to 12 hours there, add this to `~/.claude/settings.json` and start a new session.

```json
{ "env": { "BASH_MAX_TIMEOUT_MS": "43200000" } }
```

## Environment variables

Use the `DIFFTWICE_*` names below. The older `AGENT_DUET_*` and `CODEX_DUET_*` names still work; the newest name that is set wins, even if it is empty. Codex's own `CODEX_HOME` and `~/.codex` are unchanged.

| Variable | Purpose |
|---|---|
| `DIFFTWICE_ENGINE` | Default engine at start: `codex` or `agy` (default `codex`) |
| `DIFFTWICE_LANGUAGE` | Delegate language for new sessions (`en`, `ru` or `zh`). An empty or whitespace-only value falls back to the pane language. `start --language` takes precedence |
| `DIFFTWICE_MODEL`, `DIFFTWICE_EFFORT` | Model and effort for the default engine. The other engine uses its own settings. See [Choosing a model](engines.md#choosing-a-model) |
| `DIFFTWICE_TIMEOUT_MIN` | Limit per delegate turn in minutes (default 0, unlimited) |
| `DIFFTWICE_TIMEOUT_MS` | Overrides the per-turn limit in milliseconds (mainly for tests) |
| `DIFFTWICE_KILL_GRACE_MS` | Grace between SIGTERM and SIGKILL, or between exit and pipe closure (default 5000 ms) |
| `DIFFTWICE_MAX_PARALLEL` | Concurrent delegate turns on the machine (default 10); the rest wait in the queue |
| `DIFFTWICE_QUEUE_POLL_MS` | Queue polling interval (default 3000 ms) |
| `DIFFTWICE_SANDBOX` | Default sandbox (`inherit`) |
| `DIFFTWICE_HOME` | Session storage, used as given; default `$XDG_STATE_HOME/difftwice` or `~/.local/state/difftwice` |
| `DIFFTWICE_POLICY` | Alternate policy file (used by tests) |
| `DIFFTWICE_CODEX_BIN` | Codex binary (default `codex`) |
| `DIFFTWICE_AGY_BIN` | agy binary (default `agy`) |
| `DIFFTWICE_AGY_HOME` | Where the plugin reads agy's settings and logs (default `~/.gemini/antigravity-cli`); does not redirect the CLI or change `HOME` |

If Git can see `DIFFTWICE_HOME` in the project’s worktree (the source repository for a build), the runner refuses to start or continue the session because prompts, logs and reports would enter the reviewed content. Add the directory to `.gitignore` or `.git/info/exclude`, or point `DIFFTWICE_HOME` outside the repository. A directory inside Git’s own metadata, such as `.git/difftwice`, needs no ignore rule. For `--untrusted`, set `DIFFTWICE_HOME` outside any Git repository, including its `.git` directory.

## Upgrading from agent-duet

The plugin was called codex-duet until 0.13.0 and agent-duet until 0.25.0. DiffTwice needs Claude Code 2.1.326 or newer, so run `claude update` first if yours is older. Then two commands move an installed plugin to the new name and keep its settings:

```bash
claude plugin marketplace update agent-duet
claude plugin install difftwice@agent-duet
```

If you still have codex-duet, use that name instead of `agent-duet` in both. Then start a new session, and run `/reload-plugins` in the ones that stay open. The marketplace keeps its old name, so the plugin is listed as `difftwice@agent-duet`.

For a clone in `~/.claude/skills`, run `git pull`, then `/reload-plugins` in open sessions. Its folder can keep the old name. If you had disabled the clone, disable it again as `difftwice@skills-dir`.

If you have already installed DiffTwice from the new address, remove the old plugin instead: `claude plugin uninstall agent-duet@agent-duet`. If `claude plugin list` shows it as `difftwice@agent-duet`, use that name. With both on, two panes and two commit guards run side by side. The old plugin's language setting goes with it, so choose the language again.

Everything else carries over:

- **Commands.** `/agent-duet code` is now `/difftwice:run code`, and `/duet` is `/difftwice`.
- **Sessions.** They stay where they are, usually in `~/.local/state/agent-duet`, and new ones are saved next to them. Only a new installation uses `~/.local/state/difftwice`. If both folders exist, DiffTwice reads its own. The module stores its interface language (`pane-language` and `.pane-languages/`) and debug trace (`.ui-trace.json`) alongside the sessions.
- **Running rounds.** They go on during the upgrade. The pane still shows and stops them, and the commands they print still work. On Linux, reload every open window, and don't use the old commands once the new version has started a round: the old version can take that round for a dead one.
- **Builds.** A build started earlier keeps its `agent-duet/<id>` or `codex-duet/<id>` branch and can be reviewed, finished or discarded as before. New branches are named `difftwice/<id>`.
- **Environment variables.** The `AGENT_DUET_*` and `CODEX_DUET_*` names still work; see [Environment variables](#environment-variables).
- **Pane settings and language.** Your preferences and the language you chose for the old plugin apply until you change them in DiffTwice, including setting an explicit `auto`.
- **Permission rules.** A saved rule for the runner names the old path. Allow the new one when asked, or [add it yourself](security.md#what-runs-in-your-sessions). An upgraded plugin is in `cache/agent-duet/difftwice` instead of `cache/difftwice/difftwice`.

## Disable or uninstall

```bash
claude plugin disable difftwice@difftwice
claude plugin uninstall difftwice@difftwice
```

A plugin upgraded from agent-duet is `difftwice@agent-duet`. A clone in `~/.claude/skills` is disabled the same way with `difftwice@skills-dir`; delete its directory to uninstall it.
