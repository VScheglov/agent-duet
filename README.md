<p align="center"><img src="assets/banner.svg" alt="agent-duet: a second model checks Claude's work, issue by issue" width="830"></p>

<p align="center">
  <b>Have Codex or agy review, build and audit alongside Claude.</b><br>
  The two settle each issue between themselves. You step in only for what they cannot settle.
</p>

<p align="center">
  <a href="https://github.com/VScheglov/agent-duet/actions/workflows/tests.yml"><img src="https://github.com/VScheglov/agent-duet/actions/workflows/tests.yml/badge.svg?branch=main" alt="tests"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FVScheglov%2Fagent-duet%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=1f6feb" alt="version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey.svg" alt="macOS and Linux">
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#first-run-in-a-minute">First run</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#why-you-can-trust-the-result">Trust</a> ·
  <a href="#reference">Reference</a>
</p>

<p align="center"><b>English</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/duet-pane.svg" alt="The /duet pane in three moments: Codex is reviewing a diff; three issues wait for Claude; one deadlock waits for your decision with two buttons" width="830"></p>

<p align="center"><sub>A demo review in the <code>/duet</code> pane: Codex finds three issues, Claude fixes two and disputes one, and the deadlock comes to you.<br>Drawn by the plugin's own pane code from a scripted session; <a href="assets/capture/pane.mjs">see how</a>.</sub></p>

## Why

Another model catches what the first one missed. Getting that second opinion usually means copying a diff into another chat, pasting the answer back, and refereeing the argument yourself. agent-duet runs the whole loop inside Claude Code:

- **No copy-paste.** Claude hands your plan, diff or files to the delegate (Codex or agy) and gets structured issues back.
- **Every issue ends in a verdict.** Claude fixes it, disputes it with evidence, or parks it for you, and the delegate checks the answer. Nothing is dropped silently.
- **You decide only what they cannot.** A deadlock, a stalled loop, a decision that is yours to make, a narrowed request or the round limit comes to you with both positions side by side.
- **A second allowance.** In build mode the delegate explores, codes and tests, while Claude writes the specification and reviews. The heavy work runs on the other subscription.

## Install

In Claude Code:

```
/plugin install agent-duet --marketplace VScheglov/agent-duet
```

Or from a shell:

```bash
claude plugin install agent-duet --marketplace VScheglov/agent-duet
```

