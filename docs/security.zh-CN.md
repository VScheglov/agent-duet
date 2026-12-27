[← README](../README.zh-CN.md)

[使用指南](guide.zh-CN.md) · [面板](pane.zh-CN.md) · [验证](verification.zh-CN.md) · [引擎](engines.zh-CN.md) · [配置](configuration.zh-CN.md) · [故障排查](troubleshooting.zh-CN.md) · [开发](development.zh-CN.md)

## 安全

- 每个引擎都使用它平常的配置：你的设置、模型、推理级别、已配置的 MCP 服务器以及它能使用的其他工具。
- 审查时，`--sandbox inherit` 沿用你的 Codex 设置，可能允许修改文件。不得修改文件、提交或更改外部系统，这些都只是提示词中的要求。如果没有设置模式或权限配置，构建会请求 `workspace-write`。如果模式已知，`status`、摘要和报告的 `Model:` 行会显示它。显式模式对每一轮都生效。参见[引擎差异](engines.zh-CN.md#引擎差异)。
- **agy 的 read-only 是承诺加上本轮结束后的检查，不是强制沙箱。** 它拒绝 `write_file`，但 shell 命令仍可写入。每个只读轮次前后，运行器会对 Git 仓库工作目录下已跟踪和未跟踪的非忽略文件计算指纹；在 Git 之外，只扫描有数量上限的文件。检测到的改动会被记录并警告，但不会撤销。被忽略的文件、工作目录之外的路径、超出上限的文件，以及检查前已还原的改动，都可能漏检。这种检查无法让运行不可信代码变得安全。
- **MCP 权限与 shell 权限分别控制。** 在 agy 1.5.10 的只读模式下，匹配的 Antigravity 授权允许调用整个 MCP 工具。没有授权时，无界面的 agy 会拒绝调用。如果随后没有可用答复，本轮就会失败。已授权的工具按其配置的权限运行，可能有权写入外部系统。这类写入只由提示词禁止。Codex 的沙箱适用于 shell 命令。它的 MCP 工具按配置的权限运行，提示词也禁止通过这些工具写入。
- **macOS 钥匙串与临时 `HOME`。** 启动 agy、claude、gh、Git 凭证助手或 `security` 时使用真实的 `HOME`。从 1.5.9 起，agy 将 OAuth 令牌存储在 macOS 钥匙串中。如果读不到令牌，agy 可能会在浏览器中打开 Google 登录页。测试时将 `DIFFTWICE_AGY_BIN` 指向模拟程序，并为 `DIFFTWICE_AGY_HOME` 设置临时目录。claude 和 gh 可分别通过 `CLAUDE_CODE_OAUTH_TOKEN` 和 `GH_TOKEN` 获取凭证。如果 macOS 提示找不到钥匙串，请点击**取消**。「重设为默认设置」会创建新的钥匙串。将 `~/Library/Keychains` 链接到测试目录会让进程访问整个钥匙串。

### 审查他人的代码

对于外部拉取请求和下载的文件，请使用 `--engine codex --untrusted`。如果你在 Codex 中信任某个项目，正常启动时，它会执行该项目中**每个检出分支**的 MCP 命令并读取其 `AGENTS.md`，即使设置了 `--sandbox read-only`。使用 `--untrusted` 时，Codex 每轮都在新的空目录中启动，shell 只读，不会加载项目的 `AGENTS.md`、`.codex` 设置或技能。此选项仅适用于审查和审计。

该选项只限制审查方。代码中的文字仍可能试图引导它。它可能会在该 shell 中运行项目代码。即使在只读模式下，Codex 也可以读取被忽略的文件（如 `.env`）以及项目外的文件，还能使用你的 MCP 服务器和网页搜索。未经你允许，Claude 不得安装依赖、构建或运行这些代码。下载目录自带的 `.git` 可能让 Git 执行命令。请先删除该 `.git`，或在目录外使用 `--kind file`。

### 密钥与审查期间的改动

创建代码快照前，运行器会检查相对于基线新增的普通文件，跳过已经提交审查的路径。它检查所有文件名，最多读取 2,000 个文件，每个文件最多读取前 100 KB。检查可能遗漏密钥。被删除文件的旧内容仍会出现在 diff 中。如果审查暂停，请从改动中排除列出的文件。已进入历史记录的密钥需要更换。只有确认文件可以安全发送时，才授权在 `start --kind code`、`reply` 或 `retry` 中使用 `--allow-secrets`。运行器生成差异时会禁用 `textconv`，但审查方自行运行的 `git diff` 仍可能显示解密后的文本。

审查结论只适用于提交审查时的文件。运行器会列出每轮期间检测到的改动，包括失败的尝试。撤销前先查看补丁或文档副本。收到 DONE 后，先清理审查期间留下的改动，再运行 `verify` 检查代码。参见[验证](verification.zh-CN.md)。

### 会话中运行的程序

输入 `/difftwice:run` 后，Claude 可以直接调用插件的运行器，无需请求许可，直到当前回合结束。每轮任务都在后台运行，所以 Claude 会在之后的回合中回复。此时，在 Manual 模式（设置中的 `default`）下，Claude Code 会再次询问。选择“don't ask again”后，Claude Code 会为当前项目保存一条仅适用于这条运行器命令（如 `reply`）的规则。终端和 VS Code 的新会话默认以 auto 模式启动，此时由分类器审查命令，不会出现这些询问。

要让所有项目都能使用已安装的运行器的全部命令，请将以下规则添加到 `~/.claude/settings.json` 的 `permissions.allow` 列表中。将 `/Users/you` 替换为你的主目录的完整路径，保留代表插件版本的 `*`。

```json
{
  "permissions": {
    "allow": [
      "Bash(\"/Users/you/.claude/plugins/cache/difftwice/difftwice/*/scripts/difftwice.mjs\" *)"
    ]
  }
}
```

如果 Claude Code 无法检查命令，仍会询问你。例如，命令超过 10,000 个字符，或在 `{` 之后、下一个 `}` 之前出现单引号或双引号。回复文本也算作命令的一部分。其他命令（包括其他 `node` 命令）仍遵循你的权限设置。

模块会在每个 Claude Code 会话中加载，并检查每条 Bash 命令的文本。代码审查或构建期间，它会阻止在该目录中执行 `git commit`、`git push` 和 `git stash`，无法确定命令所用目录时也会阻止。[保护](pane.zh-CN.md#提交保护)有效期最长为会话上次更新后的 12 小时。你在自己的终端中输入的命令不会被阻止。

如果审查或构建正在等待 Claude，而 Claude 结束了当前回合，模块可以提醒 Claude 继续工作，每回合最多一次，持续最多 12 小时。本会话的审查、构建或审计尚未结束时，模块会在你发送给该项目的消息中附加简短的状态说明。

模块轮询自己的会话目录，更新面板、输入框上方的状态行和通知。一轮运行期间，它还会查看引擎最近一次写入自身对话日志的时间。它在会话目录中保存面板语言、令牌计数和一份小型跟踪日志。它会运行插件自己的运行器及本地程序 `ps`、`kill`、`tail`、`head`、`grep`、`mkdir`，在 macOS 上还会运行 `defaults` 和 `afplay`。模块本身不发起网络请求。
