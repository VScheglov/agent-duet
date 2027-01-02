[← README](../README.md)

[Guide](guide.md) · [Pane](pane.md) · [Verification](verification.md) · [Engines](engines.md) · [Configuration](configuration.md) · [Security](security.md) · [Troubleshooting](troubleshooting.md)

## File layout

| Path | Purpose |
|---|---|
| `.claude-plugin/` | `plugin.json`: plugin manifest; `marketplace.json`: the single-plugin marketplace used for installation |
| `skills/run/SKILL.md`, `references/protocol.md`, `references/build.md` | Instructions for Claude |
| `README.md`, `README.ru.md`, `README.zh-CN.md`, `docs/` | Documentation in English, Russian and Simplified Chinese |
| `scripts/difftwice.mjs` | Runner: engine calls, issue ledger, snapshots, output |
| `scripts/answers.mjs` | Reads Claude's replies and reviews as text or JSON and prints text templates |
| `scripts/codex.mjs`, `scripts/changes.mjs`, `scripts/ignored.mjs`, `scripts/secrets.mjs` | Codex setup, edits during review, ignored output and checks for secrets |
| `scripts/count.mjs` | Counts fixes and returns in your finished reviews |
| `scripts/duet.mjs` | Forwards commands printed before 0.25.0 to `difftwice.mjs` |
| `scripts/policy.mjs` | **Your** `decideNextStep` stop policy |
| `prompts/`, `schemas/` | Delegate prompts and response JSON schemas |
| `hooks/register.tsx`, `types/index.d.ts` | Module: pane, band, footer, notifications, sound, loop reminder, commit guard, context summary |
| `hooks/locales/en.ts`, `hooks/locales/ru.ts`, `hooks/locales/zh.ts` | Interface and session-message translations; English defines the set of keys |
| `sounds/` | Fallback sounds for when the Claude app is unavailable; `node sounds/make.mjs` synthesizes them again |
| `assets/` | README images; `assets/capture/review.mjs` redraws the README animation and `assets/capture/pane.mjs` the pane images, both from a scripted demo review. `assets/capture/fixes.mjs` draws the chart in the guide |
| `examples/shipping/` | The practice project from the [guide](guide.md#a-small-project-for-your-first-review). Its bug is deliberate. `tests/example.mjs` goes through the guide's steps on a copy |
| `tests/` | `run.mjs`: runner and policy; `mod.mjs`: the module on a stand-in for Claude Code's plugin runtime; `pane.test.tsx`: the pane rendered through Claude Code's own plugin test kit |
| `~/.local/state/difftwice/<id>/` | Sessions: `state.json`, prompts and replies for each round, `report.md`, `ignored/` with ignored files kept by `finish`, optional `claude-usage.json` with Claude's counters by round |
| `refs/difftwice/<id>/` | Git refs in the reviewed repository keep code and build snapshot trees reachable for recorded rounds and pending attempts |

New session folders are private (mode `0700`). When loading an older folder, the runner tries to remove any group and other permissions and preserves stricter owner permissions. Finishing a build or discarding a session removes its snapshot refs. On `start` in the repository, the runner prunes refs belonging to the current session storage directory when a session folder is gone or its idle state has not changed for 30 days. Other storage directories manage their own refs. If Git has already collected a needed tree, use `reply` to review the current content again, or `review` in a build. If an interrupted code review has lost its pending snapshot, use `retry --fresh` to submit the current files.

To reopen the delegate's conversation, use `codex resume <thread id>` for Codex or `agy --conversation <conversation id>` for agy; the report contains the ID. Each round's normalized events are in `round-N.events.jsonl` (used for verification and the pane), and agy's raw output is in `round-N.agy.jsonl`. Parsed replies from both engines keep the compatibility name `round-N.codex.json`. New state fields are optional for older sessions. Review patches are saved as `round-N.changes.patch`, with separate files for additional attempts.

## Development

Claude Code loads a clone in `~/.claude/skills/difftwice` by itself, without installation. Claude Code names plugins `<name>@<source>`: this one is `difftwice@difftwice` when installed from this repository's marketplace, and `difftwice@skills-dir` as a clone in `~/.claude/skills`. Changes apply to new sessions. Do not also install the plugin from the marketplace: an installed plugin takes precedence over a skills-dir plugin of the same name, and the clone then shows as “Not loaded”.

The pane images in the [pane guide](pane.md) are generated, not screenshots: `ESBUILD="$(npm root -g)/esbuild" node assets/capture/pane.mjs` runs a scripted demo review through the real runner and redraws `assets/pane*.svg` with the real pane code. `assets/capture/review.mjs` draws the README animation the same way. Both agents follow a script, but the code, the tests and Git are real. It stops if the plugin’s answers no longer fit the captions.

## Tests

```bash
node tests/run.mjs
node tests/mod.mjs
claude plugin test .
claude plugin validate . --strict
claude plugin validate .claude-plugin/marketplace.json --strict
```

Run these from the plugin directory. All five also run in GitHub Actions (`.github/workflows/tests.yml`) on Linux. The author runs them on macOS before every release.

`run.mjs` tests the runner with a fake Codex (`tests/fake-codex.mjs`): the ledger, disputes, escalation, `retry`, read-only on `resume`, diffs between rounds and the policy's English reasons. It also runs the verification and compatibility suites and the agy suite on a fake agy (`tests/agy.mjs`); the agy suite also runs on its own with `node tests/agy.mjs` and needs neither a real agy nor the network.

Run `node tests/safeguards.mjs` for just the Codex setup, review changes, ignored files and secrets tests.

`mod.mjs` transpiles the real `hooks/register.tsx` and its local static imports, then runs its hooks against a stand-in for Claude Code's plugin runtime (`tests/mod-engine.mjs`). `difftwice.mjs` creates the sessions with the same fake Codex. The tests cover the pane, band, footer, notifications, sound, loop reminder, commit guard and context summary, including English by default, explicit Russian and Chinese, locale priority in `auto`, the macOS preferred-language fallback and English on lookup failure, translated session messages and decisions, and matching keys across the three locale tables. Transpiling needs esbuild (the copy bundled with a global `tsx` works) or `typescript`; set its path through `ESBUILD` or `TYPESCRIPT`. The stand-in catches logic errors but not misunderstandings of the plugin API: check new API calls against `claude-code.d.ts` and `claude plugin validate`. The idea comes from plan-progress ([zycck/claude-mods](https://github.com/zycck/claude-mods)).

`tests/pane.test.tsx` renders the pane through Claude Code's own plugin test kit (`claude plugin test`) on the terminal, desktop and mobile surfaces in English, Russian and Chinese. Each surface's component registry validates the tree, which the stand-in cannot do. The review session lives in test memory. The tests check that long titles and the label for another session's review are fully visible, that issues expand, and that the delegate's words render as Markdown; the narrow 44-column layout also checks wrapping with double-width Chinese characters.

## Acknowledgements

The review prompt and the reply schema borrow from the adversarial review in [openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc): the bar for a finding, the ship or no-ship summary, and the severity, title, body, recommendation and confidence fields. Both were rewritten for reviews with several rounds. Copyright 2026 OpenAI, [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).

## License

MIT; see [LICENSE](../LICENSE).
