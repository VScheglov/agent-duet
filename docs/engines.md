[← README](../README.md)

[Guide](guide.md) · [Pane](pane.md) · [Verification](verification.md) · [Configuration](configuration.md) · [Security](security.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

## Engine differences

One signed-in engine is enough. Use [Codex CLI](https://github.com/openai/codex) with [an eligible ChatGPT plan or an API key](https://developers.openai.com/codex/pricing/), or [agy](https://antigravity.google/docs/getting-started/) with [Google's free personal plan](https://antigravity.google/docs/plans/). The free plan has a weekly limit.

On a small example, Gemini Helium completed a full review in four rounds in under two minutes. We did not try signing up with a new free account or measure how long its weekly allowance lasts.

To use agy by default, add this setting to `~/.claude/settings.json`.

```json
{ "env": { "DIFFTWICE_ENGINE": "agy" } }
```

Start a new Claude Code session.

| Capability | Codex | agy |
|---|---|---|
| Models and effort | Default from your Codex settings; checked against `~/.codex/models_cache.json` | Families and levels from `agy models`, usually `--model gemini-4-carbon --effort high`; level names `low`, `medium`, `high`, `xhigh`, `max`; default in agy's `settings.json` |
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

### Choosing a model

By default each engine uses the model and effort from its own settings. To change them:

| For | Do this |
|---|---|
| One review, build or audit | Tell Claude, for example “have Codex review this with GPT-6.1-Sol at high effort”. You can switch between rounds |
| Every session | Set `DIFFTWICE_MODEL` and `DIFFTWICE_EFFORT`. They apply to the default engine: `DIFFTWICE_ENGINE`, or Codex if it is not set. The other engine keeps its own settings |
| One project | Set `model` and `model_reasoning_effort` in the project's `.codex/config.toml`. Codex reads this file only in projects you trust |
| Different models for reviews and builds | There is no separate setting. Tell Claude each time or keep the rule in your `CLAUDE.md`, for example “difftwice: build with GPT-6.1-Sol, review with GPT-6.3-Astra” |

If you name only a Codex model, the effort still comes from your settings. When that is `max`, the round runs at `max`. Name a lower effort for a shorter round.

A Codex review or build in progress keeps its model and effort even if you edit `config.toml`. Ask Claude to switch it.

A local model or another provider works if Codex itself is set up for it (`model_provider` in `config.toml`). The plugin was tested this way only with a stand-in server.

Claude keeps the model selected in your Claude Code window.

### Choosing an agy model

Usually pass a family and a level: `--model gemini-4-carbon --effort high`. agy names each model-and-level pair with a *slug*, such as `gemini-3.8-flash-low`; `agy models` lists them. Slugs, display names and family names are accepted in any letter case.

- **A family** (`gemini-4-carbon`) accepts only the levels `agy models` lists for it. A family without `--effort` lets agy choose the level.
- **A slug** (`gemini-3.8-flash-low`) fixes the level. The same `--effort low` is allowed; a different level is refused with advice to pass the family instead. Changing only `--effort` on `reply`, `review` or `retry` replaces the level of a stored slug.
- **`--effort` alone** applies to the family of the model in agy's `settings.json`.
- **A model without levels** gets `--effort` passed through as is, with a note: how agy treats it has not been tested.

The runner fetches `agy models` at start and on an explicit model or effort change, with a 15-second timeout. Changing only `--model` clears the previous effort. Later turns, approvals and display commands reuse the session's saved model information. For a family without an effort, the planner's conversation transcript records the slug agy actually used. If the transcript is unavailable, the display keeps the family. The summary, round record and pane distinguish a configured family from a level you selected.

A network failure skips catalog validation with a note. For an effort-only choice the runner reads `settings.json`, including files with a UTF-8 BOM. The note identifies a missing model, an unknown model or unreadable settings. The five effort names are still checked.

`DIFFTWICE_AGY_HOME` tells the plugin where to read agy's settings and conversation logs (default `~/.gemini/antigravity-cli`). It does not redirect agy itself: set it to the directory agy actually uses. Sign-in keeps your real `HOME`.

### Choosing a Codex model

The runner checks the choice against your model cache (`~/.codex/models_cache.json`) and refuses to start, listing the available choices, if:

- the model does not exist (use an ID such as `gpt-6-astra` or a name such as `GPT-6-Astra`);
- the effort level does not exist;
- the model does not support that level, including the default from your settings.

Without a cache, the check is skipped. The `Model:` line in the round summary and the pane show the model and effort that Codex recorded for the turn. “(config)” in the summary and “(from config)” in the pane mean the value is the default in `~/.codex/config.toml`. A value without that mark was chosen for the session, or Codex took it from elsewhere, such as the project's file. `doctor` names the file.

### Fast (Codex only)

There is no separate flag: Codex takes its speed mode from `config.toml` (`service_tier = "priority"`, which the model catalog calls Fast). The ⚡ icon in the status band, the task list and the pane (“Model: … · ⚡ Fast”) appears only when the turn is known to use Fast. “(from config)” means Fast is enabled in the configuration and the catalog offers it for that model; the qualifier disappears once Codex records the turn's mode in its thread log (a `thread_settings_applied` entry in `~/.codex/sessions/…/rollout-…-<thread>.jsonl`). If the log reports the standard mode, the icon disappears. Codex 0.160 writes this entry at the start of every resumed turn, but the first turn of a new thread may lack it. agy has no Fast mode.
