[← README](../README.zh-CN.md)

[使用指南](guide.zh-CN.md) · [面板](pane.zh-CN.md) · [验证](verification.zh-CN.md) · [引擎](engines.zh-CN.md) · [配置](configuration.zh-CN.md) · [故障排查](troubleshooting.zh-CN.md) · [开发](development.zh-CN.md)

## 安全

- 每个引擎都使用它平常的配置：你的设置、模型、推理级别、已配置的 MCP 服务器以及它能使用的其他工具。
- `--sandbox inherit` 使用引擎自己的权限。对于 Codex，明确指定的模式会应用于每一轮：启动时用 `-s`，`resume` 时用 `-c sandbox_mode=…`，因为 `resume` 没有 `--sandbox` 参数。agy 的映射见[引擎差异](engines.zh-CN.md#引擎差异)。
- **agy 的 read-only 是承诺加上本轮结束后的检查，不是强制沙箱。** 它拒绝 `write_file`，但 shell 命令仍可写入。每个只读轮次前后，运行器会对 Git 仓库工作目录下已跟踪和未跟踪的非忽略文件计算指纹；在 Git 之外，只扫描有数量上限的文件。检测到的改动会被记录并警告，但不会撤销。被忽略的文件、工作目录之外的路径、超出上限的文件，以及检查前已还原的改动，都可能漏检。这种检查无法让运行不可信代码变得安全。
- **审查期间不得修改文件、不得提交、不得更改外部系统，这些都是提示词中的指令。** 对于外部 PR 或下载的文件，请选择 `--sandbox read-only`：Codex 会应用其 shell 沙箱；agy 只有上面所说的承诺和检查。
- **MCP 权限与 shell 权限分别控制。** 在 agy 1.5.10 的只读模式下，匹配的 Antigravity 授权允许调用整个 MCP 工具。没有授权时，无界面的 agy 会拒绝调用。如果随后没有可用答复，本轮就会失败。已授权的工具按其配置的权限运行，可能有权写入外部系统。这类写入只由提示词禁止。Codex 的沙箱适用于 shell 命令。它的 MCP 工具按配置的权限运行，提示词也禁止通过这些工具写入。
- **macOS 钥匙串与临时 `HOME`。** 启动 agy、claude、gh、Git 凭证助手或 `security` 时使用真实的 `HOME`。从 1.5.9 起，agy 将 OAuth 令牌存储在 macOS 钥匙串中。如果读不到令牌，agy 可能会在浏览器中打开 Google 登录页。测试时将 `AGENT_DUET_AGY_BIN` 指向模拟程序，并为 `AGENT_DUET_AGY_HOME` 设置临时目录。claude 和 gh 可分别通过 `CLAUDE_CODE_OAUTH_TOKEN` 和 `GH_TOKEN` 获取凭证。如果 macOS 提示找不到钥匙串，请点击**取消**。「重设为默认设置」会创建新的钥匙串。将 `~/Library/Keychains` 链接到测试目录会让进程访问整个钥匙串。
