[← README](../README.md)

[Pane](pane.md) · [Verification](verification.md) · [Engines](engines.md) · [Configuration](configuration.md) · [Security](security.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

## How it works

```mermaid
flowchart LR
    you(["You"]) -->|"/difftwice:run code"| review["Delegate reviews:<br/>issues C1…Cn"]
    review --> answer["Claude answers each issue:<br/>fixed · disputed · needs you"]
    answer --> recheck{"Delegate<br/>re-checks"}
    recheck -->|"another round needed"| answer
    recheck -->|"approved"| done(["Done: outcome and report"])
    recheck -->|"deadlock or round limit"| decide["You decide"]
    decide --> answer
```

A script, not a model, owns the mechanics: the delegate's turns, the issue ledger, the snapshots and the [stop rules](#stop-policy-scriptspolicymjs). The models supply the judgment. In build mode the roles swap: the delegate writes, Claude raises the issues.

The plugin has two parts. The **runner** (`scripts/difftwice.mjs`) runs the delegate's turns and keeps each session's record; Claude runs it for you. A Claude Code **module** (`hooks/register.tsx`) draws the pane, the status band and the notifications, and adds the loop and commit hooks.

## Why

Another model catches what the first one missed. Getting that second opinion usually means copying a diff into another chat, pasting the answer back, and refereeing the argument yourself. DiffTwice runs the whole loop inside Claude Code:

- **No copy-paste.** Claude hands your plan, diff or files to the delegate (Codex or agy) and gets structured issues back.
- **Every issue is tracked.** Claude can fix it, dispute it with evidence or leave it for you to decide. The report includes issues that stay open.
- **You decide when to stop.** If the two agree but the reviewer keeps finding new issues, you get one question about continuing. You choose sides only for disputes. A gap in your request gets its own question.
- **A second allowance.** In build mode the delegate explores, codes and tests, while Claude writes the specification and reviews. The heavy work runs on the other subscription.

### Where 286 and 93 come from

From the author's own work: all 22 Codex reviews finished between October 3 and December 24, 2026. A fix counts as sent back when Claude answered a finding with `fixed` and Codex's next answer kept that finding open.

<p align="center"><img src="../assets/fixes.svg" alt="One row per review, one dot per fix. 93 fixes were sent back and 193 were accepted." width="700"></p>

| File named in the finding | Fixes | Sent back |
|---|---|---|
| Code and scripts | 136 | 50 |
| Markdown and HTML | 150 | 43 |
| **Total** | **286** | **93** |

Claude tried to fix 193 findings. Codex accepted the first fix for 126 of them and sent back the other 67, 17 of those more than once. Something came back in 14 of the 22 reviews. Three reviews account for 48 of the 93. In the other 19, 45 of 175 fixes came back.

The medians are 3 rounds, 30 minutes from start to finish with breaks, and 11 minutes of Codex's own work. Codex used 262,000 tokens of new input and output per review, plus 4.1 million read from cache. Claude's tokens come on top.

Trial runs are left out. So is one review that ended after 16 rounds without approval, where 24 of 34 fixes had come back.

To count your own reviews, run `node scripts/count.mjs` in a clone of this repository. It reads the session files on your disk and prints three numbers. `node scripts/count.mjs 2026-12-25` leaves out everything finished from that date on.

### Were the returned fixes really broken?

Three of them were. Only one of the 22 reviews covered the plugin's own code, and Codex sent back three fixes in it. On December 29 Claude rebuilt the versions from that review and ran them on a Mac. Codex repeated the runs with the same outcome. The version first marked `fixed` had passed all 27 of its own tests.

| What was still wrong | After the first fix | After the next one |
|---|---|---|
| A process crashes during a review, six others want its place, and two get it at once | 80 to 120 times in 1,000 tries | Never |
| Time runs out, and a program that Codex started ignores the stop signal and keeps running | Every time | Never |
| Three rounds bring no progress, you settle the last finding, and the review still waits for your decision | Every time | Never |

The plugin's tests now cover [the crash](https://github.com/VScheglov/difftwice/blob/v0.25.1/tests/run.mjs#L1306-L1321), [the leftover program](https://github.com/VScheglov/difftwice/blob/v0.25.1/tests/run.mjs#L1284-L1304) and [the last decision](https://github.com/VScheglov/difftwice/blob/v0.25.1/tests/run.mjs#L1420-L1442). The rebuilt versions are older than this repository's public history.

Nobody has rechecked the other 90, which come from other projects. There was no run without a reviewer either. So the numbers show what happened, not how good the reviewer is.

## First run in a minute

Run `/difftwice demo` to try a review at the end of round 3. Choose the phone number from the CSV or keep the saved one, then press `3` to see a failed check pass after its fix. The example uses sample data, makes no model calls and leaves your project untouched. Run `/difftwice doctor` to check your setup.

1. Change something in a git repository, then tell Claude Code:

   ```
   /difftwice:run code
   ```

   Plain language works too: “have Codex review this”.
2. Claude says what goes to the delegate and starts the round in the background. `/difftwice` opens the live pane. If the demo is still open in this window, the pane switches to the review by itself.
3. If another round is needed, Claude answers the open issues and sends the replies back for review. A deadlock comes to you with both positions and two buttons.
4. The report lists what changed, what the delegate withdrew and any Medium or Low findings still open after approval.

More to try:

```
/difftwice:run plan     review the plan before any code is written
/difftwice:run build    the delegate implements a task in its own worktree, Claude reviews
/difftwice:run audit    an audit with a report of findings
/difftwice:run code --engine agy    the same with agy instead of Codex
```

Every command and option is in [Usage](#usage).

### A small project for your first review

To try a real review without sending your own code, use [examples/shipping](../examples/shipping). It has three short files and one bug that its tests miss.

1. Copy the files. Each run makes a new folder in your home folder and stops at the first error. Read all three files before you go on.

   ```bash
   dir=$(mktemp -d ~/difftwice-shipping.XXXXXX) && cd "$dir" &&
   from=https://raw.githubusercontent.com/VScheglov/difftwice/main/examples/shipping &&
   curl -fsSO --fail-early "$from/{README.md,shipping.js,shipping.test.js}" &&
   cat README.md shipping.js shipping.test.js
   ```

2. Create a repository and run the tests. All three pass. Don't commit: a code review covers uncommitted and new files.

   ```bash
   git init && node --test shipping.test.js
   ```

3. Start Claude Code in this folder. **Install for you, in this repo only** works only in the folder where you chose it. If that was another one, install the plugin here too.

   ```
   /plugin install difftwice --marketplace VScheglov/difftwice
   ```

   Then check your setup.

   ```
   /difftwice doctor
   ```

4. Start the review. From here the files go to the reviewer's provider, Claude may edit them, and both agents use quota.

   ```
   /difftwice:run code
   ```

5. Open `/difftwice` and follow one finding: the check that failed, Claude's fix and the same check again.
6. After the approval, see how `/difftwice verify` compares the commit you are preparing. With nothing staged it says so. After `git add README.md shipping.js` it names the missing test file. After `git add shipping.test.js` everything matches. Edit any file, and it reports the change. You don't have to commit.

<details>
<summary>What is wrong in the code</summary>

The README promises free shipping from $50 after discounts, but `shipping.js` compares with `>` instead of `>=`. So `shippingFee(5000)` and `shippingFee(5200, 200)` return 500 instead of 0. `shippingFee(4999)` and `shippingFee(5001)` are right.

</details>

The models may word the finding differently, take another round or miss it.

## What you get

| | |
|---|---|
| **Review** of a plan, your git changes or any files, negotiated issue by issue | [How negotiation works](#how-negotiation-works) |
| **Build**: the delegate implements Claude's specification in its own worktree and branch | [Build mode](#build-mode-the-delegate-writes-claude-reviews) |
| **Audit**: a one-off report with evidence | [Audit mode](#audit-mode) |
| **Two engines**, Codex or agy, chosen per session | [Engine differences](engines.md#engine-differences) |
| **A live pane**, a line above the prompt, notifications and sounds | [The `/difftwice` pane](pane.md#the-difftwice-pane-and-safeguards) |
| **Long turns**: hours per round, resume after an interruption, several tasks in a queue | [Long turns, retries and parallel tasks](#long-turns-retries-and-parallel-tasks) |
| **Checks on what both sides claim**: your request, the approved content, quotes, test runs | [Verification and integrity checks](verification.md#verification-and-integrity-checks) |
| **A commit guard** during code review, for up to 12 hours after the last update | [Git write guard](pane.md#git-write-guard) |
| **Three interface languages**: English, Russian, Simplified Chinese | [Language](pane.md#language) |

**Token counts.** Open **Details** in `/difftwice` for task totals and the delegate's usage in each round. In `227k tokens + 5.1M cached`, the first number counts uncached input plus output. The second counts cache reads. Continuing the same conversation includes earlier attempts in that round. An attempt abandoned with `retry --fresh` is excluded. These counts do not measure the cost.

Claude's total includes only turns that began while the task was waiting for Claude, including subagent turns. After 12 hours without a task update, the pane considers the task inactive and stops counting new turns until it resumes. Writing the specification and turns triggered by your decision are excluded. An unrelated question asked during a counted turn is included. `≥` means the count is incomplete, for example when several tasks were waiting for Claude at once.

## Usage

```
/difftwice:run plan                      review the plan from plan mode or the conversation
/difftwice:run code                      review uncommitted changes, including untracked files
/difftwice:run code --base main          review the whole branch since its merge-base with main
/difftwice:run file docs/spec.md         review any files: test cases, SQL, specs, configuration
/difftwice:run build                     have the delegate implement a task in its own worktree
/difftwice:run audit                     one-off audit with a report of findings
/difftwice:run code -- check migrations  text after `--` sets the review focus
/difftwice:run code --engine agy         choose agy when starting a session
/difftwice:run status                    current progress, also after context compaction
/difftwice                                 # Open the live pane
/difftwice verify                          # Compare files and commits with the approved version
/difftwice demo                            # Try the built-in example
/difftwice doctor                          # Check your setup
```

You can also ask in plain language: “have Codex review this”, “have agy review this”, “delegate to agy”, or “audit this with agy”.

`"<base>/scripts/difftwice.mjs" doctor [--json]` (where `<base>` is the plugin directory) runs ten local checks covering Node, Git, process identity via `ps`, Codex, agy settings, the default engine, state directory, Git branch and changes, per-turn limit and delegate language. Exit codes are 0 for success or ordinary warnings, 1 for a failed check or a missing default engine, and 2 for invalid usage. Node below 22 fails the check and cannot start a turn. When Codex can report sign-in, a missing login fails the check for the default engine and warns for the optional one. No model is called.

The engine check includes the sandbox mode and its source. The timeout check includes the per-turn limit and its source. Invalid settings and conflicting Codex permissions fail the check. An explicitly chosen engine fails its installation check if it is missing. A missing optional engine gets `info` and leaves the exit code unchanged. For agy, `doctor` checks effort levels and conflicts with a fixed model level offline.

If only agy is installed and you haven’t chosen an engine, Codex gets `info` and the engine check warns. `doctor` exits 1 because `start` without an engine still exits 2. Claude asks before sending your code to Google. To choose agy yourself, run `/difftwice:run code --engine agy`. If neither engine is installed, the engine line says where to get either one.

`doctor` shows the model and effort and their sources. The default engine uses `DIFFTWICE_*`, then the [older names](configuration.md#environment-variables), then its own settings. For Codex, these include the `.codex/config.toml` of a project you trust. With a populated Codex cache, an unknown model selected through the environment or an incompatible effort fails the check when Codex is the default. When agy is the default, Codex model problems only give warnings. If a model from `config.toml` is missing from the cache, `doctor` warns that it cannot verify the model. You can still start a turn with your provider. A signed-in Codex that has never run has no cache yet. With its own default model and effort that is no obstacle, and `doctor` says so. Explicit selections through `--model` or the environment must be in the cache when it is populated. `doctor` never runs agy to validate its model. If only the index differs from HEAD, the working files have nothing to review and `doctor` explains how to review the staged version. When nothing is uncommitted, or outside Git, it names what you can review here: the commits of this branch, the README or another file.

**Who runs what.** You talk to Claude, and Claude drives each session through the runner's subcommands: `start`, `reply`, `review`, `retry`, `verify`, `finish`, `discard` and `status`. Where this guide mentions one of them, Claude runs it for you: just ask, for example “retry the interrupted turn” or “finish the build”.

Run `list` from the source repository or the build worktree to find a build. If several sessions match, choose one with `--session <id>` for `status`, `verify` or another session command. Omit `--session` to use the only match for the current directory. If the ID is empty or contains only whitespace, the runner exits with code 2 before looking up a session.

In `plan`, `code` and `file`, Claude passes the text after `--` as `--focus`. For a build, put the focus in the specification. For an audit, put it in the task. Both modes refuse `--focus`.

**Engine.** It is chosen when a session starts, with `--engine codex|agy`. Without the option, `DIFFTWICE_ENGINE` applies, then `codex`. A session keeps its engine: `reply`, `review` and `retry` cannot change it, so start a new session to use the other one. Sessions from before 0.12.0 have no engine field and stay Codex sessions.

**Start options for both engines.** Every mode accepts `--engine`, `--language`, `--model`, `--effort` and `--timeout-min` (per turn, unlimited by default). Reviews and builds also accept `--max-rounds N` (default 10) and `--sandbox` (default `inherit`). An audit takes one turn, rejects `--max-rounds` and allows only `read-only` for `--sandbox`. To change the sandbox mode, start a new session. Model, effort and timeout can change on `reply`, `review` or `retry`. How each engine reads them is in [Engine differences](engines.md#engine-differences).

Use `--engine codex --untrusted` for external pull requests or downloaded files. The reviewer starts in an empty folder with a read-only shell. See [Security](security.md) for the limits and the precautions for downloaded `.git` directories. If the runner flags possible secrets before a code review, inspect the list. Only authorize `--allow-secrets` for files safe to send.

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
- An issue keeps its severity when the reviewer omits it. The report records each change. If an issue stays open after a downgrade from Critical or High, the final summary calls it out.
- In plan, file, code and build reviews, a `revise` verdict requires a later approval or your decision before `DONE`. In a plan or file review, if no issue is open or parked and a round remains, the runner uses that round to ask the reviewer to approve or give each required change with its path, line and quote. If the reviewer again returns an empty `revise`, the runner escalates to you. If the first empty `revise` comes at the round limit, it escalates immediately.
- If you rule for the current version (`owner-decided`), the issue closes even if the delegate disagrees.
- If the policy calls for another round at the round limit, the runner escalates to you.
- Claude never commits anything.

## Stop policy (`scripts/policy.mjs`)

Rules are checked from top to bottom; the first match wins:

1. Claude parked a critical/high issue (`needs-user`) → **escalate** immediately.
2. The delegate says `approve` and no critical/high issues remain open → **done**. Medium/low issues go into the report; other parked decisions come to you.
3. The delegate rejected disputes on the same issue twice → **escalate** (deadlock).
4. An issue is still open after at least three failed fixes **and** the number of open issues has not fallen for two consecutive rounds → **escalate** (stall). This rule excludes parked issues.
5. Otherwise → **continue**.

A fix counts as failed when the author answers `fixed` and the reviewer explicitly keeps that issue `open`. Each answer counts once, even if Claude reviews it twice in a build. Omissions, disputes, parked issues, clarification rounds and `retry` leave the count unchanged. It resets when the issue closes, reopens or you rule on it. For a parked review issue, Claude relays your ruling in the answer that takes it off hold. Choosing **3 more rounds** restarts only the comparison of open issue counts.

If all the listed issues are disputed or parked, you decide which outcome to keep. Otherwise Claude answers the open issues first, even at the limit. Saving those answers takes no round. If Claude needs your decision on a specific issue, settle it first. You can then decide whether to continue the whole review. In a build, Claude has already reviewed the work, so you get the question immediately.

- **3 more rounds** sends the saved answers (`reply`) or build review (`review`) with `--max-rounds` set to the current round plus three. If the session has not ended by then, you are asked again. In a build, raising the limit alone cannot resolve a deadlock, parked issue or disagreement about the request.
- **End as is** tells Claude to use `--as-is` on your explicit instruction. Before you choose, Claude explains any gap in your request and who reported it in which round. Ending accepts the gap, even if it has no separate issue. The report lists open issues and fixes awaiting a check, and credits you with accepting the result and its scope. The reviewer gets no further turn. For code, `verify` checks the files you accepted, including the latest fixes. In a build, ordinary `finish` records your acceptance and the open issues in the commit.

The thresholds are the `MAX_DISPUTES`, `MAX_FAILED_FIXES` and `STALL_ROUNDS` constants. If you change the rules, update the `policy …` tests in `tests/run.mjs` too.

## Build mode: the delegate writes, Claude reviews

```
/difftwice:run build                     “delegate to Codex …”, “have Codex implement …”
/difftwice:run build --engine agy        “delegate to agy …”, “have agy implement …”
```

1. Claude writes a specification: goal, scope, constraints, acceptance criteria and how to test.
2. The runner creates a `difftwice/<id>` branch in a separate worktree from HEAD. Your working tree is untouched, and the delegate does not see uncommitted changes.
3. The delegate implements, runs tests, and reports what it did, what it checked and what remains uncertain.
4. Claude reviews the round's diff, runs the tests in the worktree itself, and raises issues C1…Cn. The delegate fixes or disputes them. The [stop policy](#stop-policy-scriptspolicymjs) is the same as in a review; deadlocks come to you (and to the `/difftwice` pane).
5. When everything is agreed and you approve, `finish` commits the work on the branch and removes the worktree; you merge the branch yourself. A title in Conventional Commits form (`feat: …`, `fix(scope)!: …`) becomes the commit subject as written; any other title gets the `difftwice: ` prefix unless it already has it. The commit body names the engine that implemented the work and credits Claude's review. `discard` deletes both the worktree and the branch.

The runner checks that the registered worktree is on the build branch at the expected commit before recording a review, starting a delegate turn, finishing or discarding. If this check fails after the turn gets its queue slot, restore the checkout and run `retry`. After a stopped or failed turn, you can also end as is if the worktree matches the last reviewed snapshot and no saved answer is waiting. If files differ, the runner lists them. Choose `retry`, `finish --unreviewed` or `discard`. Discard refuses finished and previously discarded builds.

If the build branch has moved, `finish` (including `--unreviewed`) and `discard` stop. In the build worktree, inspect the commits with the printed `git log --oneline <base>..<branch>` command. You can finish the branch by hand. To continue with the runner, save the current tip on another branch, run `git reset --soft <base>` in the build worktree, and rerun the original command. The soft reset preserves the index and working files.

When no mode or profile decides, a Codex build requests `workspace-write` for its worktree. A build stops on an explicit read-only choice. The summary lists ignored files that stay off the branch. `finish` keeps ignored work in the session folder, with the exceptions listed in [Verification](verification.md). It stops before committing if merging could overwrite ignored files in your checkout.

Changes made after approval come back as a new review round; see [Verification and integrity checks](verification.md#verification-and-integrity-checks). Instructions for Claude are in `references/build.md`.

### A real build: the plugin works on itself

The comparison between a commit and the approved version, new in [0.24.0](../CHANGELOG.md), was made this way. Claude wrote the specification, Codex implemented it, and Claude reviewed every round.

| Round | Codex worked | Claude’s review |
|---|---|---|
| 1 | 30 min | 8 issues, one of them High |
| 2 | 28 min | All 8 closed, 3 new ones |
| 3 | 24 min | All closed, approved |

**The High issue was Claude’s own mistake.** Its specification said to compare every commit made after the approval. Codex built exactly that, and the tests passed. During the review Claude tried everyday Git work: a merge, a rebase, a new message for the last commit. Each time the plugin raised a false alarm, because the branch already held older versions of the approved files.

Claude wrote down how to reproduce it and proposed another rule: look at what each `git commit` itself changed. In round 2 Codex fixed the issue and found more cases on its own, such as a branch switch within the same second. Claude called one of its choices better than the proposal, checked all the cases again and closed the issue. [Tests](../tests/commits.mjs) cover them now.

The approved files match [the commit](https://github.com/VScheglov/difftwice/commit/c934b86bf35c60de9db72b4b48c4dca62bc1d917) exactly.

**What the loop missed.** The verification label stayed `partial`, because the command log could not confirm every check. After the release a separate Codex audit found that the pane said “Ready to commit” when only some of the approved files were staged. That is fixed in 0.24.1.

## Audit mode

```
/difftwice:run audit                     “audit this with Codex …”, “have Codex check … and report back”
/difftwice:run audit --engine agy        “audit this with agy …”
```

A one-off report without negotiation: audit code, data, a reference document or a policy, without Claude spending tokens on answering every finding. Review mode fits poorly when Claude may not change the subject on its own, such as a reference document that changes only with your approval: almost every finding would come back to you. A build asks the delegate to make changes. An audit asks only for findings.

1. Claude writes the task: what to examine, which question to answer, the scope, what counts as a finding, and what goes into the notes (a ranking or a table).
2. The delegate works in the project directory (outside it with `--untrusted`) in `read-only` mode. The runner refuses other `--sandbox` values. Codex applies its read-only shell sandbox. agy denies `write_file`, and its shell commands can still write. The runner checks files after the turn and warns about changes without undoing them. In agy 1.5.10, MCP calls need an Antigravity grant in this mode. An ungranted call is denied and can leave the audit without a usable answer. The prompt forbids writes through granted tools. See [Security](security.md#security).
3. One turn produces a summary, findings A1…An (severity, location, evidence, recommendation, confidence), and what was and was not checked. Claude's summary gives one line per finding; everything else is in the session's `report.md`.
4. There is nothing to answer: `reply` and `review` refuse an audit. For another angle, start a new audit with a sharper task. Findings remain the delegate's claims: before relying on one, Claude checks it or tells you it is unverified.

The queue, the `/difftwice` pane (summary and findings), per-turn limits and `retry` work as in the other modes.

## Long turns, retries and parallel tasks

**Timing.** Claude runs `start`, `reply`, `review` and `retry` in the background. The terminal, desktop app and VS Code have no time limit for these commands. [Unattended sessions](configuration.md#unattended-sessions) (`claude -p`, Agent SDK, CI and cloud) stop them after at most two hours unless `BASH_MAX_TIMEOUT_MS` raises the cap. The runner itself has no per-turn limit unless you pass `--timeout-min N`. Remove an old limit with `retry --timeout-min 0` (or `reply` or `review`).

**Interrupted turns.** In any round, `retry` sends the full prompt and feedback again if the delegate never acknowledged them. It uses the existing conversation when available. Once delivery is confirmed, a short prompt continues the interrupted turn. For agy, `init` identifies the conversation. A `user_input` step or a later step confirms delivery. A resumed code review still covers its original snapshot. Codex can use a `.jsonl` or `.jsonl.zst` thread log in `~/.codex/sessions`. agy uses `--conversation` with its saved `.db`. If the conversation is missing, or you choose `retry --fresh`, the runner opens a new one and restores the task, issue ledger and current feedback for later rounds. Files already written stay on disk.

If a turn fails, stops, is cancelled in the queue or loses its runner, check `status`. After at least one completed round you can ask Claude to **End as is** when that option appears. Earlier answers stand and the report lists unchecked fixes. For code, review any files changed during the attempt before accepting them. If a build answer was saved, `retry` records it without another paid turn.

**Several tasks at once.** You can delegate several tasks; every build gets its own worktree and branch. At most ten delegate turns run at once on the machine (`DIFFTWICE_MAX_PARALLEL`); the rest wait in order in the queue (phase `queued`) and start by themselves when a slot frees up. Each running turn starts every MCP server in its engine's configuration, so ten tasks without a queue can mean hundreds of processes. A slot is held only while the delegate works, not while Claude reviews. In unattended sessions, queue time counts toward the background command limit.
