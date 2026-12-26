[← README](../README.md)

[Guide](guide.md) · [Pane](pane.md) · [Verification](verification.md) · [Engines](engines.md) · [Security](security.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

## Installation details

In Claude Code:

```
/plugin install agent-duet --marketplace VScheglov/agent-duet
```

Or from a shell:

```bash
claude plugin install agent-duet --marketplace VScheglov/agent-duet
```

### Requirements

- Claude Code 2.1.300 or newer.
- An installed, signed-in engine: [Codex CLI](https://github.com/openai/codex) with `codex` on your `PATH`, or agy (Antigravity CLI, tested with 1.5.10) with `agy` on your `PATH`. To use another binary, set `AGENT_DUET_CODEX_BIN` or `AGENT_DUET_AGY_BIN`.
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

`/plugin install` asks `Add marketplace?`: answer `y` and choose a scope. User scope makes the plugin available in every project.

In the Claude app, where `/plugin` is not available: click **+** next to the input, then **Plugins**, **Add marketplace** with `VScheglov/agent-duet`, and **Add plugin**.

If `/agent-duet` and `/duet` do not appear after installation, open a new session or run `/reload-plugins`. The skill's full command name is `/agent-duet:agent-duet`; the short `/agent-duet` works as long as no other command has taken that name.

### Unattended sessions

In Manual mode, `claude -p` needs the [runner permission rule](security.md#what-runs-in-your-sessions) in your settings or through `--allowedTools`. Without it, Claude Code denies the reply and the loop stops after the first round.

In the terminal, the desktop app and VS Code, Claude Code sets no time limit on background commands. In unattended sessions (`claude -p`, the Agent SDK, CI and cloud runs), it stops them after at most two hours. To allow up to 12 hours there, add this to `~/.claude/settings.json` and start a new session.

```json
{ "env": { "BASH_MAX_TIMEOUT_MS": "43200000" } }
```

## Environment variables

Use the `AGENT_DUET_*` names below. The old `CODEX_DUET_*` names still work; when both are set, the new one wins, even if it is empty. Codex's own `CODEX_HOME` and `~/.codex` are unchanged.

| Variable | Purpose |
|---|---|
| `AGENT_DUET_ENGINE` | Default engine at start: `codex` or `agy` (default `codex`) |
| `AGENT_DUET_LANGUAGE` | Delegate language for new sessions (`en`, `ru` or `zh`). An empty or whitespace-only value falls back to the pane language. `start --language` takes precedence |
| `AGENT_DUET_MODEL`, `AGENT_DUET_EFFORT` | Model and effort for the default engine. The other engine uses its own settings. See [Choosing a model](engines.md#choosing-a-model) |
| `AGENT_DUET_TIMEOUT_MIN` | Limit per delegate turn in minutes (default 0, unlimited) |
| `AGENT_DUET_TIMEOUT_MS` | Overrides the per-turn limit in milliseconds (mainly for tests) |
| `AGENT_DUET_KILL_GRACE_MS` | Grace between SIGTERM and SIGKILL, or between exit and pipe closure (default 5000 ms) |
| `AGENT_DUET_MAX_PARALLEL` | Concurrent delegate turns on the machine (default 10); the rest wait in the queue |
| `AGENT_DUET_QUEUE_POLL_MS` | Queue polling interval (default 3000 ms) |
| `AGENT_DUET_SANDBOX` | Default sandbox (`inherit`) |
| `AGENT_DUET_HOME` | Session storage, used as given; default `$XDG_STATE_HOME/agent-duet` or `~/.local/state/agent-duet` |
| `AGENT_DUET_POLICY` | Alternate policy file (used by tests) |
| `AGENT_DUET_CODEX_BIN` | Codex binary (default `codex`) |
| `AGENT_DUET_AGY_BIN` | agy binary (default `agy`) |
| `AGENT_DUET_AGY_HOME` | Where the plugin reads agy's settings and logs (default `~/.gemini/antigravity-cli`); does not redirect the CLI or change `HOME` |

If Git can see `AGENT_DUET_HOME` in the project’s worktree (the source repository for a build), the runner refuses to start or continue the session because prompts, logs and reports would enter the reviewed content. Add the directory to `.gitignore` or `.git/info/exclude`, or point `AGENT_DUET_HOME` outside the repository. A directory inside Git’s own metadata, such as `.git/agent-duet`, needs no ignore rule. For `--untrusted`, set `AGENT_DUET_HOME` outside any Git repository, including its `.git` directory.

## Upgrading from codex-duet

The plugin was called codex-duet up to 0.12.0. Everything carries over without manual steps:

- **Sessions.** On the first runner call, the old default state directory (`…/codex-duet`, usually `~/.local/state/codex-duet`) moves to the new default (`…/agent-duet`), and a symlink at the old path keeps old absolute paths working, such as those of running processes and of old builds' worktrees. If both directories exist, only the new one is used. A home set explicitly with `AGENT_DUET_HOME` or `CODEX_DUET_HOME` is never moved. The module stores its interface language (`pane-language` and `.pane-languages/`) and debug trace (`.ui-trace.json`) alongside the sessions. The next invocation repairs a missing compatibility link after an interrupted move.
- **Environment variables.** The `CODEX_DUET_*` names still work; see [Environment variables](#environment-variables).
- **Branches.** Build branches named `codex-duet/<id>` are still recognized; new ones are named `agent-duet/<id>`.
- **Pane state.** Claude Code keeps the module's state across hot reloads. Your preferences, the selected task, decisions picked on the pane and expanded issues are imported from codex-duet once; agent-duet's own preferences take precedence.
- **Language.** The language saved for codex-duet is used until you configure agent-duet, including setting an explicit `auto`.

## Disable or uninstall

```bash
claude plugin disable agent-duet@agent-duet
claude plugin uninstall agent-duet@agent-duet
```

A clone in `~/.claude/skills` is disabled the same way with `agent-duet@skills-dir`; delete its directory to uninstall it.
