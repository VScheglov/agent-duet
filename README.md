<p align="center"><img src="assets/banner.svg" alt="agent-duet: a second model checks Claude's work, issue by issue" width="830"></p>

<h3 align="center">Claude fixes. Codex rechecks. You make only the calls they can't.</h3>

<p align="center">
With agent-duet, Codex or agy reviews your changes in Claude Code. Claude fixes problems or
challenges findings with evidence. The reviewer rechecks fixes and can withdraw a claim.
When you need to decide, two buttons show what each choice does. Medium and Low findings
can stay open after approval. The report lists them.
</p>

<p align="center">
  <a href="https://github.com/VScheglov/agent-duet/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/agent-duet/actions/workflows/tests.yml/badge.svg?branch=main" alt="tests"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fagent-duet%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS and Linux">
</p>

<p align="center"><b>English</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/decision-card.svg" alt="Which phone should win for anna@example.com? Use the CSV number or keep the saved one." width="700"></p>

<p align="center"><sub>3 findings · 1 fix rechecked by a test · 1 claim withdrawn · 1 decision for you. The built-in demo, drawn by the plugin's own pane code. Try it with <code>/duet demo</code>.</sub></p>

## Try it

Install the plugin in Claude Code.

```
/plugin install agent-duet --marketplace VScheglov/agent-duet
```

Choose a phone number in the demo. It needs no second account and uses no tokens.

```
/duet demo
```

Click a choice or press `1` or `2`, then type `/duet` to leave the demo.

For a real review on macOS or Linux, you need Claude Code 2.1.300+, Node.js 22+, git and a signed-in Codex CLI or agy. [Allow 12-hour background commands](docs/configuration.md#allow-12-hour-background-commands-recommended).

Check your setup.

```
/duet doctor
```

Review your uncommitted changes.

```
/agent-duet code
```

## Three ways to use it

| Mode | What happens |
|---|---|
| [Review](docs/guide.md#usage) | Check changes (`code`), a plan (`plan`) or files (`file`) issue by issue. |
| [Build](docs/guide.md#build-mode-the-delegate-writes-claude-reviews) | The delegate implements the spec in its own worktree. Claude reviews. |
| [Audit](docs/guide.md#audit-mode-the-delegate-checks-without-changing-anything) | Get a one-off read-only report with evidence. |

## Why you can trust the result

- **Claims are checked, not believed.** The runner checks test runs against the command log, quotes against the files and approval against the exact tree you commit.
- **Your words stay the reference.** Your request travels verbatim. If either side narrows it, you decide.
- **Limits are explicit.** agy has no enforced read-only mode. Only the prompt restricts MCP writes. The commit guard is not a sandbox. See [Security](docs/security.md).
- **Your code and prompts go only to the model provider you chose, through its own CLI.** No telemetry. Sessions are plain files on your disk.
- **Tested and audited.** Over 1,300 automated tests run on macOS and Linux on every push. The [changelog](CHANGELOG.md) records audits by Codex, agy and an outside reviewer.

## Learn more

[Guide](docs/guide.md) · [Pane](docs/pane.md) · [Verification](docs/verification.md) · [Engines](docs/engines.md) · [Configuration](docs/configuration.md) · [Security](docs/security.md) · [Troubleshooting](docs/troubleshooting.md) · [Development](docs/development.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [MIT](LICENSE)
