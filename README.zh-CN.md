<p align="center"><img src="assets/banner.svg" alt="difftwice：第二个模型逐条检查 Claude 的工作" width="830"></p>

<h3 align="center">Claude 修复，Codex 复核。无法达成一致时，由你决定。</h3>

<p align="center">
Codex 或 agy 直接在 Claude Code 里审查你的改动。
Claude 会修复每个问题，或在有异议时给出依据。审查方会复核每一处修复。
双方无法达成一致时，两个按钮会分别说明每种选择的结果。
</p>

<p align="center">
  <a href="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/difftwice/actions/workflows/tests.yml/badge.svg?branch=main" alt="测试"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fdifftwice%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT 许可证"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS 和 Linux">
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.ru.md">Русский</a> · <b>简体中文</b></p>

<p align="center"><img src="assets/review.zh.svg" alt="Claude 说“已修复”。Codex 重新运行测试并退回修复。提交前，/difftwice verify 指出一个尚未暂存的文件。" width="760"></p>

**插件也用来开发它自己。** 在[一次真实的构建](docs/guide.zh-CN.md#一次真实的构建插件开发自己)中，Codex 编写代码，Claude 负责审查，未解决的问题从 8 个减到 3 个，再到 0 个。其中最严重的一个是 Claude 自己的错误。发布后的审计仍然发现了一个两个模型都漏掉的缺陷。

## 试一试

在 Claude Code 中安装插件。

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

在演示中选择要保留的电话号码。无需第二个账号，也不消耗令牌。

```
/difftwice demo
```

<p align="center"><img src="assets/decision-card.zh.svg" alt="anna@example.com 应保留哪个电话？使用 CSV 中的号码或保留已保存的号码。" width="560"></p>

点击选项或按 `1` 或 `2`，然后展开 C1：测试先失败，修复后通过。输入 `/difftwice` 退出演示。

要在 macOS 或 Linux 上进行实际审查，需要 Claude Code 2.1.300+、Node.js 22+ 和 git。请先登录 Codex CLI 或 agy。

检查配置。

```
/difftwice doctor
```

审查尚未提交的改动。

```
/difftwice:run code
```

审查使用你在 Codex 或 agy 中设置的默认模型。想换模型，[告诉 Claude](docs/engines.zh-CN.md#选择模型) 即可。

提交前，把暂存的内容与批准的版本比对。

```
/difftwice verify
```

代码审查期间，插件会阻止 Claude 在该目录中执行 commit、push 和 stash，保护期最长为审查上次更新后的 12 小时。你自己仍然可以执行这些操作。

## 三种用法

| 模式 | 工作方式 |
|---|---|
| [审查](docs/guide.zh-CN.md#使用) | 逐条讨论改动（`code`）、计划（`plan`）或文件（`file`）中的问题。即使审查通过，Medium 和 Low 级别的问题也可能尚未解决，报告会列出它们。 |
| [构建](docs/guide.zh-CN.md#build-模式引擎编写claude-审查) | 引擎在独立的 worktree 中实现规格，Claude 负责审查。 |
| [审计](docs/guide.zh-CN.md#audit-模式引擎只检查不修改) | 进行一次只读检查，生成附有证据的报告。 |

## 为什么结果可信

- **逐项核实。** 运行器对照命令日志核实审查方报告的测试结果，对照文件核实引文。除非你要求跳过审查完成构建，否则构建只会提交 Claude 批准的内容。
- **以你的原话为准。** 请求原文会完整传递。若范围被缩小，由你决定是否接受。
- **明确说明限制。** Codex 沿用你的沙箱设置，因此可能有权修改文件。如果项目没有相应设置，构建会自行请求写入权限。agy 没有强制只读模式。只有提示词禁止通过 MCP 写入。提交保护不能替代沙箱。详见[安全](docs/security.zh-CN.md)。
- **代码和提示词会通过你所选模型提供商的 CLI 发送给该提供商。** 审查方还可以使用你在该 CLI 中配置的 MCP 服务器和网页搜索。Codex 默认开启网页搜索。插件本身不发起网络请求，也不收集遥测数据。会话以普通文件保存在你的磁盘上。
- **测试与审计。** 超过 2,000 个自动化测试在每次推送时于 Linux 上运行，并在每次发布前于 macOS 上运行。[更新日志](CHANGELOG.md)记录了作者使用 Codex 和 agy 进行的审计。

## 了解更多

[使用指南](docs/guide.zh-CN.md) · [面板](docs/pane.zh-CN.md) · [验证](docs/verification.zh-CN.md) · [引擎](docs/engines.zh-CN.md) · [配置](docs/configuration.zh-CN.md) · [安全](docs/security.zh-CN.md) · [故障排查](docs/troubleshooting.zh-CN.md) · [开发](docs/development.zh-CN.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [MIT](LICENSE)

**致谢。** 审查提示词和回复结构借鉴了 [OpenAI 的 Codex 插件](https://github.com/openai/codex-plugin-cc)（Apache-2.0）。[详情](docs/development.zh-CN.md#致谢)
