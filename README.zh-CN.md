<p align="center"><img src="assets/banner.svg" alt="DiffTwice。Claude 说修好了，Codex 来复核。" width="830"></p>

<h3 align="center">Claude 标记了 286 次修复，Codex 退回了 93 次。</h3>

<p align="center">
DiffTwice 是 Claude Code 插件。由 Codex 或 agy（Google 的 Antigravity CLI）审查你的改动。
Claude 会修复每个问题，或提出异议。审查方会复核每一处修复。
双方无法达成一致时，两个按钮会分别说明每种选择的结果。
</p>

<p align="center">
  <a href="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml/badge.svg?branch=main" alt="测试"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fdifftwice%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT 许可证"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS 和 Linux">
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.ru.md">Русский</a> · <b>简体中文</b></p>

<p align="center"><a href="#试一试"><b>试用演示</b></a> · 无需第二个账号，也不消耗 token</p>

<p align="center"><img src="assets/review.zh.svg" alt="Claude 标记修复完成，Codex 运行测试后退回，第二次修复通过。双方无法达成一致时，你从两个按钮中选择一个。" width="760"></p>

**这些数字**来自作者自己的 22 次审查，参见[统计方法](docs/guide.zh-CN.md#286-和-93-从何而来)。其中三次被退回的修复重新运行过，[三次确实都有问题](docs/guide.zh-CN.md#被退回的修复真的有问题吗)。

## 试一试

在 Claude Code 2.1.326 或更新版本中安装插件。如果你信任这个来源，请回答 `y`。只想在一个项目中试用，请在该项目的文件夹中安装，并选择 **Install for you, in this repo only**。

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

**Install for you** 会在你的所有项目中启用插件，**Install for all collaborators** 会修改项目的共享设置。这个选择不会限制插件的权限。在 Claude 应用中，[安装步骤有所不同](docs/configuration.zh-CN.md#安装过程)。如果找不到命令，请执行 `/reload-plugins`。

演示使用示例数据，不调用任何模型。

```
/difftwice demo
```

<p align="center"><img src="assets/decision-card.zh.svg" alt="anna@example.com 应保留哪个电话？使用 CSV 中的号码或保留已保存的号码。" width="560"></p>

按 `1` 或 `2`，再按 `3`：可以看到失败的测试在修复后通过。输入 `/difftwice` 退出演示。

**实际审查**需要 macOS 或 Linux、Git、Node.js 22+，以及一个已登录的审查引擎：Codex CLI（[符合条件的 ChatGPT 方案或 API 密钥](https://developers.openai.com/codex/pricing/)），或 agy（包含在 [Google 的免费方案](https://antigravity.google/docs/plans/)中，每周有用量上限）。

检查配置。

```
/difftwice doctor
```

**Claude 可以修改你的文件**。审查引擎会把代码和提示发送给它的提供商，在权限允许时也可能修改文件。新文件也会包含在内，除非被 Git 忽略。双方都会消耗额度。请先用可以分享的改动，或者用[一个小练习项目](docs/guide.zh-CN.md#用小项目完成第一次审查)。

让 Codex 审查尚未提交的改动。

```
/difftwice:run code
```

也可以让 agy 审查。

```
/difftwice:run code --engine agy
```

`/difftwice` 显示进度，`/difftwice stop` 会停止当前一轮。使用 [medium 强度](docs/engines.zh-CN.md#选择模型)会更快。

提交前，将暂存的内容与获批版本比对。

```
/difftwice verify
```

代码审查期间，插件会阻止 Claude 在该目录中执行 commit、push 和 stash，最长持续到审查最后一次更新后 12 小时。你自己仍然可以提交。[脚本和 Git 别名可能绕过保护](docs/pane.zh-CN.md#提交保护)。

## 三种用法

| 模式 | 工作方式 |
|---|---|
| [审查](docs/guide.zh-CN.md#使用) | 逐条讨论改动（`code`）、计划（`plan`）或文件（`file`）中的问题。即使审查通过，Medium 和 Low 级别的问题也可能尚未解决，报告会列出它们。 |
| [构建](docs/guide.zh-CN.md#build-模式引擎编写claude-审查) | 引擎在独立的 worktree 中实现规格，Claude 负责审查。 |
| [审计](docs/guide.zh-CN.md#audit-模式) | 进行一次检查，生成附有证据的报告。 |

**只需要审查一遍**？那么 [OpenAI 的 Codex 插件](https://github.com/openai/codex-plugin-cc)更简单。DiffTwice 负责之后的工作：每个问题都有固定编号，由同一个 Codex 对话逐一核对每次修复。

## 为什么结果可信

- **逐项核实。** 脚本对照命令日志核实报告的测试结果，对照文件核实引文。
- **以你的原话为准。** 请求原文会完整传递。若范围被缩小，由你决定是否接受。
- **明确说明限制。** Codex 沿用你的沙箱设置，因此可能有权修改文件。agy 没有强制只读模式。提交保护不能替代沙箱。详见[安全](docs/security.zh-CN.md)。
- **代码和提示词会通过你所选模型提供商的 CLI 发送给该提供商。** 审查方还可以使用你的 MCP 服务器和网页搜索。插件不发起网络请求，也不收集遥测数据。
- **经过测试。** 每次发布前，都会在 Linux 和 macOS 上运行超过 2,000 个测试。

## 了解更多

[使用指南](docs/guide.zh-CN.md) · [面板](docs/pane.zh-CN.md) · [验证](docs/verification.zh-CN.md) · [引擎](docs/engines.zh-CN.md) · [配置](docs/configuration.zh-CN.md) · [安全](docs/security.zh-CN.md) · [故障排查](docs/troubleshooting.zh-CN.md) · [开发](docs/development.zh-CN.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [MIT](LICENSE)

**致谢。** 审查提示词和回复结构借鉴了 [OpenAI 的 Codex 插件](https://github.com/openai/codex-plugin-cc)（Apache-2.0）。[详情](docs/development.zh-CN.md#致谢). 插件原名 agent-duet，参见[升级说明](docs/configuration.zh-CN.md#从-agent-duet-升级)。
