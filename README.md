<p align="center"><img src="assets/banner.svg" alt="difftwice: a second model checks Claude's work, issue by issue" width="830"></p>

<h3 align="center">Claude fixes. Codex rechecks. You make only the calls they can't.</h3>

<p align="center">
Codex or agy reviews your changes inside Claude Code. Claude fixes each finding or disputes it
with evidence, and the reviewer checks every fix. If they can't agree, two buttons show what
each choice does.
</p>

<p align="center">
  <a href="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml/badge.svg?branch=main" alt="tests"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fdifftwice%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS and Linux">
</p>

<p align="center"><b>English</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/review.svg" alt="Claude says “fixed”, Codex reruns the test and sends the fix back, then /difftwice verify names an unstaged file." width="760"></p>

**It works on itself.** In [one real build](docs/guide.md#a-real-build-the-plugin-works-on-itself) Codex wrote the code, Claude reviewed it, and the open issues went 8&nbsp;→&nbsp;3&nbsp;→&nbsp;0. The worst was Claude's own mistake, and a later audit found a bug both models had missed.

## Try it

Install the plugin in Claude Code.

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

Choose a phone number in the demo. No second account or tokens needed.

```
/difftwice demo
```

<p align="center"><img src="assets/decision-card.svg" alt="The demo asks which phone number to keep." width="560"></p>

Click a choice or press `1` or `2`, then expand C1: a test fails, then passes. `/difftwice` leaves the demo.

For a real review on macOS or Linux, you need Claude Code 2.1.300+, Node.js 22+, git and a signed-in Codex CLI or agy.

Check your setup.

```
/difftwice doctor
```

Review your uncommitted changes.

```
/difftwice:run code
```

It runs on your default Codex or agy model. For another, [tell Claude](docs/engines.md#choosing-a-model).

Before committing, compare what you staged with what was approved.

```
/difftwice verify
```

During a code review, for up to 12 hours after its last update, Claude can't commit, push or stash in that folder. You still can.

## Three ways to use it

| Mode | What happens |
|---|---|
| [Review](docs/guide.md#usage) | Check changes (`code`), a plan (`plan`) or files (`file`) issue by issue. Medium and Low findings can stay open after approval. |
| [Build](docs/guide.md#build-mode-the-delegate-writes-claude-reviews) | The delegate implements the spec in its own worktree. Claude reviews. |
| [Audit](docs/guide.md#audit-mode-the-delegate-checks-without-changing-anything) | Get a one-off read-only report with evidence. |

## Why you can trust the result

- **Claims are checked, not believed.** The runner checks reported test results against the command log and quotes against the files. A build commits only what Claude approved, unless you ask to finish it unreviewed.
- **Your words stay the reference.** Your request travels verbatim. If either side narrows it, you decide.
- **Limits are explicit.** Codex runs with your own sandbox settings, so it may edit files. Without them, a build asks for write access. agy has no enforced read-only mode. Only the prompt restricts MCP writes. The commit guard is not a sandbox. See [Security](docs/security.md).
- **Your code and prompts go to the model provider you chose, through its own CLI.** The reviewer can also use the MCP servers you set up there and web search, on by default in Codex. The plugin itself makes no network calls and has no telemetry. Sessions are plain files on your disk.
- **Tested and audited.** Over 2,000 tests run on Linux on every push and on macOS before every release. The [changelog](CHANGELOG.md) records the author's audits with Codex and agy.

## Learn more

[Guide](docs/guide.md) · [Pane](docs/pane.md) · [Verification](docs/verification.md) · [Engines](docs/engines.md) · [Configuration](docs/configuration.md) · [Security](docs/security.md) · [Troubleshooting](docs/troubleshooting.md) · [Development](docs/development.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [MIT](LICENSE)

**Credits.** The review prompt and reply schema borrow from [OpenAI's Codex plugin](https://github.com/openai/codex-plugin-cc) (Apache-2.0). [Details](docs/development.md#acknowledgements)
