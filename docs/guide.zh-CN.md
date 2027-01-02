[← README](../README.zh-CN.md)

[面板](pane.zh-CN.md) · [验证](verification.zh-CN.md) · [引擎](engines.zh-CN.md) · [配置](configuration.zh-CN.md) · [安全](security.zh-CN.md) · [故障排查](troubleshooting.zh-CN.md) · [开发](development.zh-CN.md)

## 工作原理

```mermaid
flowchart LR
    you(["你"]) -->|"/difftwice:run code"| review["引擎审查：<br/>问题 C1…Cn"]
    review --> answer["Claude 逐条回应：<br/>已修复 · 有异议 · 需要你"]
    answer --> recheck{"引擎<br/>复核"}
    recheck -->|"需要下一轮"| answer
    recheck -->|"审查通过"| done(["完成：结果与报告"])
    recheck -->|"僵局或轮次用尽"| decide["由你裁决"]
    decide --> answer
```

流程由脚本而不是模型掌控：引擎的轮次、问题记录、快照和[停止规则](#停止策略scriptspolicymjs)。模型只负责判断。在 build 模式下角色互换：引擎编写，Claude 提出问题。

插件由两部分组成。**运行器**（`scripts/difftwice.mjs`）负责运行引擎的每一轮并记录每个会话，由 Claude 代你执行。Claude Code **模块**（`hooks/register.tsx`）负责绘制面板、状态条和通知，并添加循环钩子和提交保护钩子。

## 为什么需要它

第二个模型能发现第一个模型漏掉的问题。但要得到这份第二意见，通常得把改动复制到另一个聊天窗口，再把回答粘贴回来，还要自己充当裁判。DiffTwice 把整个循环放在 Claude Code 里完成：

- **不用复制粘贴。** Claude 把你的计划、改动或文件交给引擎（Codex 或 agy），拿回结构化的问题列表。
- **逐条跟踪问题。** Claude 可以修复问题、给出反对的依据，或交给你决定。报告也会列出尚未解决的问题。
- **你决定何时结束。** 如果双方没有分歧，但审查方不断发现新问题，你只需决定是否继续。有争议时才需要选择支持哪一方。结果与原始需求有出入时会单独询问。
- **用上第二份额度。** 在 build 模式下，引擎负责阅读代码、编写和测试，Claude 负责写规格和审查。繁重的工作消耗的是另一份订阅。

### 286 和 93 从何而来

数据来自作者自己的工作：2026 年 10 月 3 日至 12 月 24 日期间完成的全部 22 次 Codex 审查。如果 Claude 对某个问题答复 `fixed`，而 Codex 在下一次答复中仍将其保留为未解决，这次修复就计为退回。

<p align="center"><img src="../assets/fixes.zh.svg" alt="每行是一次审查，每个点是一次修复。93 次修复被退回，193 次被接受。" width="700"></p>

| 问题所指的文件 | 修复次数 | 退回次数 |
|---|---|---|
| 代码和脚本 | 136 | 50 |
| Markdown 和 HTML | 150 | 43 |
| **合计** | **286** | **93** |

Claude 尝试修复了 193 个问题。其中 126 个问题的首次修复就被 Codex 接受，另外 67 个被退回，有 17 个退回不止一次。22 次审查中有 14 次出现过退回。93 次退回中有 48 次集中在三次审查里。其余 19 次审查的 175 次修复中，有 45 次被退回。

各项中位数：3 轮；从开始到结束 30 分钟，含中途停顿；Codex 自身工作 11 分钟。每次审查 Codex 消耗 26.2 万个新输入和输出 token，另有 410 万个从缓存读取。Claude 的 token 不包括在内。

试运行未计入。另有一次审查在 16 轮后未获批准就结束，也未计入，其中 34 次修复有 24 次被退回。

要统计你自己的审查，请在本仓库的克隆中执行 `node scripts/count.mjs`。它读取你磁盘上的会话文件，输出三个数字。`node scripts/count.mjs 2026-12-25` 会排除从该日期起完成的审查。

### 被退回的修复真的有问题吗？

至少有三次确实如此。22 次审查中只有一次针对插件自身的代码，Codex 在其中退回了三次修复。12 月 29 日，Claude 还原了那次审查中的各个版本并在 Mac 上运行，Codex 重复运行后得到相同的结论。首次标记为 `fixed` 的版本通过了它自己的全部 27 个测试。

| 仍然存在的问题 | 首次修复后 | 再次修复后 |
|---|---|---|
| 一个进程在审查中崩溃，另外六个进程争抢它的位置，其中两个同时抢到 | 1000 次中有 80 到 120 次 | 从未出现 |
| 时间用尽后，Codex 启动的程序忽略停止信号，继续运行 | 每次都出现 | 从未出现 |
| 连续三轮没有进展，你裁定了最后一个问题，审查却仍在等你决定 | 每次都出现 | 从未出现 |

插件的测试现在覆盖了[进程崩溃](https://github.com/VScheglov/difftwice/blob/v0.25.1/tests/run.mjs#L1306-L1321)、[残留程序](https://github.com/VScheglov/difftwice/blob/v0.25.1/tests/run.mjs#L1284-L1304)和[最后的裁定](https://github.com/VScheglov/difftwice/blob/v0.25.1/tests/run.mjs#L1420-L1442)。还原的旧版本早于本仓库的公开历史。

其余 90 次退回来自其他项目，没有人复查过。也没有做过不带审查方的对照。因此这些数字说明发生了什么，并不说明审查方有多好。

## 一分钟上手

运行 `/difftwice demo`，从第 3 轮审查结束时开始体验。你可以选择 CSV 中的电话号码，也可以保留原来的号码，然后按 `3` 查看失败的检查如何在修复后通过。演示使用示例数据，不调用任何模型，也不会更改项目。用 `/difftwice doctor` 检查配置。

1. 在一个 git 仓库里做些改动，然后对 Claude Code 说：

   ```
   /difftwice:run code
   ```

   也可以直接说：“让 Codex 审查代码”。
2. Claude 会说明要交给引擎的内容，并在后台启动这一轮。`/difftwice` 打开实时面板。如果此窗口中仍打开着演示，面板会自动切换到这次审查。
3. 如果还需要下一轮审查，Claude 会逐条回应尚未解决的问题，再把答复发给引擎复核。双方僵持不下时，你会看到双方的意见和两个选项。
4. 报告会列出所做的改动、引擎撤回的意见，以及审查通过后仍未解决的 Medium 和 Low 级别问题。

还可以试试：

```
/difftwice:run plan     在写代码之前审查计划
/difftwice:run build    引擎在独立 worktree 中实现任务，Claude 审查
/difftwice:run audit    审计，输出发现报告
/difftwice:run code --engine agy    同样的审查，用 agy 代替 Codex
```

全部命令和选项见[使用](#使用)。

### 用小项目完成第一次审查

想体验真实审查，又不想发送自己的代码，可以使用 [examples/shipping](../examples/shipping)。它只有三个短文件，其中有一个测试没有发现的错误。

1. 复制文件。每次运行都会在主目录下新建一个文件夹，一旦出错就停止。请先读完全部三个文件，再继续下一步。

   ```bash
   dir=$(mktemp -d ~/difftwice-shipping.XXXXXX) && cd "$dir" &&
   from=https://raw.githubusercontent.com/VScheglov/difftwice/main/examples/shipping &&
   curl -fsSO --fail-early "$from/{README.md,shipping.js,shipping.test.js}" &&
   cat README.md shipping.js shipping.test.js
   ```

2. 创建仓库并运行测试，三项测试都会通过。先不要提交：代码审查针对未提交的更改和新文件。

   ```bash
   git init && node --test shipping.test.js
   ```

3. 在此文件夹中启动 Claude Code。**Install for you, in this repo only** 只在你选择它的那个文件夹中有效。如果当时是另一个文件夹，请在这里也安装一次。

   ```
   /plugin install difftwice --marketplace VScheglov/difftwice
   ```

   然后检查配置。

   ```
   /difftwice doctor
   ```

4. 开始审查。从这一步起，文件会发送给审查引擎的提供商，Claude 可能修改它们，双方都会消耗额度。

   ```
   /difftwice:run code
   ```

5. 打开 `/difftwice`，跟踪一个问题：失败的检查、Claude 的修复，以及同一检查的再次运行。
6. 通过审查后，看看 `/difftwice verify` 如何比对你准备提交的内容。暂存区为空时，它会如实说明。执行 `git add README.md shipping.js` 后，它会指出缺少的测试文件。再执行 `git add shipping.test.js`，内容就完全一致。修改任意文件，它会报告差异。不必真的提交。

<details>
<summary>代码中的问题</summary>

README 承诺折扣后满 50 美元免运费，但 `shipping.js` 用的是 `>` 而不是 `>=`。因此 `shippingFee(5000)` 和 `shippingFee(5200, 200)` 返回 500，而不是 0。`shippingFee(4999)` 和 `shippingFee(5001)` 的结果正确。

</details>

模型的描述可能不同，也可能多用一轮，或者没有发现这个问题。

## 功能一览

| | |
|---|---|
| **审查**计划、git 改动或任意文件，逐条协商 | [协商过程](#协商过程) |
| **Build**：引擎在独立的 worktree 和分支中实现 Claude 写的规格 | [build 模式](#build-模式引擎编写claude-审查) |
| **审计**：一次性报告，附带证据 | [audit 模式](#audit-模式) |
| **两个引擎**，Codex 或 agy，按会话选择 | [引擎差异](engines.zh-CN.md#引擎差异) |
| **实时面板**、输入框上方状态行、通知和声音 | [`/difftwice` 面板](pane.zh-CN.md#difftwice-面板与保护措施) |
| **长时间运行**：每轮可达数小时，中断后可恢复，多个任务排队 | [长时间运行、重试与并行任务](#长时间运行重试与并行任务) |
| **核对双方的说法**：你的要求、已批准的内容、引文、测试运行 | [验证与完整性检查](verification.zh-CN.md#验证与完整性检查) |
| 代码审查期间提供**提交保护**，最长持续到上次更新后的 12 小时 | [提交保护](pane.zh-CN.md#提交保护) |
| **三种界面语言**：英语、俄语、简体中文 | [语言](pane.zh-CN.md#语言) |

**令牌用量。** 在 `/difftwice` 中展开「详情」，可查看任务总用量和引擎每轮的用量。`227k 令牌 + 5.1M 缓存读取` 中，第一个数字是未命中缓存的输入令牌与输出令牌之和，第二个数字是从缓存读取的令牌数。继续同一对话时，本轮先前的尝试也计入用量。用 `retry --fresh` 放弃的尝试不计入用量。面板不计算费用。

Claude 的总量只统计任务等待 Claude 答复期间开始的回合，包括子代理的回合。任务连续 12 小时没有更新时，面板会将其视为非活跃任务，暂停计入新回合，直到任务恢复。编写规格和响应你的决定而开始的回合不计入总量。在计入的回合中提出的无关问题也会算在内。`≥` 表示统计不完整，例如多个任务同时等待 Claude 答复时。

## 使用

```
/difftwice:run plan                      审查 plan mode 或当前对话中的计划
/difftwice:run code                      审查未提交的改动（包括 untracked 文件）
/difftwice:run code --base main          审查从与 main 的 merge-base 起的整个分支
/difftwice:run file docs/spec.md         审查任意文件：测试用例、SQL、规格、配置
/difftwice:run build                     让引擎在独立 worktree 中实现任务
/difftwice:run audit                     一次性审计，输出发现报告
/difftwice:run code -- 检查迁移          `--` 后面的文字指定审查重点
/difftwice:run code --engine agy         开始会话时选择 agy
/difftwice:run status                    当前进度（压缩上下文后也适用）
/difftwice                                 # 打开实时面板
/difftwice verify                          # 将文件和提交与批准的版本比对
/difftwice demo                            # 体验内置示例
/difftwice doctor                          # 检查配置
```

也可以直接说：“让 Codex 审查代码”“让 agy 审查代码”“让 agy 实现”“用 agy 做审计”。

`"<base>/scripts/difftwice.mjs" doctor [--json]`（其中 `<base>` 为插件目录）执行十项本地检查，涵盖 Node、Git、通过 `ps` 读取进程标识、Codex、agy 设置、默认引擎、状态目录、Git 分支及更改、每轮时限和代理语言。退出码 0 表示成功或有一般警告，1 表示检查失败或缺少默认引擎，2 表示用法错误。Node 版本低于 22 时检查失败，无法启动新一轮。如果 Codex 报告尚未登录，默认引擎的检查会失败，可选引擎则只会发出警告。检查不会调用模型。

引擎检查会显示沙盒模式及其来源，超时检查会显示每轮时限及其来源。配置值无效或与 Codex 权限冲突会导致检查失败。未安装明确指定的引擎时检查失败，未安装可选引擎则标记为 `info`，不影响退出码。对于 agy，`doctor` 会离线检查推理强度及其与模型名中固定级别的冲突。

如果只安装了 agy 且你还没有选择引擎，Codex 会标记为 `info`，引擎检查会给出警告。`doctor` 返回 1，因为不指定引擎的 `start` 仍会返回 2。Claude 会先征得你的同意，再将代码发送给 Google。要直接选择 agy，请运行 `/difftwice:run code --engine agy`。如果两个引擎都没装，引擎一行会说明从哪里获取。

`doctor` 会显示模型、推理强度和各自的来源。默认引擎优先使用 `DIFFTWICE_*`，然后是[旧名称](configuration.zh-CN.md#环境变量)，最后是引擎自身的设置。对于 Codex，这也包括受信任项目中的 `.codex/config.toml`。如果默认引擎为 Codex 且缓存非空，环境变量指定的模型不在缓存中或推理强度不兼容都会导致检查失败。默认引擎为 agy 时，Codex 模型的问题只会触发警告。如果缓存中没有 `config.toml` 指定的模型，`doctor` 会提示无法验证该模型。你仍然可以使用自己的提供商启动回合。已登录但从未运行过的 Codex 还没有缓存。使用它自己的默认模型和推理强度时，这不影响审查，`doctor` 会说明这一点。当缓存非空时，通过 `--model` 或环境变量显式指定的模型必须在缓存中。`doctor` 不会运行 agy 来验证其模型。如果只有暂存区与 HEAD 不同，工作文件就没有可审查的更改。`doctor` 会说明如何审查暂存版本。如果没有未提交的更改，或者不在 Git 仓库中，它会指出这里可以审查什么：此分支的提交、README 或其他文件。

**谁来运行命令。** 你只需与 Claude 对话，Claude 通过运行器的子命令推进会话：`start`、`reply`、`review`、`retry`、`verify`、`finish`、`discard` 和 `status`。本文提到这些子命令时，都由 Claude 替你运行：直接提出要求即可，例如“重试中断的那一轮”或“完成 build”。

在源仓库或 build 的 worktree 中运行 `list` 即可找到对应的会话。如果有多个匹配项，请用 `--session <id>` 指定 `status`、`verify` 等命令要操作的会话。省略 `--session` 时，运行器会选用当前目录下唯一匹配的会话。如果 ID 为空或仅含空白字符，运行器会在查找会话前以退出码 2 退出。

在 `plan`、`code` 和 `file` 模式下，Claude 会通过 `--focus` 传递 `--` 后的文字。build 的重点请写进规格，audit 的重点请写进任务说明。这两种模式都会拒绝 `--focus`。

**引擎**在会话开始时用 `--engine codex|agy` 选择。省略时先取 `DIFFTWICE_ENGINE`，再默认为 `codex`。会话会固定使用所选引擎：`reply`、`review` 和 `retry` 都不能更换，要换引擎请新建会话。0.12.0 之前的会话没有引擎字段，仍按 Codex 会话处理。

**两个引擎的启动选项。** 所有模式都接受 `--engine`、`--language`、`--model`、`--effort` 和 `--timeout-min`（每轮时限，默认不限制）。审查和 build 还接受 `--max-rounds N`（默认 10）和 `--sandbox`（默认 `inherit`）。audit 只运行一轮，拒绝 `--max-rounds`，且 `--sandbox` 只接受 `read-only`。要更改沙箱模式，请启动新会话。`reply`、`review` 和 `retry` 可以更换模型、推理级别和时限。各引擎如何理解这些选项，见[引擎差异](engines.zh-CN.md#引擎差异)。

对于外部拉取请求或下载的文件，请使用 `--engine codex --untrusted`。审查方在空目录中启动，shell 只读。限制及下载的 `.git` 目录可能带来的风险见[安全](security.zh-CN.md)。如果代码审查前提示可能存在密钥，请检查列表。只有在文件可以安全发送时才授权使用 `--allow-secrets`。

`start` 会在创建会话前拒绝不适用的选项。`plan` 和 `file` 通过 `--subject` 接受一个或多个路径。`plan` 还允许用 `-` 从标准输入读取计划。`code` 审查当前分支上的改动，不接受 `--subject`。使用 `--base <ref>` 可纳入自当前分支与指定引用的共同祖先以来的提交。`build` 和 `audit` 只接受一个 `--subject`（路径或 `-`）。只有 `build` 接受 `--branch` 来命名新分支，此时 `--base` 指定起始提交。

## 协商过程

```
start ─► 引擎：问题 C1…Cn（符合 schema 的 JSON）
          │
          ▼
   Claude 逐项回复：fixed · disputed · needs-user
          │
reply ─► 引擎（同一会话，resume）：resolved · withdrawn · open + 反驳 · 新问题
          │
          ▼
   scripts/policy.mjs → continue · done · escalate（僵局 → 你来裁决）
```

- 每个问题的 ID 在整个会话中保持不变。引擎能看到 Claude 的回复和轮次之间的 diff。
- 如果审查方省略严重程度，问题会保留原来的级别。报告会记录每次变更。如果有问题从 Critical 或 High 降级后仍未关闭，最终摘要会特别提示。
- 在 plan、file、code 和 build 的审查中，收到 `revise` 后，需要审查者随后批准或由你裁决，才能进入 `DONE`。审查计划或文件时，如果没有待处理或搁置的问题，且还剩轮次，运行器会在下一轮请审查者批准，或为每项必须修改的内容列出问题，注明路径、行号和引文。如果审查者再次给出 `revise` 却未列出问题，运行器会交由你裁决。如果首次出现这种情况时已达到轮次上限，运行器会立即交由你裁决。
- 如果你裁定保留当前版本（`owner-decided`），该问题就会关闭，即使引擎不同意。
- 如果已达到轮次上限，而策略仍要求再审一轮，运行器会交由你裁决。
- Claude 不会提交任何改动。

## 停止策略（`scripts/policy.mjs`）

规则按从上到下的顺序检查，采用第一个匹配项：

1. Claude 将严重程度为 critical/high 的问题留给你（`needs-user`）→ 立即 **escalate**。
2. 引擎给出 `approve`，且没有未关闭的 critical/high 问题 → **done**。Medium/low 问题写入报告，其余待决策的问题交给你。
3. 引擎对同一问题两次拒绝异议 → **escalate**（僵局）。
4. 同一个问题经过至少三次修复仍未解决，**并且**连续两轮未关闭的问题数量没有减少 → **escalate**（停滞）。本条规则不计入已搁置的问题。
5. 其他情况 → **continue**。

作者答复 `fixed` 后，审查方明确将该问题保留为 `open`，就计为一次修复失败。每条答复只计一次，即使构建时 Claude 审查了两次。遗漏问题、提出异议、搁置问题、澄清轮次和 `retry` 均不改变计数。问题关闭、重新打开或由你裁决时，计数归零。对于审查中搁置的问题，Claude 解除搁置并答复审查方时会转达你的裁决。选择**再来 3 轮**只会重新开始比较未关闭的问题数量。

如果列出的问题都有争议或已搁置等你决定，就由你逐项裁决。其他情况下，即使轮次已经用完，Claude 也会先回答待处理的问题。记录这些答复不消耗轮次。如果 Claude 提请你裁决某个问题，请先回答，再决定是否继续整个审查。构建时 Claude 已经审查过，面板会直接询问你。

- **再来 3 轮**会发送已保存的答复（`reply`）或构建审查结果（`review`）。`--max-rounds` 取当前轮次加三。如果届时仍未结束，会再次询问你。构建中，仅提高上限无法解决僵局、搁置的问题或需求分歧。
- **按现状结束**明确授权 Claude 使用 `--as-is`，无需再次审查。选择前，Claude 会说明结果与需求的差距，以及谁在哪一轮指出了这一点。即使没有单独列为问题，按现状结束也表示你接受这一差距。报告会注明你已接受当前结果和范围，列出遗留问题和未经复查的修改。对于代码，`verify` 以你接受的文件为准，包括最后的修改。构建时直接使用 `finish`，提交说明会记录你的决定和遗留问题。

阈值由 `MAX_DISPUTES`、`MAX_FAILED_FIXES` 和 `STALL_ROUNDS` 常量定义。修改规则时，也请更新 `tests/run.mjs` 中的 `policy …` 测试。

## build 模式：引擎编写，Claude 审查

```
/difftwice:run build                     “交给 Codex……”“让 Codex 实现……”
/difftwice:run build --engine agy        “交给 agy……”“让 agy 实现……”
```

1. Claude 编写规格：目标、范围、约束、验收标准和验证方法。
2. 运行器从 HEAD 创建独立的 worktree 和 `difftwice/<id>` 分支。你的工作区不会被改动，引擎也看不到未提交的内容。
3. 引擎实现功能、运行测试，并报告做了什么、验证了什么、还有哪些不确定。
4. Claude 查看本轮 diff，亲自在 worktree 中运行测试，并提出 C1…Cn 等问题。引擎修复或提出异议。[停止策略](#停止策略scriptspolicymjs)与审查模式相同；僵局交给你裁决（也会显示在 `/difftwice` 面板中）。
5. 全部达成一致并经你同意后，`finish` 将改动提交到分支并删除 worktree；分支由你自己合并。Conventional Commits 格式的标题（`feat: …`、`fix(scope)!: …`）原样作为提交主题；其他标题会加上 `difftwice: ` 前缀，已有该前缀时不重复添加。提交正文注明完成实现的引擎以及 Claude 的审查。`discard` 会同时删除 worktree 和分支。

在记录审查、启动引擎的每一轮、完成或丢弃构建之前，运行器都会确认注册的 worktree 仍检出 build 分支，且分支指向预期的提交。如果任务排到执行名额后检查失败，请恢复预期的工作树和分支，再运行 `retry`。本轮停止或失败后，如果工作树与上次审查的快照一致，且没有待记录的已保存答复，你也可以按现状结束。若文件有差异，运行器会列出这些文件，供你选择 `retry`、`finish --unreviewed` 或 `discard`。对于已经完成或丢弃的 build，`discard` 会拒绝操作。

如果 build 分支已经指向其他提交，`finish`（包括 `--unreviewed`）和 `discard` 都会停止。在 build 的 worktree 中运行提示里的 `git log --oneline <base>..<branch>`，查看该分支上的提交。你可以手动完成该分支的工作。要继续使用运行器，请先用另一条分支保存当前提交，再在 build 的 worktree 中运行 `git reset --soft <base>`，然后重新执行原命令。软重置会保留暂存区和工作区里的内容。

未设置模式或权限配置时，Codex 构建会为自己的 worktree 请求 `workspace-write`。显式选择只读会阻止构建。摘要会列出被忽略、无法进入分支的文件。`finish` 将这些文件保存在会话目录中，例外情况见[验证](verification.zh-CN.md)。如果合并可能覆盖你工作副本中被忽略的文件，`finish` 会在提交前停止。

批准之后的改动会作为新一轮审查返回，见[验证与完整性检查](verification.zh-CN.md#验证与完整性检查)。给 Claude 的说明在 `references/build.md` 中。

### 一次真实的构建：插件开发自己

[0.24.0](../CHANGELOG.md) 新增的“将提交与批准的版本比对”就是这样做出来的。Claude 编写规格，Codex 负责实现，每一轮都由 Claude 审查。

| 轮次 | Codex 用时 | Claude 的审查 |
|---|---|---|
| 1 | 30 分钟 | 8 个问题，其中 1 个为 High |
| 2 | 28 分钟 | 8 个全部关闭，新增 3 个 |
| 3 | 24 分钟 | 全部关闭，批准 |

**那个 High 级别的问题是 Claude 自己的错。** 它在规格里要求比对批准之后的每一次提交。Codex 照做了，测试也通过了。审查时，Claude 试了日常的 Git 操作：合并、变基、修改上一次提交的说明。每次插件都会误报，因为分支上本来就有这些已批准文件的旧版本。

Claude 写下复现方法，并提出另一条规则：只看每次 `git commit` 本身改了什么。Codex 在第 2 轮修复了问题，还自己找出了更多情况，例如在同一秒内切换分支。Claude 认为其中一处做法比自己的方案更好，重新检查了所有情况，然后关闭了问题。现在这些情况都有[测试](../tests/commits.mjs)覆盖。

批准的文件与[这次提交](https://github.com/VScheglov/difftwice/commit/c934b86bf35c60de9db72b4b48c4dca62bc1d917)完全一致。

**没有发现的问题。** 验证标签一直是 `partial`，因为命令日志无法确认每一项检查。发布之后，Codex 的一次独立审计发现，只暂存了部分已批准的文件时，面板仍显示“可以提交”。0.24.1 已修复。

## audit 模式

```
/difftwice:run audit                     “用 Codex 做审计……”“让 Codex 检查……并给出报告”
/difftwice:run audit --engine agy        “用 agy 做审计……”
```

这是一次性报告，不进行协商：审计代码、数据、参考文档或策略，而 Claude 不必花 token 逐条回复发现。如果 Claude 不能自行修改被检查的对象，例如只有经你批准才能修改的参考文档，审查模式就不合适：几乎每个发现都要交给你。build 模式要求引擎做出修改。审计只要求提供报告。

1. Claude 编写任务：检查什么、回答什么问题、范围、哪些内容算发现，以及哪些内容放入备注（评分、表格）。
2. 引擎在项目目录中（使用 `--untrusted` 时在项目外）以 `read-only` 模式工作。运行器会拒绝其他 `--sandbox` 值。Codex 应用只读 shell 沙箱。agy 会拒绝 `write_file`，但 shell 命令仍可写入。运行器在本轮结束后检查文件，对改动发出警告并保留现场。agy 1.5.10 在此模式下调用 MCP 工具需要 Antigravity 授权。未授权的调用会被拒绝，审计可能因此得不到可用答复。提示词禁止通过已授权的工具写入。参见[安全](security.zh-CN.md#安全)。
3. 只执行一轮。输出包括结论、A1…An 等发现（严重程度、位置、证据、建议、置信度），以及检查过和未检查的内容。Claude 的摘要中每个发现占一行，其余内容保存在会话的 `report.md` 中。
4. 无需回复：audit 模式不接受 `reply` 和 `review`。如需换个角度，请用更明确的任务新建审计。发现仍只是引擎的判断：采用某个发现前，Claude 会先核实，或告诉你它尚未核实。

排队、`/difftwice` 面板（显示结论和发现）、每轮时限以及 `retry`，都与其他模式相同。

## 长时间运行、重试与并行任务

**时间。** Claude 在后台运行 `start`、`reply`、`review` 和 `retry`。在终端、桌面应用和 VS Code 中，这些命令没有时间限制。在[无人值守会话](configuration.zh-CN.md#无人值守会话)（`claude -p`、Agent SDK、CI 和云端）中，命令最多运行两小时，除非通过 `BASH_MAX_TIMEOUT_MS` 提高上限。除非传入 `--timeout-min N`，运行器本身不限制每轮时间。使用 `retry --timeout-min 0`（或 `reply`、`review`）可取消旧时限。

**中断的一轮。** 如果引擎尚未确认收到本轮提示，`retry` 会重新发送完整提示及反馈，并尽量沿用原对话。确认送达后，运行器会用简短提示继续本轮。agy 的 `init` 事件提供对话 ID。运行器收到 `user_input` 或后续步骤时才确认提示已送达。恢复代码审查时，批准仍针对最初提交的快照。Codex 可以读取 `~/.codex/sessions` 下的 `.jsonl` 或 `.jsonl.zst` 线程日志。agy 使用 `--conversation` 恢复有 `.db` 文件的对话。如果对话丢失，或你选择 `retry --fresh`，运行器会新建对话。从第二轮起，它会恢复原始任务、问题记录和本轮反馈。已经写入磁盘的文件会保留。

如果本轮失败、停止、在排队时被取消或因运行器退出而中断，请查看 `status`。只要已完成至少一轮且显示**按现状结束**选项，你就可以让 Claude 接受当前结果。之前的答复仍然有效，报告会列出未经复查的修改。对于代码审查，请先查看本次尝试期间发生变化的文件。若已保存构建答复，`retry` 会记录该答复，无需再付费运行一轮。

**同时处理多个任务。** 可以同时委派多个任务：每个 build 都有独立的 worktree 和分支。同一台机器最多同时运行十轮引擎任务（`DIFFTWICE_MAX_PARALLEL`），其余任务按顺序在队列中等待（阶段为 `queued`），有空位时自动启动。每个正在运行的一轮都会启动其引擎配置中的所有 MCP 服务器，因此没有队列时，十个任务就可能产生数百个进程。只有引擎工作时才占用名额，Claude 审查期间不占用。在无人值守会话中，排队时间计入后台命令的时限。
