[← README](../README.zh-CN.md)

[使用指南](guide.zh-CN.md) · [面板](pane.zh-CN.md) · [验证](verification.zh-CN.md) · [引擎](engines.zh-CN.md) · [安全](security.zh-CN.md) · [故障排查](troubleshooting.zh-CN.md) · [开发](development.zh-CN.md)

## 安装详情

在 Claude Code 中运行：

```
/plugin install agent-duet --marketplace VScheglov/agent-duet
```

或者在 shell 中运行：

```bash
claude plugin install agent-duet --marketplace VScheglov/agent-duet
```

### 要求

- Claude Code 2.1.300 或更新版本。
- 已安装并登录的引擎：[Codex CLI](https://github.com/openai/codex)，且 `codex` 在 `PATH` 中；或 agy（Antigravity CLI，已用 1.5.10 测试），且 `agy` 在 `PATH` 中。如需使用其他可执行文件，设置 `AGENT_DUET_CODEX_BIN` 或 `AGENT_DUET_AGY_BIN`。
- 在 Codex 尚不认识的项目中构建时，需要 Codex CLI 0.169 或更高版本。
- Node.js 22 或更新版本：运行器是一个 Node 脚本。
- code 和 build 模式需要 git。

### 平台支持

| 平台 | 支持情况 |
|---|---|
| macOS | 全部功能 |
| Linux | 除声音外的全部功能。通知和状态条仍可用。运行器会自动回收已退出进程留下的锁。 |
| Windows | 不支持：运行器和模块会调用 `kill`、`tail`、`head`、`grep` 和 `diff`。WSL 应与 Linux 表现相同，但尚未测试 |

如果你的组织通过 managed settings 管理 Claude Code，你自行安装的插件不会运行 `Stop` 钩子，因此 Claude 结束一轮后，模块无法把它带回循环（见[循环不会自行停下](pane.zh-CN.md#循环不会自行停下)）。其他功能均可使用。

### 安装过程

`/plugin install` 会询问 `Add marketplace?`：回答 `y`，然后选择作用范围。选择 user 后，插件可用于所有项目。

在不支持 `/plugin` 的 Claude 应用中：点击输入框旁的 **+**，依次选择 **Plugins**、**Add marketplace**，输入 `VScheglov/agent-duet`，再选择 **Add plugin**。

如果安装后看不到 `/agent-duet` 和 `/duet`，请新建会话或执行 `/reload-plugins`。技能命令的完整名称是 `/agent-duet:agent-duet`；只要没有其他命令占用这个名字，简写 `/agent-duet` 就能使用。

### 无人值守会话

在 Manual 模式下使用 `claude -p` 时，请在设置中添加[运行器权限规则](security.zh-CN.md#会话中运行的程序)，或通过 `--allowedTools` 传入该规则。否则 Claude Code 会拒绝发送回复，循环将在第一轮结束后停止。

在终端、桌面应用和 VS Code 中，Claude Code 不限制后台命令的运行时间。在无人值守会话（`claude -p`、Agent SDK、CI 和云端）中，后台命令最多运行两小时。要将上限提高到 12 小时，请将以下设置加入 `~/.claude/settings.json`，然后启动新会话。

```json
{ "env": { "BASH_MAX_TIMEOUT_MS": "43200000" } }
```

## 环境变量

请使用下表中的 `AGENT_DUET_*` 名称。旧的 `CODEX_DUET_*` 名称仍然有效；两者都设置时以新名称为准，即使新值为空。Codex 自己的 `CODEX_HOME` 和 `~/.codex` 保持不变。

| 变量 | 用途 |
|---|---|
| `AGENT_DUET_ENGINE` | 启动时的默认引擎：`codex` 或 `agy`（默认 `codex`） |
| `AGENT_DUET_LANGUAGE` | 新会话的引擎输出语言（`en`、`ru` 或 `zh`）。值为空或仅含空白字符时使用面板语言。`start --language` 的优先级最高 |
| `AGENT_DUET_MODEL`、`AGENT_DUET_EFFORT` | 默认引擎的模型和推理级别。另一个引擎使用自身设置。参见[选择模型](engines.zh-CN.md#选择模型) |
| `AGENT_DUET_TIMEOUT_MIN` | 引擎每轮时限，单位为分钟（默认 0，即不限制） |
| `AGENT_DUET_TIMEOUT_MS` | 以毫秒覆盖每轮时限（主要用于测试） |
| `AGENT_DUET_KILL_GRACE_MS` | 从 SIGTERM 到 SIGKILL，或从退出到关闭管道的宽限时间（默认 5000 毫秒） |
| `AGENT_DUET_MAX_PARALLEL` | 同一台机器上同时运行的引擎轮次数（默认 10），其余排队 |
| `AGENT_DUET_QUEUE_POLL_MS` | 队列轮询间隔（默认 3000 毫秒） |
| `AGENT_DUET_SANDBOX` | 默认沙箱模式（`inherit`） |
| `AGENT_DUET_HOME` | 会话存储目录，按原值使用；默认为 `$XDG_STATE_HOME/agent-duet` 或 `~/.local/state/agent-duet` |
| `AGENT_DUET_POLICY` | 替代的策略文件（测试使用） |
| `AGENT_DUET_CODEX_BIN` | Codex 可执行文件（默认 `codex`） |
| `AGENT_DUET_AGY_BIN` | agy 可执行文件（默认 `agy`） |
| `AGENT_DUET_AGY_HOME` | 插件读取 agy 设置和日志的目录（默认 `~/.gemini/antigravity-cli`）；不会重定向 CLI，也不会更改 `HOME` |

如果 Git 能在项目的工作树中（build 模式下指源仓库的工作树）看到 `AGENT_DUET_HOME`，运行器会拒绝启动或继续会话，以免提示词、日志和报告混入审查内容。请将该目录加入 `.gitignore` 或 `.git/info/exclude`，或者将 `AGENT_DUET_HOME` 指向仓库外的目录。位于 Git 元数据目录内的目录（如 `.git/agent-duet`）无需添加忽略规则。使用 `--untrusted` 时，`AGENT_DUET_HOME` 必须位于所有 Git 仓库之外，不能放在 `.git` 中。

## 从 codex-duet 升级

本插件在 0.12.0 及更早版本中名为 codex-duet。所有内容都会自动沿用，无需手动操作：

- **会话。** 运行器首次调用时，会把旧的默认状态目录（`…/codex-duet`，通常是 `~/.local/state/codex-duet`）移到新的默认位置（`…/agent-duet`），并在旧位置留下符号链接，让旧的绝对路径继续有效，例如正在运行的进程和旧 build 的 worktree 所用的路径。如果两个目录都存在，只使用新目录。通过 `AGENT_DUET_HOME` 或 `CODEX_DUET_HOME` 显式指定的目录永远不会被移动。模块把界面语言（`pane-language` 和 `.pane-languages/`）和调试跟踪文件（`.ui-trace.json`）保存在会话所在的目录中。如果迁移中断，下次调用会修复缺失的兼容符号链接。
- **环境变量。** `CODEX_DUET_*` 名称仍然有效，见[环境变量](#环境变量)。
- **分支。** 名为 `codex-duet/<id>` 的 build 分支仍能识别；新分支名为 `agent-duet/<id>`。
- **面板状态。** Claude Code 会在热重载之间保留模块的状态。你的偏好、选中的任务、在面板上选好的决定以及展开的问题，会从 codex-duet 导入一次；agent-duet 自己的偏好优先。
- **语言。** 在你为 agent-duet 配置语言（包括显式选择 `auto`）之前，沿用为 codex-duet 保存的语言。

## 禁用或卸载

```bash
claude plugin disable agent-duet@agent-duet
claude plugin uninstall agent-duet@agent-duet
```

`~/.claude/skills` 中的克隆也可以用相同方式禁用，名称改为 `agent-duet@skills-dir`；删除其目录即可卸载。
