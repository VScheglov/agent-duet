<p align="center"><img src="assets/banner.svg" alt="DiffTwice. Claude says it's fixed. Codex checks." width="830"></p>

<h3 align="center">Claude marked 286 fixes as done. Codex sent 93 back.</h3>

<p align="center">
DiffTwice is a Claude Code plugin. Codex, or agy (Google's Antigravity CLI), reviews your changes.
Claude fixes each finding or argues back, and the reviewer checks every fix.
If they can't agree, two buttons show what each choice does.
</p>

<p align="center">
  <a href="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml/badge.svg?branch=main" alt="tests"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fdifftwice%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS and Linux">
</p>

<p align="center"><b>English</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/review.svg" alt="Claude marks a fix, Codex runs the test and sends it back, the second passes. When they can't agree, you pick a button." width="760"></p>

**The numbers** come from the author's 22 reviews. [How they were counted](docs/guide.md#where-286-and-93-come-from). Three returned fixes were run again, and [all three really were broken](docs/guide.md#were-the-returned-fixes-really-broken).

## Try it

Install it in Claude Code 2.1.326 or newer.

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

Choose a phone number in the demo. No second account or tokens needed. If the command is missing, run `/reload-plugins`. The Claude app [installs it differently](docs/configuration.md#installing).

```
/difftwice demo
```

<p align="center"><img src="assets/decision-card.svg" alt="The demo asks which phone number to keep." width="560"></p>

Click a choice or press `1` or `2`, then expand C1: a test fails, then passes. `/difftwice` leaves the demo.

A real review needs macOS or Linux, Node.js 22+, git and one signed-in reviewer. **No second paid plan needed:** agy is part of [Google's free one](https://antigravity.google/docs/plans/), with a weekly limit. Codex CLI accepts [eligible ChatGPT plans or API keys](https://developers.openai.com/codex/pricing/).

Check your setup.

```
/difftwice doctor
```

Review your uncommitted changes with Codex.

```
/difftwice:run code
```

Or with agy.

```
/difftwice:run code --engine agy
```

`/difftwice` shows progress, `/difftwice stop` ends a round. [Medium effort](docs/engines.md#choosing-a-model) is quicker.

Before committing, compare what you staged with what was approved.

```
/difftwice verify
```

During a code review the plugin blocks Claude's commits, pushes and stashes in that folder. You can still commit. [Scripts and aliases can slip through](docs/pane.md#git-write-guard).

## Three ways to use it

| Mode | What happens |
|---|---|
| [Review](docs/guide.md#usage) | Check changes (`code`), a plan (`plan`) or files (`file`) issue by issue. Medium and Low findings can stay open after approval. |
| [Build](docs/guide.md#build-mode-the-delegate-writes-claude-reviews) | The delegate implements the spec in its own worktree. Claude reviews. |
| [Audit](docs/guide.md#audit-mode) | Get a one-off report with evidence. |

**Is one pass enough?** Then [OpenAI's Codex plugin](https://github.com/openai/codex-plugin-cc) is simpler. DiffTwice is for what comes next: every finding keeps its number, and the same Codex conversation checks each fix.

## Why you can trust the result

- **Claims are checked, not believed.** A script checks reported test results against the command log and quotes against the files.
- **Your words stay the reference.** Your request travels verbatim. If either side narrows it, you decide.
- **Limits are explicit.** Codex runs with your own sandbox settings, so it may edit files. agy has no enforced read-only mode. The commit guard is not a sandbox. See [Security](docs/security.md).
- **Your code and prompts go to the model provider you chose, through its own CLI.** The reviewer can also use your MCP servers and web search. The plugin makes no network calls and has no telemetry.
- **Tested.** Over 2,000 tests run on Linux and macOS before every release.

## Learn more

[Guide](docs/guide.md) · [Pane](docs/pane.md) · [Verification](docs/verification.md) · [Engines](docs/engines.md) · [Configuration](docs/configuration.md) · [Security](docs/security.md) · [Troubleshooting](docs/troubleshooting.md) · [Development](docs/development.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [MIT](LICENSE)

**Credits.** The review prompt and reply schema borrow from [OpenAI's Codex plugin](https://github.com/openai/codex-plugin-cc) (Apache-2.0). [Details](docs/development.md#acknowledgements). Formerly agent-duet: [upgrading](docs/configuration.md#upgrading-from-agent-duet).
