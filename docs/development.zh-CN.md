[← README](../README.zh-CN.md)

[使用指南](guide.zh-CN.md) · [面板](pane.zh-CN.md) · [验证](verification.zh-CN.md) · [引擎](engines.zh-CN.md) · [配置](configuration.zh-CN.md) · [安全](security.zh-CN.md) · [故障排查](troubleshooting.zh-CN.md)

## 文件布局

| 路径 | 内容 |
|---|---|
| `.claude-plugin/` | `plugin.json` 是插件清单；`marketplace.json` 是只包含本插件的市场，用于安装 |
| `skills/run/SKILL.md`、`references/protocol.md`、`references/build.md` | 给 Claude 的指令 |
| `README.md`、`README.ru.md`、`README.zh-CN.md`、`docs/` | 英语、俄语和简体中文文档 |
| `scripts/difftwice.mjs` | 运行器：调用引擎、问题记录、快照和输出 |
| `scripts/answers.mjs` | 读取 Claude 的纯文本或 JSON 格式的回复和审查意见，输出纯文本模板 |
| `scripts/codex.mjs`、`scripts/changes.mjs`、`scripts/ignored.mjs`、`scripts/secrets.mjs` | Codex 设置、审查期间的改动、忽略的文件和密钥检查 |
| `scripts/count.mjs` | 统计你已完成审查中的修复和退回次数 |
| `scripts/duet.mjs` | 将 0.25.0 之前打印的命令转交给 `difftwice.mjs` |
| `scripts/policy.mjs` | **你的**停止策略 `decideNextStep` |
| `prompts/`、`schemas/` | 引擎的提示词和回复的 JSON schema |
| `hooks/register.tsx`、`types/index.d.ts` | 模块：面板、状态条、页脚、通知、声音、循环提醒、提交保护和上下文摘要 |
| `hooks/locales/en.ts`、`hooks/locales/ru.ts`、`hooks/locales/zh.ts` | 界面和会话消息的翻译；英语表定义键的集合 |
| `sounds/` | 没有 Claude 应用时使用的备用声音；运行 `node sounds/make.mjs` 可重新合成 |
| `assets/` | README 用的图片；`assets/capture/review.mjs` 重新绘制 README 动画，`assets/capture/pane.mjs` 重新绘制面板图像，两者都基于脚本化的演示审查。`assets/capture/fixes.mjs` 绘制使用指南中的图表 |
| `examples/shipping/` | [指南](guide.zh-CN.md#用小项目完成第一次审查)中的练习项目，其中的错误是有意保留的。`tests/example.mjs` 会在副本上按指南逐步执行 |
| `tests/` | `run.mjs`：运行器和策略；`mod.mjs`：在模拟的 Claude Code 插件运行环境中测试模块；`pane.test.tsx`：通过 Claude Code 自带的插件测试工具渲染面板 |
| `~/.local/state/difftwice/<id>/` | 会话：`state.json`、各轮提示词和回复、`report.md`、存放 `finish` 所保留的被忽略文件的 `ignored/`，有用量数据时还包括记录 Claude 各轮计数的 `claude-usage.json` |
| `refs/difftwice/<id>/` | 在受审查的 Git 仓库中，这些引用保留 code 和 build 已记录轮次及待完成尝试的快照树 |

新会话目录仅供所有者访问（权限为 `0700`）。读取旧目录时，运行器会尝试移除组用户和其他用户的权限，并保留对所有者已有的更严格限制。完成 build 或通过 `discard` 丢弃会话时，会删除该会话的快照引用。在仓库中运行 `start` 时，如果当前存储目录下的某个会话文件夹已不存在，或会话空闲且状态已满 30 天未更新，运行器会清理对应的引用。其他存储目录各自管理其引用。如果所需的快照树已被 Git 回收，请用 `reply` 重新审查当前内容，在 build 中则用 `review`。如果中断的代码审查丢失了该轮待处理的快照，请用 `retry --fresh` 重新提交当前文件。

要重新打开引擎的对话，Codex 使用 `codex resume <thread id>`，agy 使用 `agy --conversation <conversation id>`；ID 见报告。每轮规范化后的事件保存在 `round-N.events.jsonl`（用于验证和面板），agy 的原始输出保存在 `round-N.agy.jsonl`。两个引擎解析后的回复都沿用兼容名称 `round-N.codex.json`。旧会话没有新增字段也能继续使用。审查期间的改动保存在 `round-N.changes.patch` 中，重试时的改动另存为单独的补丁。

## 开发

Claude Code 会自动加载 `~/.claude/skills/difftwice` 中的克隆，无需安装。Claude Code 用 `<名称>@<来源>` 表示插件：从本仓库的市场安装时为 `difftwice@difftwice`，作为 `~/.claude/skills` 中的克隆时为 `difftwice@skills-dir`。修改会在新会话中生效。此时不要再从市场安装同一个插件：已安装的插件会覆盖同名的 skills-dir 插件，克隆随后会显示为“Not loaded”。

[面板指南](pane.zh-CN.md)中的面板图像是生成的，不是截图：`ESBUILD="$(npm root -g)/esbuild" node assets/capture/pane.mjs` 通过真实的运行器执行一次脚本化的演示审查，并用真实的面板代码重新绘制 `assets/pane*.svg`。`assets/capture/review.mjs` 以同样的方式绘制 README 动画：两个智能体都按脚本运行，但代码、测试和 Git 都是真实的。如果插件的回答与说明文字不符，脚本会停止。

## 测试

```bash
node tests/run.mjs
node tests/mod.mjs
claude plugin test .
claude plugin validate . --strict
claude plugin validate .claude-plugin/marketplace.json --strict
```

在插件目录中运行。GitHub Actions（`.github/workflows/tests.yml`）也会在 Linux 上运行这五条命令。每次发布前，作者会在 macOS 上运行它们。

`run.mjs` 使用模拟 Codex（`tests/fake-codex.mjs`）测试运行器：问题记录、争议、升级处理、`retry`、`resume` 时的 read-only、轮次之间的 diff，以及策略的英语原因消息。它还会运行验证测试、兼容性测试，以及基于模拟 agy 的 agy 测试（`tests/agy.mjs`）；agy 测试也可以用 `node tests/agy.mjs` 单独运行，既不需要真实的 agy，也不需要网络。

用 `node tests/safeguards.mjs` 可以单独测试 Codex 设置、审查期间的改动、忽略的文件和密钥检查。

`mod.mjs` 转译真实的 `hooks/register.tsx` 及其本地静态导入，然后在模拟的 Claude Code 插件运行环境（`tests/mod-engine.mjs`）中运行其钩子。会话由 `difftwice.mjs` 使用同一个模拟 Codex 创建。测试覆盖面板、状态条、页脚、通知、声音、循环提醒、提交保护和上下文摘要，包括默认英语、显式选择的俄语和中文、`auto` 中的 locale 优先级、macOS 首选语言回退和读取失败时使用英语、会话消息和决定的翻译，以及三张语言表的键是否一致。转译需要 esbuild（全局 `tsx` 内附的版本也可以）或 `typescript`；可通过 `ESBUILD` 或 `TYPESCRIPT` 指定路径。模拟环境能发现逻辑错误，但发现不了对插件 API 的误解：新增 API 调用时，请对照 `claude-code.d.ts` 并运行 `claude plugin validate`。这一思路来自 plan-progress（[zycck/claude-mods](https://github.com/zycck/claude-mods)）。

`tests/pane.test.tsx` 通过 Claude Code 自带的插件测试工具（`claude plugin test`），在 terminal、desktop 和 mobile 三种界面上以英语、俄语和简体中文渲染面板。每种界面的组件表都会校验渲染树，这是模拟环境做不到的。审查会话保存在测试内存中。测试检查长标题和“其他会话的审查”标记是否完整可见、问题能否展开，以及引擎的消息是否按 Markdown 渲染；44 列的窄布局还会检查双倍宽度的中文字符能否正确换行。

## 致谢

审查提示词和回复结构借鉴了 [openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc) 的对抗式审查：问题的认定标准、“能否发布”式的总结，以及 severity、title、body、recommendation 和 confidence 字段。两者都已针对多轮审查重写。Copyright 2026 OpenAI，[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)。

## 许可证

MIT，见 [LICENSE](../LICENSE)。
