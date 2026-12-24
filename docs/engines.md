[← README](../README.md)

[Guide](guide.md) · [Pane](pane.md) · [Verification](verification.md) · [Configuration](configuration.md) · [Security](security.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

## Engine differences

| Capability | Codex | agy |
|---|---|---|
| Models and effort | Default in `~/.codex/config.toml`; checked against `~/.codex/models_cache.json` | Families and levels from `agy models`, usually `--model gemini-4-carbon --effort high`; level names `low`, `medium`, `high`, `xhigh`, `max`; default in agy's `settings.json` |
| `inherit` | Your Codex permissions for reviews. Builds request writes unless a mode or profile decides | Adds no permission flags; uses your agy permissions |
| `workspace-write` | Codex workspace sandbox | `--sandbox` with proceed-in-sandbox settings |
| `danger-full-access` | Codex full access | `--dangerously-skip-permissions` |
| `read-only`, including every audit | Codex read-only shell sandbox | A promise plus a file check after the turn; shell writes are still possible |
| Resume | Existing thread log under `~/.codex/sessions` | `--conversation <id>` while the conversation `.db` exists in agy's home |
| Logs | `round-N.events.jsonl` | Raw `round-N.agy.jsonl`, normalized `round-N.events.jsonl` |
| Fast | See [Fast (Codex only)](#fast-codex-only) | None |

Codex accepts catalog display names such as `--model "GPT-6.1 Terra"`. With top-level `default_permissions` or `permission_profile` in `config.toml`, use `--sandbox inherit` or remove that key before choosing an explicit mode. `doctor` names the key. Codex audits always require read-only mode.

Before a new conversation, the runner asks Codex about this folder and sign-in without calling a model. If the check is unavailable, Codex decides as usual. A build uses `workspace-write` on start and resume when no mode or profile is set. An explicit read-only choice stops a build. A review uses your Codex settings. If they set no mode and you have never told Codex whether you trust this project, the reviewer can only read files. Trust lets Codex run MCP commands and read `AGENTS.md` from every branch checked out there. Check `doctor` for the expected mode and `status`, the summary or the report for the mode recorded in the thread log.

For external code, use `--untrusted` with Codex. It selects a read-only shell and starts outside the project. It cannot be combined with a build or agy. See [Security](security.md).

### Choosing an agy model

Usually pass a family and a level: `--model gemini-4-carbon --effort high`. agy names each model-and-level pair with a *slug*, such as `gemini-3.8-flash-low`; `agy models` lists them. Slugs, display names and family names are accepted in any letter case.

- **A family** (`gemini-4-carbon`) accepts only the levels `agy models` lists for it. A family without `--effort` lets agy choose the level.
- **A slug** (`gemini-3.8-flash-low`) fixes the level. The same `--effort low` is allowed; a different level is refused with advice to pass the family instead. Changing only `--effort` on `reply`, `review` or `retry` replaces the level of a stored slug.
- **`--effort` alone** applies to the family of the model in agy's `settings.json`.
- **A model without levels** gets `--effort` passed through as is, with a note: how agy treats it has not been tested.

The runner fetches `agy models` at start and on an explicit model or effort change, with a 15-second timeout. Changing only `--model` clears the previous effort. Later turns, approvals and display commands reuse the session's saved model information. For a family without an effort, the planner's conversation transcript records the slug agy actually used. If the transcript is unavailable, the display keeps the family. The summary, round record and pane distinguish a configured family from a level you selected.

A network failure skips catalog validation with a note. For an effort-only choice the runner reads `settings.json`, including files with a UTF-8 BOM. The note identifies a missing model, an unknown model or unreadable settings. The five effort names are still checked.

`AGENT_DUET_AGY_HOME` tells the plugin where to read agy's settings and conversation logs (default `~/.gemini/antigravity-cli`). It does not redirect agy itself: set it to the directory agy actually uses. Sign-in keeps your real `HOME`.

### Choosing a Codex model

`--model` and `--effort` default to `~/.codex/config.toml`; plain language works too, such as “delegate to Codex, Astra model, max effort”. The runner checks the choice against your model cache (`~/.codex/models_cache.json`) and refuses to start, listing the available choices, if:

- the model does not exist (use an ID such as `gpt-6-astra` or a name such as `GPT-6-Astra`);
- the effort level does not exist;
- the model does not support that level, including the default from `config.toml`.

Without a cache, the check is skipped. The `Model:` line in the round summary shows what the session uses.

### Fast (Codex only)

There is no separate flag: Codex takes its speed mode from `config.toml` (`service_tier = "priority"`, which the model catalog calls Fast). The ⚡ icon in the status band, the task list and the pane (“Model: … · ⚡ Fast”) appears only when the turn is known to use Fast. “(from config)” means Fast is enabled in the configuration and the catalog offers it for that model; the qualifier disappears once Codex records the turn's mode in its thread log (a `thread_settings_applied` entry in `~/.codex/sessions/…/rollout-…-<thread>.jsonl`). If the log reports the standard mode, the icon disappears. Codex 0.160 writes this entry at the start of every resumed turn, but the first turn of a new thread may lack it. agy has no Fast mode.
