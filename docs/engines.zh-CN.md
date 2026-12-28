[← README](../README.zh-CN.md)

[使用指南](guide.zh-CN.md) · [面板](pane.zh-CN.md) · [验证](verification.zh-CN.md) · [配置](configuration.zh-CN.md) · [安全](security.zh-CN.md) · [故障排查](troubleshooting.zh-CN.md) · [开发](development.zh-CN.md)

## 引擎差异

只需登录一个引擎。[Codex CLI](https://github.com/openai/codex) 需要[符合条件的 ChatGPT 方案或 API 密钥](https://developers.openai.com/codex/pricing/)。[agy](https://antigravity.google/docs/getting-started/) 可使用 [Google 的免费个人方案](https://antigravity.google/docs/plans/)，每周有用量上限。

在一个小例子中，Gemini Helium 用不到两分钟完成了四轮审查。我们没有尝试注册新的免费账号，也没有测试每周的额度能用多久。

如需默认使用 agy，请在 `~/.claude/settings.json` 中加入以下设置。

```json
{ "env": { "DIFFTWICE_ENGINE": "agy" } }
```

然后新建一个 Claude Code 会话。

| 能力 | Codex | agy |
|---|---|---|
| 模型与推理级别 | 默认值来自你的 Codex 设置；按 `~/.codex/models_cache.json` 校验 | 系列和级别来自 `agy models`，通常为 `--model gemini-4-carbon --effort high`；级别名为 `low`、`medium`、`high`、`xhigh`、`max`；默认值来自 agy 的 `settings.json` |
| `inherit` | 审查沿用你的 Codex 权限。未设置模式或权限配置时，构建会请求写入权限 | 不添加权限参数，使用你的 agy 权限 |
| `workspace-write` | Codex 工作区沙箱 | `--sandbox` 加 proceed-in-sandbox 设置 |
| `danger-full-access` | Codex 完整访问权限 | `--dangerously-skip-permissions` |
| `read-only`，包括所有审计 | Codex 只读 shell 沙箱 | 承诺加上本轮结束后的文件检查；shell 仍可能写入 |
| 恢复 | `~/.codex/sessions` 中已有的线程日志 | agy 目录中仍有对话 `.db` 时使用 `--conversation <id>` |
| 日志 | `round-N.events.jsonl` | 原始 `round-N.agy.jsonl`，规范化的 `round-N.events.jsonl` |
| Fast | 见 [Fast（仅 Codex）](#fast仅-codex) | 无 |

Codex 接受目录中的显示名称，例如 `--model "GPT-6.1 Terra"`。若 `config.toml` 顶层设置了 `default_permissions` 或 `permission_profile`，请使用 `--sandbox inherit`，或先移除该键再显式选择模式。`doctor` 会显示键名。Codex 审计始终需要只读模式。

开始新对话前，运行器会向 Codex 查询目录设置和登录状态，无需调用模型。如果无法查询，仍由 Codex 自行决定。未设置模式或权限配置时，构建在启动和恢复时都会请求 `workspace-write`。显式选择只读会阻止构建。审查会沿用你的 Codex 设置。如果其中没有指定模式，你也没有告诉过 Codex 是否信任该项目，审查方就只能读取文件。信任项目后，Codex 会运行每个检出分支的 MCP 命令并读取其 `AGENTS.md`。`doctor` 显示预计模式，`status`、摘要和报告显示对话日志中记录的模式。

审查他人的代码时，请使用 Codex 和 `--untrusted`。Codex 会在项目外启动，只允许 shell 读取文件。构建和 agy 不支持此选项。参见[安全](security.zh-CN.md)。

### 选择模型

默认情况下，每个引擎使用自身设置中的模型和推理级别。更改方法如下：

| 范围 | 做法 |
|---|---|
| 单次审查、构建或审计 | 告诉 Claude，例如“让 Codex 审查，用 GPT-6.1-Sol，high 级别”。轮次之间也可以更换 |
| 所有会话 | 设置 `DIFFTWICE_MODEL` 和 `DIFFTWICE_EFFORT`。它们作用于默认引擎，即 `DIFFTWICE_ENGINE`，未设置时为 Codex。另一个引擎仍使用自身设置 |
| 单个项目 | 在项目的 `.codex/config.toml` 中设置 `model` 和 `model_reasoning_effort`。Codex 只在你信任的项目中读取该文件 |
| 审查和构建使用不同模型 | 没有单独的设置。可以每次告诉 Claude，也可以把规则写进你的 `CLAUDE.md`，例如“DiffTwice：构建用 GPT-6.1-Sol，审查用 GPT-6.3-Astra” |

如果只指定 Codex 模型，推理级别仍取自你的设置。若设置为 `max`，这一轮就以 `max` 运行。想缩短一轮的时间，请指定较低的级别。

即使你修改了 `config.toml`，正在进行的 Codex 审查或构建仍会沿用原来的模型和推理级别。如需更换，请告诉 Claude。

只要 Codex 本身已配置好本地模型或其他提供商（`config.toml` 中的 `model_provider`），就可以使用。插件目前只用模拟服务器测试过这种方式。

Claude 使用你在 Claude Code 窗口中选择的模型。

### 选择 agy 模型

通常指定系列和级别：`--model gemini-4-carbon --effort high`。agy 把每个“模型加级别”的组合称为 *slug*，例如 `gemini-3.8-flash-low`；`agy models` 会列出全部 slug。slug、显示名称和系列名称都不区分大小写。

- **系列**（`gemini-4-carbon`）只接受 `agy models` 为它列出的级别。只指定系列、不加 `--effort` 时，由 agy 选择级别。
- **slug**（`gemini-3.8-flash-low`）已固定级别。可以同时传入相同的 `--effort low`；不同的级别会被拒绝，并提示改用系列名称。在 `reply`、`review` 或 `retry` 中只更改 `--effort`，会替换已保存 slug 的级别。
- **只指定 `--effort`** 时，它作用于 agy `settings.json` 中模型所属的系列。
- **没有级别的模型**会原样收到 `--effort`，并附上说明：agy 如何处理它尚未测试。

运行器在启动时或显式更改模型、推理级别时查询 `agy models`，超时为 15 秒。只传 `--model` 会清除之前的级别。后续轮次、批准操作和查看命令都会复用会话保存的模型信息。只指定系列时，运行器从本轮规划器的会话记录读取 agy 实际使用的 slug。若记录不可用，则显示系列名称。摘要、轮次记录和面板会分别标明配置中的系列和显式选择的级别。

若网络故障导致无法查询目录，运行器会跳过目录校验并说明原因。只指定级别时，运行器会读取 `settings.json`，也支持带 UTF-8 BOM 的文件。提示会区分模型缺失、模型未知和设置无法读取。五个级别名称仍会校验。

`DIFFTWICE_AGY_HOME` 指定插件读取 agy 设置和对话日志的目录（默认 `~/.gemini/antigravity-cli`）。它不会重定向 agy 本身：请设为 agy 实际使用的目录。登录仍使用你真实的 `HOME`。

### 选择 Codex 模型

运行器会根据你的模型缓存（`~/.codex/models_cache.json`）检查选择，以下情况会在启动前报错并列出可用选项：

- 模型不存在（可以填写 ID，例如 `gpt-6-astra`，或名称，例如 `GPT-6-Astra`）；
- 推理级别不存在；
- 模型不支持该级别，包括你设置中的默认级别。

没有缓存时跳过检查。轮次摘要中的 `Model:` 行和面板显示 Codex 为本轮记录的模型和推理级别。摘要中的“(config)”和面板中的“（来自配置）”表示该值是 `~/.codex/config.toml` 中的默认值。没有此标记时，该值是为会话选择的，或由 Codex 从别处读取，例如项目中的文件。`doctor` 会显示具体文件。

### Fast（仅 Codex）

没有单独的开关：Codex 从 `config.toml` 读取速度模式（`service_tier = "priority"`，模型目录中称为 Fast）。只有确定本轮使用 Fast 时，状态条、任务列表和面板（“模型：… · ⚡ Fast”）中才会出现 ⚡ 标记。“（来自配置）”表示配置中启用了 Fast，且目录表明该模型支持它；等 Codex 把本轮模式写入线程日志（`~/.codex/sessions/…/rollout-…-<线程>.jsonl` 中的 `thread_settings_applied` 记录）后，这个附注就会消失。如果日志显示为普通模式，⚡ 标记也会移除。Codex 0.160 会在每次恢复的一轮开始时写入该记录，但新线程的第一轮可能没有。agy 没有 Fast 模式。
