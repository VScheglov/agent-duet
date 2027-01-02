<p align="center"><img src="assets/banner.svg" alt="DiffTwice. Claude says it's fixed. Codex checks." width="830"></p>

<h3 align="center">Claude marked 286 fixes as done. Codex sent 93 back.</h3>

<p align="center">
DiffTwice is a Claude Code plugin. Codex, or agy (Google's Antigravity CLI), reviews your changes.
Claude fixes each finding or argues back, and the reviewer checks every fix.
If they can't agree, you decide.
</p>

<p align="center">
  <a href="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml/badge.svg?branch=main" alt="tests"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fdifftwice%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS, Linux">
</p>

<p align="center"><b>English</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><a href="#try-it"><b>Try the demo</b></a> · No second account or tokens needed</p>

<p align="center"><img src="assets/review.svg" alt="Codex runs the test and sends Claude's fix back. The next one passes. You settle a dispute." width="760"></p>

**The numbers** come from [the author's 22 reviews](docs/guide.md#where-286-and-93-come-from). Three returned fixes were rerun, and [all three really were broken](docs/guide.md#were-the-returned-fixes-really-broken).

## Try it

Install it in Claude Code 2.1.326 or newer. Answer `y` if you trust the marketplace. For one project, install it there and choose **Install for you, in this repo only**.

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

**Install for you** covers every project, **Install for all collaborators** changes shared settings. Scopes don't limit permissions. [The Claude app](docs/configuration.md#installing) installs it differently. Command missing? Run `/reload-plugins`.

The demo calls no models.

```
/difftwice demo
```

<p align="center"><img src="assets/decision-card.svg" alt="The demo asks which phone number to keep." width="560"></p>

Press `1` or `2`, then `3`: a failed test passes after the fix. `/difftwice` leaves the demo.

**A real review** needs macOS or Linux, Git, Node.js 22+ and a signed-in Codex CLI ([eligible ChatGPT plan or API key](https://developers.openai.com/codex/pricing/)) or agy ([Google's free plan](https://antigravity.google/docs/plans/), weekly limit). Check your setup.

```
/difftwice doctor
```

**Claude can edit your files.** The reviewer sends code and prompts to its provider and may edit files too, if permissions allow. New files are included unless Git ignores them. Both agents use quota. Start with changes you may share or [a practice project](docs/guide.md#a-small-project-for-your-first-review).

Review uncommitted changes with Codex.

```
/difftwice:run code
```

Or with agy.

```
/difftwice:run code --engine agy
```

`/difftwice` shows progress, `/difftwice stop` ends a round. Before committing, compare what you staged with what was approved.

```
/difftwice verify
```

During a code review, up to 12 hours after its last update, Claude can't commit, push or stash there. You can. [Scripts and aliases can slip through](docs/pane.md#git-write-guard).

## Three ways to use it

| Mode | What happens |
|---|---|
| [Review](docs/guide.md#usage) | Check changes (`code`), a plan (`plan`) or files (`file`) issue by issue. Medium and Low findings can stay open after approval. |
| [Build](docs/guide.md#build-mode-the-delegate-writes-claude-reviews) | The delegate implements the spec in its own worktree. Claude reviews. |
| [Audit](docs/guide.md#audit-mode) | A one-off report with evidence. |

**One pass enough?** [OpenAI's Codex plugin](https://github.com/openai/codex-plugin-cc) is simpler. Here every finding keeps its number, and the same Codex conversation checks each fix.

## Why you can trust the result

- **Claims are checked.** A script compares test results with the command log and quotes with the files.
- **Your request travels verbatim.** Any narrowing is your decision.
- **[Limits](docs/security.md) are explicit.** agy has no enforced read-only mode. The commit guard is not a sandbox.
- **No telemetry.** The plugin makes no network calls. Code and prompts go to your provider through its own CLI. The reviewer can use your MCP servers and web search.
- **Tested.** Over 2,000 tests on Linux and macOS before every release.

## Learn more

[Guide](docs/guide.md), [Pane](docs/pane.md), [Verification](docs/verification.md), [Engines](docs/engines.md), [Configuration](docs/configuration.md), [Security](docs/security.md), [Troubleshooting](docs/troubleshooting.md), [Development](docs/development.md), [CHANGELOG.md](CHANGELOG.md), [SECURITY.md](SECURITY.md)

**Credits.** The review prompt and reply schema borrow from [OpenAI's Codex plugin](https://github.com/openai/codex-plugin-cc) (Apache-2.0). [Details](docs/development.md#acknowledgements). Formerly agent-duet: [upgrading](docs/configuration.md#upgrading-from-agent-duet).
