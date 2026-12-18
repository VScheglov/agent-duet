[← README](../README.zh-CN.md)

[使用指南](guide.zh-CN.md) · [面板](pane.zh-CN.md) · [验证](verification.zh-CN.md) · [引擎](engines.zh-CN.md) · [配置](configuration.zh-CN.md) · [安全](security.zh-CN.md) · [开发](development.zh-CN.md)

## 故障排查

崩溃后请检查 `status`。若在第一轮开始前中断，请使用 `discard`。否则，`retry` 会核对上次代理的进程组、启动时间和命令，匹配时先停止该组再继续。随轮次保存的回复无需重新提交。

如果运行器崩溃，进程组的组长会在代理退出时终止同组的其他进程。要提前停止该组，请使用 `/duet stop` 或 `stop --session <id>`。已保存的轮次、分支和工作树都会保留。如果组长已退出但组内仍有进程，运行器会列出这些进程并拒绝发送信号。等它们退出后，再执行 `retry`、`finish`、`discard` 或在该工作树中重新启动。

运行器会停止代理自身的进程组。收到退出请求后，Codex 也会终止各条命令的进程组。已脱离的进程或代理被强制终止后遗留的命令可能在本轮结束后继续运行，并在生成快照后修改文件。构建时，运行器会警告你哪些进程的工作目录仍在工作树或其子目录中，但不会停止它们。请等它们退出或自行停止它们后再继续。`finish` 仍会将工作树与已批准的文件树进行比较。

如果 `git worktree add` 失败，请检查退出码和 `post-checkout` 钩子。运行器会在核实所有权后移除本次创建的工作树和分支。如果清理失败，请先解决提示的问题，执行输出中的 `discard --session <id>` 命令，再重试 `start`。

### agy（已用 1.5.10 测试）

- **启动时没有输出。** agy 会等所有已配置的 MCP 服务器连接后才开始工作。请检查 VPN 和网络，并用相同的 agy 配置运行 `agy mcp list`：一个无法连接的服务器就可能拖住这一轮。排队和后台超时仍然有效。
- **登录或凭证管理器出错。** 运行器会在 agy 启动期间阻止自动打开浏览器登录，并在凭证访问失败时停止。请解锁钥匙串，在使用真实 `HOME` 的终端中登录 agy 后重试。
- **工具被拒绝。** 如果本轮成功，运行器会保留答复并列出被拒绝的操作。如果 MCP 调用被拒绝并导致只读轮次失败，请在 Antigravity 应用中为指定工具选择 **Always Allow**，或将对应的 `mcp(<server>/<tool>)` 条目加入 `~/.gemini/config/config.json` 的 `userSettings.globalPermissionGrants.allow`。也可以在任务中明确禁止 MCP 后启动新审计，或使用 `--engine codex` 启动新审计。其他工具被拒绝时，请检查 agy 设置中允许使用的工具。
- **长命令未获确认。** 运行器会从完整会话记录中恢复被截断的命令。无法恢复时，核验记录会注明原因。命令被取消或输出缺少 agy 的退出状态标头时，退出结果也无法确认。
- **Retry 重新开始。** 检查保存的对话 `.db` 是否仍在 `AGENT_DUET_AGY_HOME`（默认 `~/.gemini/antigravity-cli`）中。只有文件存在时，`retry` 才会使用 `--conversation`；`--fresh` 则是有意重新开始。
- **违反只读约定。** 请先检查记录中列出的文件。即使会话存放在项目内，比较时也会排除当前运行器的事件日志、状态和答复文件。运行器会记录项目文件的变更，保留现场供你检查。参见[安全](security.zh-CN.md#安全)。

### Codex CLI 的注意事项（0.159）

- 当 stdin 不是终端时，`codex exec` 会等待 stdin 的 EOF，表现为无声挂起。运行器会通过 stdin 传入提示词，然后关闭它。
- `codex exec resume` 不接受 `--sandbox`、`--cd` 或 `--color`。
- `-c 'mcp_servers={}'` 不能关闭 MCP：配置值会合并，而不是替换。
- `codex mcp list --json` 会**不加掩码**地输出服务器的环境变量，包括 token。