You need Claude Code 2.1.300 or newer, Node.js 22 or newer, git, and one signed-in engine: [Codex CLI](https://github.com/openai/codex) or agy (Antigravity CLI). It runs on macOS and Linux.

A delegate turn can take hours, so [allow 12-hour background commands](#allow-12-hour-background-commands-recommended) with one setting. Other ways to install and the platform notes are in [Installation details](#installation-details). Coming from codex-duet? [Everything carries over](#upgrading-from-codex-duet).

## First run in a minute

Try the built-in review with `/duet demo`. Choose between two phone numbers without a second account, tokens or project changes. Run `/duet doctor` to check your setup.

1. Change something in a git repository, then tell Claude Code:

   ```
   /agent-duet code
   ```

   Plain language works too: “have Codex review this”.
2. Claude says what goes to the delegate and starts the round in the background. `/duet` opens the live pane.
3. When the round ends, Claude answers every issue and sends the answers back. This repeats until the two agree. A deadlock comes to you with both positions and two buttons.
4. You get the outcome: what changed, what the delegate conceded, what stays open, and a report file.

More to try:

```
/agent-duet plan     review the plan before any code is written
/agent-duet build    the delegate implements a task in its own worktree, Claude reviews
/agent-duet audit    a read-only audit with a report of findings
/agent-duet code --engine agy    the same with agy instead of Codex
```

Every command and option is in [Usage](#usage).

## What you get

| | |
|---|---|
| **Review** of a plan, your git changes or any files, negotiated issue by issue | [How negotiation works](#how-negotiation-works) |
| **Build**: the delegate implements Claude's specification in its own worktree and branch | [Build mode](#build-mode-the-delegate-writes-claude-reviews) |
| **Audit**: a one-off read-only report with evidence | [Audit mode](#audit-mode-the-delegate-checks-without-changing-anything) |
| **Two engines**, Codex or agy, chosen per session | [Engine differences](#engine-differences) |
| **A live pane**, a line above the prompt, notifications and sounds | [The `/duet` pane](#the-duet-pane-and-safeguards) |
| **Long turns**: hours per round, resume after an interruption, several tasks in a queue | [Long turns, retries and parallel tasks](#long-turns-retries-and-parallel-tasks) |
| **Checks on what both sides claim**: your request, the approved content, quotes, test runs | [Verification and integrity checks](#verification-and-integrity-checks) |
| **A commit guard** that keeps Claude from committing in the middle of a review | [Git write guard](#git-write-guard) |
| **Three interface languages**: English, Russian, Simplified Chinese | [Language](#language) |

## How it works

```mermaid
flowchart LR
    you(["You"]) -->|"/agent-duet code"| review["Delegate reviews:<br/>issues C1…Cn"]
    review --> answer["Claude answers each issue:<br/>fixed · disputed · needs you"]
    answer --> recheck{"Delegate<br/>re-checks"}
    recheck -->|"still open"| answer
    recheck -->|"all settled"| done(["Done: outcome and report"])
    recheck -->|"deadlock or round limit"| decide["You decide"]
    decide --> answer
```

A script, not a model, owns the mechanics: the delegate's turns, the issue ledger, the snapshots and the [stop rules](#stop-policy-scriptspolicymjs). The models supply the judgment. In build mode the roles swap: the delegate writes, Claude raises the issues.

## Why you can trust the result

- **Approval is tied to content.** An approval names the exact tree the delegate saw. `finish` and `verify` catch anything that changed afterwards, including what a commit hook rewrote.
- **Claims are checked, not believed.** The runner compares the tests a delegate says it ran with the commands it actually ran, and checks every quoted line against the reviewed files.
- **Your words stay the reference.** Your request travels verbatim, and both sides must say whether the work still delivers it. A narrowed request comes to you.
- **It says what it does not enforce.** agy has no enforced read-only mode, MCP tools are limited by the prompt alone, and the commit guard is not a sandbox. [Security](#security) lists every such limit.
- **Tested and audited.** More than 780 automated tests run on macOS and Linux on every push. The plugin is built with itself: Codex implements, Claude reviews. Before 0.14 the whole plugin was audited independently by Codex and by agy, and 0.14 fixes what they found in retries, approvals, the agy engine, the commit guard and the receipts. See the [changelog](CHANGELOG.md).
- **The plugin itself sends nothing anywhere.** It makes no network calls of its own and has no telemetry. It starts the engine CLIs you already use, so your code and prompts reach the model provider you chose through its CLI, the same way as when you run that CLI yourself. Sessions stay as plain files under `~/.local/state/agent-duet`.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Reference

The plugin has two parts. The **runner** (`scripts/duet.mjs`) runs the delegate's turns and keeps each session's record; Claude runs it for you. A Claude Code **module** (`hooks/register.tsx`) draws the pane, the status band and the notifications, and adds the loop and commit hooks.

- Setup: [Installation details](#installation-details) · [Language](#language) · [Environment variables](#environment-variables) · [Upgrading from codex-duet](#upgrading-from-codex-duet) · [Disable or uninstall](#disable-or-uninstall)
- Working with it: [Usage](#usage) · [How negotiation works](#how-negotiation-works) · [Stop policy](#stop-policy-scriptspolicymjs) · [Build mode](#build-mode-the-delegate-writes-claude-reviews) · [Audit mode](#audit-mode-the-delegate-checks-without-changing-anything) · [Long turns, retries and parallel tasks](#long-turns-retries-and-parallel-tasks)
- What it checks and shows: [Verification and integrity checks](#verification-and-integrity-checks) · [The `/duet` pane and safeguards](#the-duet-pane-and-safeguards) · [Engine differences](#engine-differences) · [Security](#security)
- When something goes wrong: [Troubleshooting](#troubleshooting)
- For contributors: [File layout](#file-layout) · [Development](#development) · [Tests](#tests)

## Installation details

### Requirements

- Claude Code 2.1.300 or newer.
- An installed, signed-in engine: [Codex CLI](https://github.com/openai/codex) with `codex` on your `PATH`, or agy (Antigravity CLI, tested with 1.5.10) with `agy` on your `PATH`. To use another binary, set `AGENT_DUET_CODEX_BIN` or `AGENT_DUET_AGY_BIN`.
- Node.js 22 or newer: the runner is a Node script.
- git, for the code and build modes.

### Supported platforms

| Platform | Support |
|---|---|
| macOS | Everything |
| Linux | Everything except sound: Claude Code has no audio player on Linux, but notifications and the status band work. If a runner was killed with `kill -9` or the machine crashed, delete its leftover session lock yourself: the `stale lock` error names the file. (On macOS the kernel releases that lock automatically, `O_EXLOCK`.) |
| Windows | Not supported: the runner and the module call `kill`, `tail`, `head`, `grep` and `diff`. WSL should behave like Linux but has not been tested |

If your organization manages Claude Code through managed settings, the `Stop` hook does not run for plugins you installed yourself, so the module cannot bring Claude back to the loop after its turn ends (see [Keeping the loop going](#keeping-the-loop-going)). Everything else works.

### Installing

`/plugin install` asks `Add marketplace?`: answer `y` and choose a scope. User scope makes the plugin available in every project.

In the Claude app, where `/plugin` is not available: click **+** next to the input, then **Plugins**, **Add marketplace** with `VScheglov/agent-duet`, and **Add plugin**.

If `/agent-duet` and `/duet` do not appear after installation, open a new session or run `/reload-plugins`. The skill's full command name is `/agent-duet:agent-duet`; the short `/agent-duet` works as long as no other command has taken that name.

### Allow 12-hour background commands (recommended)

A delegate turn can run for hours, so Claude runs it as a background command with `timeout: 43200000` (12 hours). Without configuration, Claude Code caps background commands at 2 hours and interrupts longer turns; you can then ask Claude to `retry`, which resumes the same delegate conversation when it can. To raise the cap, add this to `~/.claude/settings.json`:

```json
{ "env": { "BASH_MAX_TIMEOUT_MS": "43200000" } }
```

The setting applies to sessions opened after the change. It also raises the longest allowed foreground timeout to 12 hours.

## Usage

```
/agent-duet plan                      review the plan from plan mode or the conversation
/agent-duet code                      review uncommitted changes, including untracked files
/agent-duet code --base main          review the whole branch since its merge-base with main
/agent-duet file docs/spec.md         review any files: test cases, SQL, specs, configuration
/agent-duet build                     have the delegate implement a task in its own worktree
/agent-duet audit                     one-off read-only audit with a report of findings
/agent-duet code -- check migrations  text after `--` sets the review focus
/agent-duet code --engine agy         choose agy when starting a session
/agent-duet status                    current progress, also after context compaction
/duet                                 open the live pane
```

You can also ask in plain language: “have Codex review this”, “have agy review this”, “delegate to agy”, or “audit this with agy”.

`node scripts/duet.mjs doctor [--json]` checks Node, Git, Codex and its model cache, agy settings, the default engine, state directory, Git branch and changes, background timeout and delegate language without calling a model. Exit codes: 0 for success or warnings, 1 for a failed check, 2 for invalid usage.

**Who runs what.** You talk to Claude, and Claude drives each session through the runner's subcommands: `start`, `reply`, `review`, `retry`, `verify`, `finish`, `discard` and `status`. Where this README mentions one of them, Claude runs it for you: just ask, for example “retry the interrupted turn” or “finish the build”.

Run `list` from the source repository or the build worktree to find a build. If several sessions match, choose one with `--session <id>` for `status`, `verify` or another session command. Omit `--session` to use the only match for the current directory. If the ID is empty or contains only whitespace, the runner exits with code 2 before looking up a session.

In `plan`, `code` and `file`, Claude passes the text after `--` as `--focus`. For a build, put the focus in the specification. For an audit, put it in the task. Both modes refuse `--focus`.

**Engine.** It is chosen when a session starts, with `--engine codex|agy`. Without the option, `AGENT_DUET_ENGINE` applies, then `codex`. A session keeps its engine: `reply`, `review` and `retry` cannot change it, so start a new session to use the other one. Sessions from before 0.12.0 have no engine field and stay Codex sessions.

**Start options for both engines.** Every mode accepts `--engine`, `--language`, `--model`, `--effort` and `--timeout-min` (per turn, unlimited by default). Reviews and builds also accept `--max-rounds N` (default 10) and `--sandbox` (default `inherit`). An audit takes one turn, rejects `--max-rounds` and allows only `read-only` for `--sandbox`. To change the sandbox mode, start a new session. Model, effort and timeout can change on `reply`, `review` or `retry`. How each engine reads them is in [Engine differences](#engine-differences).

`start` rejects options the mode cannot use before creating a session. `plan` and `file` take one or more `--subject` paths. `plan` also accepts `-` for stdin. `code` reviews changes on the current branch without `--subject`. Use `--base <ref>` to include commits since the merge-base with that ref. `build` and `audit` take one `--subject` (path or `-`). Only `build` takes `--branch` to name its new branch, and `--base` sets its starting commit.

## How negotiation works

```
start ─► delegate: issues C1…Cn (JSON matching the schema)
          │
          ▼
   Claude answers each issue:  fixed · disputed · needs-user
          │
reply ─► delegate (same session, resume): resolved · withdrawn · open + counterargument · new issues
          │
          ▼
   scripts/policy.mjs → continue · done · escalate (deadlock → you)
```

- Each issue keeps its ID for the whole session. The delegate sees Claude's answers and the diff between rounds.
- In plan, file, code and build reviews, a `revise` verdict requires a later approval or your decision before `DONE`. In a plan or file review, if no issue is open or parked and a round remains, the runner uses that round to ask the reviewer to approve or give each required change with its path, line and quote. If the reviewer again returns an empty `revise`, the runner escalates to you. If the first empty `revise` comes at the round limit, it escalates immediately.
- If you rule for the current version (`owner-decided`), the issue closes even if the delegate disagrees.
- If the policy calls for another round at the round limit, the runner escalates to you.
- Claude never commits anything.

## Stop policy (`scripts/policy.mjs`)

Rules are checked from top to bottom; the first match wins:

1. Claude parked a critical/high issue (`needs-user`) → **escalate** immediately.
2. The delegate says `approve` and no critical/high issues remain open → **done**. Medium/low issues go into the report; other parked decisions come to you.
3. The delegate rejected disputes on the same issue twice → **escalate** (deadlock).
4. The number of open issues did not decrease for two consecutive rounds → **escalate** (stall).
5. Otherwise → **continue**.

The thresholds are the `MAX_DISPUTES` and `STALL_ROUNDS` constants. If you change the rules, update the `policy …` tests in `tests/run.mjs` too.

## Build mode: the delegate writes, Claude reviews

```
/agent-duet build                     “delegate to Codex …”, “have Codex implement …”
/agent-duet build --engine agy        “delegate to agy …”, “have agy implement …”
```

1. Claude writes a specification: goal, scope, constraints, acceptance criteria and how to test.
2. The runner creates an `agent-duet/<id>` branch in a separate worktree from HEAD. Your working tree is untouched, and the delegate does not see uncommitted changes.
3. The delegate implements, runs tests, and reports what it did, what it checked and what remains uncertain.
4. Claude reviews the round's diff, runs the tests in the worktree itself, and raises issues C1…Cn. The delegate fixes or disputes them. The [stop policy](#stop-policy-scriptspolicymjs) is the same as in a review; deadlocks come to you (and to the `/duet` pane).
5. When everything is agreed and you approve, `finish` commits the work on the branch and removes the worktree; you merge the branch yourself. A title in Conventional Commits form (`feat: …`, `fix(scope)!: …`) becomes the commit subject as written; any other title gets the `agent-duet: ` prefix unless it already has it. The commit body names the engine that implemented the work and credits Claude's review. `discard` deletes both the worktree and the branch.

The runner checks that the registered worktree is on the build branch at the expected commit before recording a review, starting a delegate turn, finishing or discarding. If this check fails after the turn gets its queue slot, restore the checkout and run `retry`. After a stopped or failed turn exits, you can choose `discard` or `finish --unreviewed`. Discard refuses finished and previously discarded builds.

If the build branch has moved, `finish` (including `--unreviewed`) and `discard` stop. In the build worktree, inspect the commits with the printed `git log --oneline <base>..<branch>` command. You can finish the branch by hand. To continue with the runner, save the current tip on another branch, run `git reset --soft <base>` in the build worktree, and rerun the original command. The soft reset preserves the index and working files.

Changes made after approval come back as a new review round; see [Verification and integrity checks](#verification-and-integrity-checks). Instructions for Claude are in `references/build.md`.

## Audit mode: the delegate checks without changing anything

```
/agent-duet audit                     “audit this with Codex …”, “have Codex check … and report back”
/agent-duet audit --engine agy        “audit this with agy …”
```

A one-off report without negotiation: audit code, data, a reference document or a policy, without Claude spending tokens on answering every finding. Review mode fits poorly when Claude may not change the subject on its own, such as a reference document that changes only with your approval: almost every finding would come back to you. Build mode does not fit either, because an audit must not change anything.

1. Claude writes the task: what to examine, which question to answer, the scope, what counts as a finding, and what goes into the notes (a ranking or a table).
2. The delegate works in the project directory in `read-only` mode. The runner refuses other `--sandbox` values. Codex applies its read-only shell sandbox. agy denies `write_file`, and its shell commands can still write. The runner checks files after the turn and warns about changes without undoing them. In agy 1.5.10, MCP calls need an Antigravity grant in this mode. An ungranted call is denied and can leave the audit without a usable answer. The prompt forbids writes through granted tools. See [Security](#security).
3. One turn produces a summary, findings A1…An (severity, location, evidence, recommendation, confidence), and what was and was not checked. Claude's summary gives one line per finding; everything else is in the session's `report.md`.
4. There is nothing to answer: `reply` and `review` refuse an audit. For another angle, start a new audit with a sharper task. Findings remain the delegate's claims: before relying on one, Claude checks it or tells you it is unverified.

The queue, the `/duet` pane (summary and findings), 12-hour turns and `retry` work as in the other modes.

## Long turns, retries and parallel tasks

**Timing.** Delegate turns take long, builds above all, so Claude runs `start`, `reply`, `review` and `retry` in the background with `timeout: 43200000` (12 hours). Claude Code caps background commands at `max(2 hours, BASH_MAX_TIMEOUT_MS)` and silently cuts any longer timeout to that cap; [Installation](#allow-12-hour-background-commands-recommended) shows how to raise it to 12 hours. Without an explicit `timeout`, a foreground command lasts 2 minutes and a background one 30 minutes. The runner itself sets no limit per turn unless you pass `--timeout-min N`. Sessions started before 0.6.0 keep their old 60-minute limit; remove it with `retry --timeout-min 0` (or with `reply`/`review`).

**Interrupted turns.** In any round, `retry` sends the full prompt and feedback again if the delegate never acknowledged them. It uses the existing conversation when available. Once delivery is confirmed, a short prompt continues the interrupted turn. For agy, `init` identifies the conversation. A `user_input` step or a later step confirms delivery. A resumed code review still covers its original snapshot. Codex can use a `.jsonl` or `.jsonl.zst` thread log in `~/.codex/sessions`. agy uses `--conversation` with its saved `.db`. If the conversation is missing, or you choose `retry --fresh`, the runner opens a new one and restores the task, issue ledger and current feedback for later rounds. Files already written stay on disk.

**Several tasks at once.** You can delegate several tasks; every build gets its own worktree and branch. At most ten delegate turns run at once on the machine (`AGENT_DUET_MAX_PARALLEL`); the rest wait in order in the queue (phase `queued`) and start by themselves when a slot frees up. Each running turn starts every MCP server in its engine's configuration, so ten tasks without a queue can mean hundreds of processes. A slot is held only while the delegate works, not while Claude reviews. Time in the queue counts toward the background command's time limit (2 hours by default, 12 with the recommended setting), so prefer a few tasks at a time over dozens.

## Verification and integrity checks

The runner checks what both sides claim, so the result does not rest on their word alone.

**Your request.** For `plan`, `code` and `file` reviews, Claude passes a Markdown brief (`start --brief <file|->`) with three sections: `## Owner's request` (your words, verbatim; required), `## Accepted amendments` (only changes you accepted, each with its source) and `## Claimed result` (what the author of the work says it achieves). A build specification must contain the request itself and may list amendments; it takes no separate `--brief`. An audit takes no brief. The delegate reports whether the work matches your request in `request_check`. Once a reviewer reports `narrowed`, approval waits for a later `matches` or your ruling. An inconclusive or missing check leaves the gap open. In a build, both the implementer's latest check and Claude's check must say `matches` for ordinary approval. If the implementer reports `narrowed`, or either side reports `unclear`, an otherwise ready build goes to you for a decision. Your ruling settles what was reported up to and including the round in which you made it. The runner assesses later checks again. Summaries, `status` and the report show the checks.

At the last round of a plan, code or file review, you can accept a narrower result without deciding any issues. Claude sends `request_ruling` with `"responses": []`. The runner applies the stop policy again without another turn. A Low issue can stay open after approval. A blocking issue comes back to you.

**Approval is tied to the reviewed tree.** `finish` checks the worktree before committing and checks the commit and worktree again after hooks run. Changed files, including new files left by hooks, go back for review with the finish commit undone. On your explicit instruction, `finish --unreviewed` records the override in the commit and report, even for an empty change. Before a manual code-review commit, run `verify`. It accepts no staged changes or any subset of the reviewed files. The working tree and each staged change must match the approved snapshot. The output lists remaining reviewed changes as `not staged` and flags any `unapproved staged content` to correct before committing. After `discard`, `verify` points to `start --kind code` for a new code review or `start --kind build --subject <spec>` for a new build. In an active code review, if working files changed, Claude fills in the printed `reply` template for another review. It lists every open issue except those parked for you. At the round limit the template includes `--max-rounds` for one more round, which requires your explicit permission. Paths are labeled `covered`, `edited-after-review` or `never-reviewed`. After a build finishes, `verify` checks its branch and reports if it has been deleted.

Code reviews cover the working files. The round summary names staged paths whose working version differs. If the working files match the base, use `git restore --worktree -- <path>` to review the staged version, or commit it and review with `--base`.

**Quotes in issues.** The runner checks new or changed quotes on open issues against the round's snapshot. A multiline quote must match successive non-blank lines in order. Original line numbers are preserved for both LF and CRLF files. When plans or files are too large to include in a prompt, the delegate reads that round's saved copies. Citations can use either the listed path or the saved copy's path.

A complete fragment gets `ok` near the cited line, `moved:<L>` if it starts farther away at line L, or `other_file:<F>` if it occurs in snapshot file F instead. If the fragment is absent but one of its quoted lines of at least 12 trimmed characters occurs in the cited file, `partial:<L>` gives the first line matching that threshold. When every trimmed line is shorter than 12 characters, the runner treats the whole trimmed quote (at least six characters) as one literal string, including internal spaces and line breaks. An isolated line cannot earn `partial` in this case. A complete search with no match gives `MISSING`. Unusable citations or incomplete searches can give `unchecked`. For `partial` or `MISSING`, ask for a fresh contiguous quote. Summaries, `status` and prompts show quote problems. The report keeps the marks, and `/duet` flags partial, missing and other-file quotes on open issues. Closing replies and unchanged citations retain their earlier mark. Marks never close issues or change the stop decision.

**Verification receipts.** In reviews and builds, DONE carries a verification label. Behind it is a *verification receipt*: the runner compares the commands the delegate says it ran with the command events saved from its turn, and shows outcomes, skips with reasons, unconfirmed or contradicted claims, and gaps in the summaries, `report.md` and `/duet`. The labels are `executed` (all checks confirmed, no skips or gaps), `partial` (some confirmed, coverage incomplete), `static-analysis-only` (none confirmed) and `unknown` (an older reply without a receipt). A confirmed failure can still be `executed`. At DONE, the pane and notification show how many checks failed in the last delegate turn. Claude, `status` and the report also name the commands. A later confirmed pass in that turn clears the warning only if the full commands in the log match and any recorded working directories agree. The label never changes the stop decision and does not include the checks Claude runs itself when reviewing a build.

Codex must include `cd` when running and reporting checks in another directory (e.g. `cd backend && npm test`) because its log omits the tool’s working directory parameter and the runner assumes identical commands started in the session directory.

Each event can confirm one check. After removing a recognized shell wrapper such as `/bin/zsh -c`, the runner compares the whole command or a complete segment whose exit the event proves. Arguments, quoting and redirects must match. Spaces and tabs between shell words may vary. A compound claim such as `cd pkg && npm test` needs one event for the whole command. The `env` options `-i`, `--ignore-environment`, `-u NAME` and `--unset=NAME` only change the environment. They must match the log but do not prevent confirmation. Other `env` options, including `-S` and `--split-string`, leave the check unconfirmed, as do pipelines, `eval` and masked exits. Saved receipts stay as recorded. The receipt and report show the matched command and its recorded exit.

## The `/duet` pane and safeguards

The module reads the session files every 2 seconds and shows the review that belongs to **this** Claude session: the runner records the calling session (`CLAUDE_CODE_SESSION_ID`) and updates it on every turn. If you continue a review from another session, the first `reply` or `retry` moves it there. Reviews owned by another session appear only in the `/duet` pane, labeled and without decision buttons; they produce no band, footer, notifications or sounds. Reviews started before 0.6.0 have no owner and are visible everywhere, as before.

| Surface | Contents |
|---|---|
| **Pane** (`/duet`) | Everything about the session; see the list below |
| **Line above the prompt** | Shows the current task on one line, with its phase, timer and the delegate's current action. Other modules’ lines appear below it |
| **Footer** | A label such as “Duet r3 ⏳ 4:12”; click it to open the pane. Visible even when the band is turned off |
| **Notifications** | Pop up when a round starts or ends, your decision is needed, a task finishes or a turn fails. After a review round you can accept the “continue agent-duet” suggestion with Tab |
| **Sound** | Off by default. Turn it on for a short cue when your decision is needed, a task finishes, or a turn fails or its process disappears. Previews and alerts use the Claude app's built-in sounds (`tool_approval_needed`, `enter_voice_mode` and `disconnected`) or the files in `sounds/` when the app is unavailable |

Each live Claude session carries its own selected task, pending choices and expanded issues over from codex-duet once. Saved settings apply across sessions.

When you open `/duet`, the status beside the task title tells you whose turn it is. The pane shows the sections that apply to the selected task.

- **Tasks.** If the session has several tasks, select a row to switch. Each row shows its status, and the selected row is marked. A task in this Claude session that awaits your decision stays in the list and counts in the band and footer even after 12 hours. The usual activity window applies again once it leaves escalation.
- **Status.** The chip shows elapsed time while the delegate works, queue position while it waits, and whose turn comes next. Under it are the subject, engine, model and round number.
- **Your decision.** Each disputed issue shows its severity and both positions. Each button names a side and its proposed outcome, such as “Keep names as entered” or “Lowercase every column”. Only the latest position from each side counts. If either omits an outcome, the buttons name only the sides and the pane invites you to reply in your own words. When no rounds remain, the card includes all issues parked for you. Pick a side for every listed issue before sending, even if there is only one. If any choice requires changes or Claude still needs to answer issues outside the card, the send button names the extra round you authorize. Otherwise your decisions are final without another round. With rounds left, a click sends your decision immediately for a single issue (with the pane focused, `1` chooses the delegate and `2` chooses Claude). With several issues you can send just the decisions you’re ready to make. After you switch tasks, the pane ignores clicks and hotkeys from the previous task. Each submitted card shows your choice. A disagreement about the original request shows the assessments. When both options are available, the buttons say what fulfilling the request would add and what you’d keep by accepting the result. After a round failure, the card explains what happened and how to retry.
- **Needs a look.** This card flags read-only violations. It lists checks when the command log contradicts the reported result or lacks evidence to confirm it. Confirmed failures also appear here throughout a build and once a review ends. During a review it lists failures without an explanation or a link to an open issue, including failures from older receipts. Exit 126 or 127 means the command could not run. The card counts checks by status and shows the first three. Expand the list to see the rest. Each row starts with the delegate’s note, followed by the status, a short command or description and the exit code if known. Without a note, the command comes first.
- **Now.** During a round, follow the current action, the delegate’s latest message in Markdown, its checklist and recent commands. After two quiet minutes, the pane shows how long the delegate has been running its command or thinking. It also shows when its log last changed, if known.
- **Issues.** Each row shows the ID, severity, title and status. Expand it to read both sides. During a review, the reproduction count includes only confirmed failures the reviewer explained and linked to an open issue in the same reply. The explanation should describe what was tested and how the result differed from what was expected. Expand the row to see each issue ID and check. A progress bar tracks closed issues, using ▰▱ on hosts without a native bar. Closed rows fold away while any issues remain open. A completed audit shows the result, the location of each finding and where to read the report.
- **Details.** Expand this line for the session ID, model, policy decision and round history. Issue counts appear here whenever there is anything to count, with separate totals for owner rulings and reviewer concessions. Expand **Settings** below to see what each of the three switches controls.

The minimized desktop pane shows the status and the current action, pending decision or outcome in two lines. An empty pane offers example commands to start a task.

### Keeping the loop going

The reminder and the context summary cover every active task this Claude session drives, even after hundreds of newer sessions. If a session is waiting for Claude (to answer issues, or to review a build round) and Claude ends its turn, the module sends Claude back to the loop once, through the `Stop` hook. The reminder stays quiet in these cases.

- Claude has asked you a question. The hook recognizes both `?` and `？`, including when Markdown, quotes or brackets follow the question mark.
- You sent a message and Claude answered it without touching the loop.
- A background task is running or a session wake-up is scheduled.
- The session is waiting for your decision (escalation).
- Claude has just been sent back to the loop.

### Git write guard

The guard helps prevent accidental Git writes by Claude. It covers every code review and build in an active phase whose ledger was updated within the last 12 hours. From any Claude session it blocks `git commit`, `push` and `stash` in the reviewed repository or build worktree. Symlinks, including the old `codex-duet` name for a migrated worktree, resolve to the same directory.

- **Recognized:** quoted paths, `cd`/`pushd`, Git global options, environment assignments, command wrappers, compound commands, substitutions, `eval`, shell `-c`, and heredocs or here-strings fed to a shell. The guard follows alternative paths through `&&`, `||`, `if` and `case`, directory-stack rotations such as `pushd +1`, exported Git paths, `env -S`, `git --attr-source` and shell options such as `+o` and `-c --`. When both a Git directory and a work tree are given, a write is blocked if either is in a guarded tree.
- **Blocked to be safe:** a Git write whose directory depends on variables, substitutions or globs, whenever any session is guarded. If parsing fails (for example, on excessive nesting), any command containing the word `git` is blocked while a session is guarded; other commands pass.
- **Allowed:** quoted mentions, comments, data heredocs, `stash list` and `stash show`.
- **Not recognized:** Git aliases (`git ci`, `git -c alias.x=commit x`), scripts and Makefiles that commit (`sh release.sh`, `npm run release`), and other commands assembled at run time.

### Context after compaction

Your messages in the reviewed project get a session summary attached, so Claude does not lose the loop after context compaction. Background task notifications do not get it: the runner's output already contains everything. The summary and the loop reminder work only in the Claude session that owns the review.

### Pane commands

`/duet demo` restarts the local example at the decision. Click a choice or press `1` or `2` to see the result immediately. Nothing is sent. `/duet doctor` runs the setup checks in the current directory and shows the results in your interface language.

`/duet` opens the pane. The Stop button and `/duet stop` stop the selected running or queued round. Before sending TERM, the module checks the Claude session and the selected attempt. It uses `ps` to verify the runner command and start time for the PID in the session lock. A PID can still be reused between that check and the signal. If the host cannot verify the process identity, Stop explains why it refused. Resume a stopped round with `retry`.

In **Settings**, use the switch next to the line above the prompt (`/duet band on|off`), notifications (`/duet toasts on|off`) or sound (`/duet sound on|off`). Select **▶ Preview** or run `/duet sound test` to hear the three cues, even with sound turned off. The module leaves a one-line `.ui-trace.json` trace for debugging. The runner handles session file updates.

Once a failed task's runner exits, `/duet` offers an action for tasks owned by the current Claude session or without an owner. For an audit or review, **Dismiss** rechecks that the task is still failed, runs `discard --session <id>` and shows the result in a notification. For a build, **Hide** hides this failed attempt from this session's pane, band and footer. The notification names the branch, confirms that the branch and worktree are kept, and explains how to ask Claude to retry or discard the build. The task appears again on retry.

`discard` works for every session kind. For an audit or a plan, code or file review, it keeps the session directory, prompts and replies. The closed session stays in recent tasks for inspection and stops counting as active. For a build, the same command removes the worktree and branch. `status` and `report.md` show `discarded`, identify the deleted branch and record the last review decision separately.

## Engine differences

| Capability | Codex | agy |
|---|---|---|
| Models and effort | Default in `~/.codex/config.toml`; checked against `~/.codex/models_cache.json` | Families and levels from `agy models`, usually `--model gemini-4-carbon --effort high`; level names `low`, `medium`, `high`, `xhigh`, `max`; default in agy's `settings.json` |
| `inherit` | Uses your Codex permissions | Adds no permission flags; uses your agy permissions |
| `workspace-write` | Codex workspace sandbox | `--sandbox` with proceed-in-sandbox settings |
| `danger-full-access` | Codex full access | `--dangerously-skip-permissions` |
| `read-only`, including every audit | Codex read-only shell sandbox | A promise plus a file check after the turn; shell writes are still possible |
| Resume | Existing thread log under `~/.codex/sessions` | `--conversation <id>` while the conversation `.db` exists in agy's home |
| Logs | `round-N.events.jsonl` | Raw `round-N.agy.jsonl`, normalized `round-N.events.jsonl` |
| Fast | See [Fast (Codex only)](#fast-codex-only) | None |

### Choosing an agy model

Usually pass a family and a level: `--model gemini-4-carbon --effort high`. agy names each model-and-level pair with a *slug*, such as `gemini-3.8-flash-low`; `agy models` lists them. Slugs, display names and family names are accepted in any letter case.

- **A family** (`gemini-4-carbon`) accepts only the levels `agy models` lists for it. A family without `--effort` lets agy choose the level.
- **A slug** (`gemini-3.8-flash-low`) fixes the level. The same `--effort low` is allowed; a different level is refused with advice to pass the family instead. Changing only `--effort` on `reply`, `review` or `retry` replaces the level of a stored slug.
- **`--effort` alone** applies to the family of the model in agy's `settings.json`.
- **A model without levels** gets `--effort` passed through as is, with a note: how agy treats it has not been tested.

The runner fetches `agy models` at start and on an explicit model or effort change, with a 15-second timeout. Changing only `--model` clears the previous effort. Later turns, approvals and display commands reuse the session's saved model information. For a family without an effort, the planner's conversation transcript records the slug agy actually used. If the transcript is unavailable, the display keeps the family. The summary, round record and pane distinguish a configured family from a level you selected.

A network failure skips catalog validation with a note. For an effort-only choice the runner reads `settings.json`, including files with a UTF-8 BOM. The note identifies a missing model, an unknown model or unreadable settings. The five effort names are still checked.

`AGENT_DUET_AGY_HOME` tells the plugin where to read agy's settings and conversation logs (default `~/.gemini/antigravity-cli`). It does not redirect agy itself: set it to the directory agy actually uses. Sign-in keeps your real `HOME`.

### Choosing a Codex model

`--model` and `--effort` default to `~/.codex/config.toml`; plain language works too, such as “delegate to Codex, Astra model, max effort”. The runner checks the choice against your model cache (`~/.codex/models_cache.json`) and refuses to start, listing the available choices, if:

- the model does not exist (use an ID such as `gpt-6-astra` or a name such as `GPT-6-Astra`);
- the effort level does not exist;
- the model does not support that level, including the default from `config.toml`.

Without a cache, the check is skipped. The `Model:` line in the round summary shows what the session uses.

### Fast (Codex only)

There is no separate flag: Codex takes its speed mode from `config.toml` (`service_tier = "priority"`, which the model catalog calls Fast). The ⚡ icon in the status band, the task list and the pane (“Model: … · ⚡ Fast”) appears only when the turn is known to use Fast. “(from config)” means Fast is enabled in the configuration and the catalog offers it for that model; the qualifier disappears once Codex records the turn's mode in its thread log (a `thread_settings_applied` entry in `~/.codex/sessions/…/rollout-…-<thread>.jsonl`). If the log reports the standard mode, the icon disappears. Codex 0.160 writes this entry at the start of every resumed turn, but the first turn of a new thread may lack it. agy has no Fast mode.

## Language

The plugin's `language` setting is `auto` (the default), `en` (English), `ru` (Russian) or `zh` (Simplified Chinese). It controls the pane and the messages the module sends to Claude. On startup and whenever the setting changes, the module saves the language in the state directory for the current Claude session (`.pane-languages/<id>`) and in the shared `pane-language` file. Each `start` removes per-session entries that have gone 30 days without an update. The runner's own status messages are in English.

Codex and agy use the interface language for progress notes, summaries, findings, issues and questions. To override it for one session, pass `start --language en|ru|zh`. The runner checks that option first, then `AGENT_DUET_LANGUAGE`, then the pane language for the calling Claude session (`CLAUDE_CODE_SESSION_ID`). If the session has no entry or you start outside Claude Code, it tries the shared `pane-language` file. It treats an empty or whitespace-only variable as unset. An empty `--language` or an unsupported language code prevents the session from starting. The session keeps its language across rounds and retries, even if you change the pane language. Without a saved language the delegate follows the review subject, build specification or audit task. The delegate preserves code, commands, paths, identifiers, field names, status values and quoted lines verbatim. Claude answers each issue in the language of the issue text.

The session language applies only to messages about the work. For code, comments, test names, messages in code, documentation and commit messages, the delegate follows the language already used in the relevant project files and commit history.

To set Russian from a shell:

```bash
echo '{"language":"ru"}' | claude plugin configure agent-duet --values-stdin
```

Replace `ru` with `en`, `zh` or `auto` as needed. `--values-stdin` reads a JSON object of single-line strings; options left out keep their current values. Without `--values-stdin`, `claude plugin configure agent-duet` only shows the configuration. You can also change the language in the plugin's row of the `/plugin` menu.

**How `auto` picks a language.** It takes the first nonempty variable among `LC_ALL`, `LC_MESSAGES` and `LANG`, in that order: a value starting with `ru` selects Russian, one starting with `zh` selects Chinese, anything else selects English. Only when all three are unset or empty does macOS fall back to the first preferred language in `AppleLanguages`, with the same mapping. Other platforms, an empty list or a failed lookup give English.

## Security

- Each engine works with its usual setup: your configuration, model, effort, configured MCP servers and the other tools available to it.
- `--sandbox inherit` uses the engine's own permissions. For Codex, an explicit mode applies on every turn: `-s` at start and `-c sandbox_mode=…` on `resume`, because `resume` has no `--sandbox` flag. agy's mappings are in [Engine differences](#engine-differences).
- **agy's read-only is a promise plus a check after the turn, not an enforced sandbox.** It denies `write_file`, but shell commands can write. Before and after each read-only turn, the runner fingerprints tracked and untracked non-ignored files under the working directory in a Git repository; outside Git, it scans a capped set of files. It records and warns about detected changes without undoing them. Ignored files, paths outside the working directory, files beyond the cap, and changes reverted before the check can go unnoticed. The check cannot make untrusted code safe to run.
- **The bans on changing files during a review, on committing and on changing external systems are prompt instructions.** For external PRs or downloaded files, choose `--sandbox read-only`: with Codex this gives its shell sandbox; with agy, only the promise and check above.
- **MCP permissions are separate from shell permissions.** In agy 1.5.10 read-only mode, a matching Antigravity grant lets the whole MCP tool run. Without a grant, headless agy denies the call, and the turn fails if no usable answer follows. A granted tool uses its configured access, which can include writes to external systems. Only the prompt prohibits those writes. Codex's shell sandbox applies to shell commands. Its MCP tools use their configured access and the prompt forbids writes through them too.
- **macOS keychain and temporary `HOME`.** Keep the real `HOME` when starting agy, claude, gh, Git credential helpers or `security`. Since 1.5.9 agy stores its OAuth token in the macOS keychain. When it cannot read that token it can open Google sign-in in your browser. For tests, pin `AGENT_DUET_AGY_BIN` to a fake and use a disposable `AGENT_DUET_AGY_HOME`. For claude and gh, supply `CLAUDE_CODE_OAUTH_TOKEN` or `GH_TOKEN` when available. If macOS shows a “keychain not found” dialog, click **Cancel**. “Reset to Defaults” creates a new keychain. Linking `~/Library/Keychains` into a test home gives the process access to your whole keychain.

## File layout

| Path | Purpose |
|---|---|
| `.claude-plugin/` | `plugin.json`: plugin manifest; `marketplace.json`: the single-plugin marketplace used for installation |
| `SKILL.md`, `references/protocol.md`, `references/build.md` | Instructions for Claude |
| `README.md`, `README.ru.md`, `README.zh-CN.md` | Documentation in English, Russian and Simplified Chinese |
| `scripts/duet.mjs` | Runner: engine calls, issue ledger, snapshots, output |
| `scripts/policy.mjs` | **Your** `decideNextStep` stop policy |
| `prompts/`, `schemas/` | Delegate prompts and response JSON schemas |
| `hooks/register.tsx`, `types/index.d.ts` | Module: pane, band, footer, notifications, sound, loop reminder, commit guard, context summary |
| `hooks/locales/en.ts`, `hooks/locales/ru.ts`, `hooks/locales/zh.ts` | Interface and session-message translations; English defines the set of keys |
| `sounds/` | Fallback sounds for when the Claude app is unavailable; `node sounds/make.mjs` synthesizes them again |
| `assets/` | README images; `assets/capture/pane.mjs` redraws the pane images from a scripted demo review |
| `tests/` | `run.mjs`: runner and policy; `mod.mjs`: the module on a stand-in for Claude Code's plugin runtime; `pane.test.tsx`: the pane rendered through Claude Code's own plugin test kit |
| `~/.local/state/agent-duet/<id>/` | Sessions: `state.json`, prompts and replies for each round, `report.md` |
| `refs/agent-duet/<id>/` | Git refs in the reviewed repository keep code and build snapshot trees reachable for recorded rounds and pending attempts |

New session folders are private (mode `0700`). When loading an older folder, the runner tries to remove any group and other permissions and preserves stricter owner permissions. Finishing a build or discarding a session removes its snapshot refs. On `start` in the repository, the runner prunes refs belonging to the current session storage directory when a session folder is gone or its idle state has not changed for 30 days. Other storage directories manage their own refs. If Git has already collected a needed tree, use `reply` to review the current content again, or `review` in a build. If an interrupted code review has lost its pending snapshot, use `retry --fresh` to submit the current files.

To reopen the delegate's conversation, use `codex resume <thread id>` for Codex or `agy --conversation <conversation id>` for agy; the report contains the ID. Each round's normalized events are in `round-N.events.jsonl` (used for verification and the pane), and agy's raw output is in `round-N.agy.jsonl`. Parsed replies from both engines keep the compatibility name `round-N.codex.json`; session IDs and internal state fields are unchanged.

## Environment variables

Use the `AGENT_DUET_*` names below. The old `CODEX_DUET_*` names still work; when both are set, the new one wins, even if it is empty. Codex's own `CODEX_HOME` and `~/.codex` are unchanged.

| Variable | Purpose |
|---|---|
| `AGENT_DUET_ENGINE` | Default engine at start: `codex` or `agy` (default `codex`) |
| `AGENT_DUET_LANGUAGE` | Delegate language for new sessions (`en`, `ru` or `zh`). An empty or whitespace-only value falls back to the pane language. `start --language` takes precedence |
| `AGENT_DUET_MODEL`, `AGENT_DUET_EFFORT` | Default model and effort |
| `AGENT_DUET_TIMEOUT_MIN` | Limit per delegate turn in minutes (default 0, unlimited) |
| `AGENT_DUET_TIMEOUT_MS` | Overrides the per-turn limit in milliseconds (mainly for tests) |
| `AGENT_DUET_KILL_GRACE_MS` | Grace between SIGTERM and SIGKILL, or between exit and pipe closure (default 5000 ms) |
| `AGENT_DUET_MAX_PARALLEL` | Concurrent delegate turns on the machine (default 10); the rest wait in the queue |
| `AGENT_DUET_QUEUE_POLL_MS` | Queue polling interval (default 3000 ms) |
| `AGENT_DUET_SANDBOX` | Default sandbox (`inherit`) |
| `AGENT_DUET_HOME` | Session storage, used as given; default `$XDG_STATE_HOME/agent-duet` or `~/.local/state/agent-duet` |
| `AGENT_DUET_POLICY` | Alternate policy file (used by tests) |
| `AGENT_DUET_CODEX_BIN` | Codex binary (default `codex`) |
| `AGENT_DUET_AGY_BIN` | agy binary (default `agy`) |
| `AGENT_DUET_AGY_HOME` | Where the plugin reads agy's settings and logs (default `~/.gemini/antigravity-cli`); does not redirect the CLI or change `HOME` |

If Git can see `AGENT_DUET_HOME` in the project’s worktree (the source repository for a build), the runner refuses to start or continue the session because prompts, logs and reports would enter the reviewed content. Add the directory to `.gitignore` or `.git/info/exclude`, or point `AGENT_DUET_HOME` outside the repository. A directory inside Git’s own metadata, such as `.git/agent-duet`, needs no ignore rule.

## Upgrading from codex-duet

The plugin was called codex-duet up to 0.12.0. Everything carries over without manual steps:

- **Sessions.** On the first runner call, the old default state directory (`…/codex-duet`, usually `~/.local/state/codex-duet`) moves to the new default (`…/agent-duet`), and a symlink at the old path keeps old absolute paths working, such as those of running processes and of old builds' worktrees. If both directories exist, only the new one is used. A home set explicitly with `AGENT_DUET_HOME` or `CODEX_DUET_HOME` is never moved. The module stores its interface language (`pane-language` and `.pane-languages/`) and debug trace (`.ui-trace.json`) alongside the sessions. The next invocation repairs a missing compatibility link after an interrupted move.
- **Environment variables.** The `CODEX_DUET_*` names still work; see [Environment variables](#environment-variables).
- **Branches.** Build branches named `codex-duet/<id>` are still recognized; new ones are named `agent-duet/<id>`.
- **Pane state.** Claude Code keeps the module's state across hot reloads. Your preferences, the selected task, decisions picked on the pane and expanded issues are imported from codex-duet once; agent-duet's own preferences take precedence.
- **Language.** The language saved for codex-duet is used until you configure agent-duet, including setting an explicit `auto`.

## Troubleshooting

### agy (tested with 1.5.10)

- **No output while starting.** agy waits for all configured MCP servers to connect before working. Check VPN and network access, and run `agy mcp list` with the same agy configuration: one unreachable server can hold up the turn. The queue and the background timeout still apply.
- **Sign-in or credential manager error.** The runner blocks automatic browser sign-in during agy startup and stops on a credential failure. Unlock your keychain and sign in to agy from a terminal with your real `HOME` before retrying.
- **A tool is denied.** A successful turn keeps its answer and lists the denied action. If an MCP denial ends a read-only turn, choose **Always Allow** for the named tool in the Antigravity app or add its `mcp(<server>/<tool>)` entry to `userSettings.globalPermissionGrants.allow` in `~/.gemini/config/config.json`. To avoid the denied call, forbid MCP in the task and start a new audit, or start a new audit with `--engine codex`. For other tool denials, check the allowed tools in agy's settings.
- **A long command is unconfirmed.** The runner recovers clipped commands from the full conversation transcript. If a command cannot be recovered, the receipt gives truncation as the reason. A cancelled command or output without agy's exit header also leaves the exit unconfirmed.
- **Retry starts over.** Check that the saved conversation `.db` is still in `AGENT_DUET_AGY_HOME` (default `~/.gemini/antigravity-cli`). `retry` uses `--conversation` only when it is there; `--fresh` restarts on purpose.
- **Read-only violation.** Inspect the recorded paths before going on. The comparison excludes the active runner's event logs, state and answer even when session storage is inside the project. It records changes to subject files without undoing them. See [Security](#security).

### Codex CLI pitfalls (0.159)

- `codex exec` waits for EOF on stdin when stdin is not a terminal, and hangs silently. The runner sends the prompt through stdin and closes it.
- `codex exec resume` does not accept `--sandbox`, `--cd` or `--color`.
- `-c 'mcp_servers={}'` does not disable MCP: values are merged, not replaced.
- `codex mcp list --json` prints server environment variables **unmasked**, including tokens.

## Development

Claude Code loads a clone in `~/.claude/skills/agent-duet` by itself, without installation. Claude Code names plugins `<name>@<source>`: this one is `agent-duet@agent-duet` when installed from this repository's marketplace, and `agent-duet@skills-dir` as a clone in `~/.claude/skills`. Changes apply to new sessions. Do not also install the plugin from the marketplace: an installed plugin takes precedence over a skills-dir plugin of the same name, and the clone then shows as “Not loaded”.

The pane images in this README are generated, not screenshots: `ESBUILD="$(npm root -g)/esbuild" node assets/capture/pane.mjs` runs a scripted demo review through the real runner and redraws `assets/duet-pane*.svg` with the real pane code.

## Tests

```bash
node tests/run.mjs
node tests/mod.mjs
claude plugin test .
claude plugin validate .
```

Run these from the plugin directory. `run.mjs` and `mod.mjs` also run in GitHub Actions (`.github/workflows/tests.yml`) on macOS and Linux.

`run.mjs` tests the runner with a fake Codex (`tests/fake-codex.mjs`): the ledger, disputes, escalation, `retry`, read-only on `resume`, diffs between rounds and the policy's English reasons. It also runs the verification and compatibility suites and the agy suite on a fake agy (`tests/agy.mjs`); the agy suite also runs on its own with `node tests/agy.mjs` and needs neither a real agy nor the network.

`mod.mjs` transpiles the real `hooks/register.tsx` and its local static imports, then runs its hooks against a stand-in for Claude Code's plugin runtime (`tests/mod-engine.mjs`). `duet.mjs` creates the sessions with the same fake Codex. The tests cover the pane, band, footer, notifications, sound, loop reminder, commit guard and context summary, including English by default, explicit Russian and Chinese, locale priority in `auto`, the macOS preferred-language fallback and English on lookup failure, translated session messages and decisions, and matching keys across the three locale tables. Transpiling needs esbuild (the copy bundled with a global `tsx` works) or `typescript`; set its path through `ESBUILD` or `TYPESCRIPT`. The stand-in catches logic errors but not misunderstandings of the plugin API: check new API calls against `claude-code.d.ts` and `claude plugin validate`. The idea comes from plan-progress ([zycck/claude-mods](https://github.com/zycck/claude-mods)).

`tests/pane.test.tsx` renders the pane through Claude Code's own plugin test kit (`claude plugin test`) on the terminal, desktop and mobile surfaces in English, Russian and Chinese. Each surface's component registry validates the tree, which the stand-in cannot do. The review session lives in test memory. The tests check that long titles and the label for another session's review are fully visible, that issues expand, and that the delegate's words render as Markdown; the narrow 44-column layout also checks wrapping with double-width Chinese characters.

## Disable or uninstall

```bash
claude plugin disable agent-duet@agent-duet
claude plugin uninstall agent-duet@agent-duet
```

A clone in `~/.claude/skills` is disabled the same way with `agent-duet@skills-dir`; delete its directory to uninstall it.

## License

MIT; see [LICENSE](LICENSE).
