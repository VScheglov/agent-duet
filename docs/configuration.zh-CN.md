[← README](../README.zh-CN.md)

[使用指南](guide.zh-CN.md) · [面板](pane.zh-CN.md) · [验证](verification.zh-CN.md) · [引擎](engines.zh-CN.md) · [安全](security.zh-CN.md) · [故障排查](troubleshooting.zh-CN.md) · [开发](development.zh-CN.md)

## 安装详情

在 Claude Code 中运行：

```
/plugin install difftwice --marketplace VScheglov/difftwice
```

或者在 shell 中运行：

```bash
claude plugin install difftwice --marketplace VScheglov/difftwice
```

### 要求

- Claude Code 2.1.326 或更新版本。更早的版本只能显示简化的面板，或者完全空白。
- 只需安装并登录一个引擎。可选 [Codex CLI](https://github.com/openai/codex)，且 `codex` 在 `PATH` 中；或 [agy](https://antigravity.google/docs/getting-started/)（Antigravity CLI，已用 1.5.10 测试），且 `agy` 在 `PATH` 中。如需使用其他可执行文件，设置 `DIFFTWICE_CODEX_BIN` 或 `DIFFTWICE_AGY_BIN`。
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

`/plugin install` 会询问 `Add marketplace?`。来自该来源的插件可以在你的计算机上运行代码，因此只有在信任它时才回答 `y`。然后选择作用范围：

- **Install for you**：你的所有项目。
- **Install for you, in this repo only**：仅限此项目，适合试用。要在其他文件夹中使用，请在那里也安装一次。
- **Install for all collaborators**：写入项目的共享设置，对所有协作者生效。

作用范围只决定插件在哪里加载，并不限制插件、Claude 或审查引擎可以读取或修改的内容。

在不支持 `/plugin` 的 Claude 应用中：点击输入框旁的 **+**，依次选择 **Plugins**、**Add marketplace**，输入 `VScheglov/difftwice`，再选择 **Add plugin**。

如果安装后看不到 `/difftwice:run` 和 `/difftwice`，请新建会话或执行 `/reload-plugins`。`/difftwice:run` 用来启动工作，`/difftwice` 用来打开面板。如果 `/difftwice` 已被其他技能或插件占用，面板命令为 `/difftwice-pane`。

### 无人值守会话

在 Manual 模式下使用 `claude -p` 时，请在设置中添加[运行器权限规则](security.zh-CN.md#会话中运行的程序)，或通过 `--allowedTools` 传入该规则。否则 Claude Code 会拒绝发送回复，循环将在第一轮结束后停止。

在终端、桌面应用和 VS Code 中，Claude Code 不限制后台命令的运行时间。在无人值守会话（`claude -p`、Agent SDK、CI 和云端）中，后台命令最多运行两小时。要将上限提高到 12 小时，请将以下设置加入 `~/.claude/settings.json`，然后启动新会话。

```json
{ "env": { "BASH_MAX_TIMEOUT_MS": "43200000" } }
```

## 环境变量

请使用下表中的 `DIFFTWICE_*` 名称。旧的 `AGENT_DUET_*` 和 `CODEX_DUET_*` 名称仍然有效；同时设置多个时以最新的名称为准，即使其值为空。Codex 自己的 `CODEX_HOME` 和 `~/.codex` 保持不变。

| 变量 | 用途 |
|---|---|
| `DIFFTWICE_ENGINE` | 启动时的默认引擎：`codex` 或 `agy`（默认 `codex`） |
| `DIFFTWICE_LANGUAGE` | 新会话的引擎输出语言（`en`、`ru` 或 `zh`）。值为空或仅含空白字符时使用面板语言。`start --language` 的优先级最高 |
| `DIFFTWICE_MODEL`、`DIFFTWICE_EFFORT` | 默认引擎的模型和推理级别。另一个引擎使用自身设置。参见[选择模型](engines.zh-CN.md#选择模型) |
| `DIFFTWICE_TIMEOUT_MIN` | 引擎每轮时限，单位为分钟（默认 0，即不限制） |
| `DIFFTWICE_TIMEOUT_MS` | 以毫秒覆盖每轮时限（主要用于测试） |
| `DIFFTWICE_KILL_GRACE_MS` | 从 SIGTERM 到 SIGKILL，或从退出到关闭管道的宽限时间（默认 5000 毫秒） |
| `DIFFTWICE_MAX_PARALLEL` | 同一台机器上同时运行的引擎轮次数（默认 10），其余排队 |
| `DIFFTWICE_QUEUE_POLL_MS` | 队列轮询间隔（默认 3000 毫秒） |
| `DIFFTWICE_SANDBOX` | 默认沙箱模式（`inherit`） |
| `DIFFTWICE_HOME` | 会话存储目录，按原值使用；默认为 `$XDG_STATE_HOME/difftwice` 或 `~/.local/state/difftwice` |
| `DIFFTWICE_POLICY` | 替代的策略文件（测试使用） |
| `DIFFTWICE_CODEX_BIN` | Codex 可执行文件（默认 `codex`） |
| `DIFFTWICE_AGY_BIN` | agy 可执行文件（默认 `agy`） |
| `DIFFTWICE_AGY_HOME` | 插件读取 agy 设置和日志的目录（默认 `~/.gemini/antigravity-cli`）；不会重定向 CLI，也不会更改 `HOME` |

如果 Git 能在项目的工作树中（build 模式下指源仓库的工作树）看到 `DIFFTWICE_HOME`，运行器会拒绝启动或继续会话，以免提示词、日志和报告混入审查内容。请将该目录加入 `.gitignore` 或 `.git/info/exclude`，或者将 `DIFFTWICE_HOME` 指向仓库外的目录。位于 Git 元数据目录内的目录（如 `.git/difftwice`）无需添加忽略规则。使用 `--untrusted` 时，`DIFFTWICE_HOME` 必须位于所有 Git 仓库之外，不能放在 `.git` 中。

## 从 agent-duet 升级

本插件在 0.13.0 之前名为 codex-duet，在 0.25.0 之前名为 agent-duet。DiffTwice 需要 Claude Code 2.1.326 或更新版本；如果你的版本较旧，请先运行 `claude update`。随后两条命令即可把已安装的插件连同设置改为新名称：

```bash
claude plugin marketplace update agent-duet
claude plugin install difftwice@agent-duet
```

如果安装的仍是 codex-duet，请在两条命令中用它代替 `agent-duet`。然后开始新会话，并在仍然打开的会话中运行 `/reload-plugins`。市场名称保持不变，因此插件在列表中显示为 `difftwice@agent-duet`。

如果是 `~/.claude/skills` 中的克隆，先执行 `git pull`，再在打开的会话中运行 `/reload-plugins`。文件夹可以保留旧名称。如果之前禁用过该克隆，请以 `difftwice@skills-dir` 的名称再次禁用。

如果已经从新地址安装了 DiffTwice，则改为卸载旧插件：`claude plugin uninstall agent-duet@agent-duet`。如果 `claude plugin list` 中显示为 `difftwice@agent-duet`，请使用该名称。两者同时启用时，会同时运行两个面板和两套提交保护。旧插件中选择的语言会随之删除，请重新设置。

其余内容会自动沿用：

- **命令。** `/agent-duet code` 改为 `/difftwice:run code`，`/duet` 改为 `/difftwice`。
- **会话。** 会话留在原处，通常是 `~/.local/state/agent-duet`，新会话也保存在同一目录。只有全新安装才使用 `~/.local/state/difftwice`。如果两个目录都存在，DiffTwice 读取自己的目录。模块把界面语言（`pane-language` 和 `.pane-languages/`）和调试跟踪文件（`.ui-trace.json`）保存在会话所在的目录中。
- **正在运行的轮次。** 升级期间会继续运行。面板仍会显示并可停止它们，它们打印的命令也仍然有效。在 Linux 上，请重新加载所有打开的窗口；新版本开始轮次后，不要再使用旧命令：旧版本可能把该轮次误认为已中断。
- **构建。** 之前开始的构建保留 `agent-duet/<id>` 或 `codex-duet/<id>` 分支，仍可照常审查、完成或丢弃。新分支名为 `difftwice/<id>`。
- **环境变量。** `AGENT_DUET_*` 和 `CODEX_DUET_*` 名称仍然有效，见[环境变量](#环境变量)。
- **面板设置和语言。** 在你修改 DiffTwice 的设置（包括显式选择 `auto`）之前，沿用旧插件的偏好和语言。
- **权限规则。** 已保存的运行器规则指向旧路径。请在 Claude Code 询问时允许新路径，或[自行添加规则](security.zh-CN.md#会话中运行的程序)。这样升级后，插件位于 `cache/agent-duet/difftwice`，而不是 `cache/difftwice/difftwice`。

## 禁用或卸载

```bash
claude plugin disable difftwice@difftwice
claude plugin uninstall difftwice@difftwice
```

从 agent-duet 升级的插件名为 `difftwice@agent-duet`。`~/.claude/skills` 中的克隆也可以用相同方式禁用，名称改为 `difftwice@skills-dir`；删除其目录即可卸载。
