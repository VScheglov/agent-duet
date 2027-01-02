# Changelog

Notable changes to DiffTwice, newest first. It was called agent-duet before 0.25.0 and codex-duet before 0.13.0; older entries keep the names of their time. The version is the one in [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json).

## 0.25.2 (2027-01-02)

### Changed

- **A review started over the demo takes the pane.** Start a review, build or audit from the window where `/difftwice demo` is open, and the pane shows that task by itself. After that it follows your tasks as usual. An older task, another window's task or a refused start does not close the demo. If a task was already running when you opened the demo, the first row names it and opens it.
- **The demo shows the repeated check at once.** After either choice the result includes `C1 · check failed → passed`, and `3` opens both runs of that check. The next steps begin with `/difftwice doctor` and say what a real review sends, changes and uses.
- **`/difftwice doctor` gives whole commands for this folder.** When nothing is uncommitted, it offers the commits of this branch, the README or another file, and in an empty folder the demo and the practice project. When Claude Code cannot find Node.js, it explains how to install it or fix `PATH`. With no reviewer installed, the advice appears once and links to both.
- **A Codex that has never run is not a warning.** Once you are signed in, its default model and effort need no cache. A model or effort you chose is still questioned.
- **The README says more before the first real command:** what the marketplace question and the installation scopes mean, who can change your files, where the code goes and whose quota it uses.

### Added

- **[A small project for your first review](docs/guide.md#a-small-project-for-your-first-review).** Three short files with one bug let you try a real review without sending your own code. The commands that copy them make a new folder every time.

### Fixed

- **A build no longer hangs when a network drive stops responding.** At the end of a round the runner looks for programs that still work in the build's folder. On macOS this check could wait forever for a program stuck on a network drive, and the result of the round never appeared. Now it gives up after two seconds, says that it could not list the processes, and shows the result.

### Verified

- **The first steps from the README** in real Claude Code windows on macOS, on 2.1.356 and on 2.1.326, the oldest supported version: the demo, `doctor` and the start of a review, with and without Node.js. On 2.1.356 this version was also installed into an empty profile, and a 0.25.1 profile was updated to it. Its finished review still opened and matched the approved files. The answers of Claude and Codex were scripted.
- **What comes after the demo**, in the same kind of windows: two reviews in a row, Stop, a failed round, `verify` in two worktrees of one repository, and the practice project when the plugin had been installed for another folder only.

### Not verified

- On Linux only the automated tests ran, not a real window.
- In its present form, the practice project has been reviewed only by a scripted Codex.
- The fix for network drives was tested with a stand-in for `lsof` that cannot be stopped. A real drive caused the hang only before the fix.

## 0.25.1 (2026-12-28)

### Changed

- **How the review ended.** One line tells you who approved the work or whether you settled it, how many issues were resolved, which stayed open and how many fixes went back. It also says which checks passed. The pane, Claude's answer, `verify` and the report use the same numbers.
- **Starting with only agy.** If Codex is missing, Claude asks once whether agy may review your code and tells you it will go to Google. The reviewer changes only with your permission. `/difftwice doctor` shows how to use agy every time.

### Added

- **A warning for a failed test the delegate left out.** The runner looks for known test programs in the command log. A later pass of the same command in the same folder clears the warning. A failure reported for another folder does not.
- **Skipped checks that failed.** If the log shows that a check listed as skipped ran and failed, it counts as failed, and the delegate's reason is shown beside it. Rounds finished before the update are not checked again. [What the log can prove](docs/verification.md).
- A [form for reporting problems](.github/ISSUE_TEMPLATE/problem.yml) on GitHub.

### Verified

- **Upgrading on Linux.** After 0.25.0 came out, the upgrade from agent-duet 0.24.1 to DiffTwice 0.25.0 was also checked on Debian 12 arm64 in Docker with Claude Code 2.1.356. Both installations, from the GitHub marketplace and from a clone, kept the language setting. An older review was stopped and resumed, and an existing build was finished. The model answers were scripted.

## 0.25.0 (2026-12-28)

The plugin has a new name. Claude Duet is Anthropic's own agent, and several repositories are called agent-duet too. Your sessions, settings and builds [carry over](docs/configuration.md#upgrading-from-agent-duet).

### Changed

- **agent-duet is now DiffTwice.** If you have agent-duet, [two commands](docs/configuration.md#upgrading-from-agent-duet) move it to the new name with its settings. New installations come from `VScheglov/difftwice`.
- **Commands.** `/difftwice` opens the pane and takes `demo`, `doctor` and `verify`, like `/duet` before. `/difftwice:run` starts a review, a build or an audit, like `/agent-duet` before. If you type `/difftwice code`, you get the right command back and no turn starts.
- **Settings** are called `DIFFTWICE_*`. The `AGENT_DUET_*` and `CODEX_DUET_*` names still work.
- **Claude Code 2.1.326 or newer is required.** Older versions draw the pane plainly or leave it empty. On 2.1.300, the minimum until now, it stayed empty in 0.24.1 too.
- **Saved sessions stay in their folder.** Versions 0.13.0 to 0.24.1 moved the older one on the first run. Nothing moves now.
- **Rounds that run during the upgrade go on.** The pane shows and stops them. Commands with the old file name, `scripts/duet.mjs`, still work, and an open window keeps its tasks and the choices you made in the pane.

### Added

- `node scripts/count.mjs` counts how many of Claude's fixes were sent back in your own reviews. [Where 286 and 93 come from](docs/guide.md#where-286-and-93-come-from) explains the numbers in the README.
- If another skill or plugin already has a `/difftwice` command, the pane answers to `/difftwice-pane`.

### Not verified

- At release, the upgrade from agent-duet had been tried only on macOS. It was checked on Linux afterwards, see 0.25.1.

## 0.24.1 (2026-12-27)

The comparison with the approved version used to end with “Ready to commit”, even when the commit would have left out half of the approved work. Now it says what the next commit would hold.

### Fixed

- **The button and `/duet verify` look at what you staged.** They said “Ready to commit” when only some of the approved files were staged, and when a staged edit had never been reviewed. The answer now has a line for your working files and a line for the commit. It says how many of the approved files are staged and names the missing ones. Another version and edits outside the review are yellow. The commit line is green only if the commit holds the rest of the approved work and nothing else. You can still commit in parts.
- **A green answer is about the branch you are on.** “Everything approved is committed” now needs proof: this branch holds the approved version of every file, or held it before later work. If the work is on another branch, or a rebase or a squash merge combined it with somebody else’s edits, the answer names the files instead. Work undone with `git reset` counts as uncommitted again. A soft reset onto a newer branch no longer hides that the commit would take the newer work back. See [how commits are compared](docs/verification.md).
- **Matching files no longer hide a failed check.** `/duet verify` names the checks that failed in the last round, and the `verify` that Claude runs does too. Files whose local edits Git hides are named as well.
- **`/duet verify` answers for the checkout you are in.** From a linked worktree it could compare the review of another one without saying so. Now it only names the branches and folders that have a review. To compare one of them, pick it in the task list or use the button. The answer then says where the review comes from. A removed worktree no longer gets in the way.

### Added

- **[A real build](docs/guide.md#a-real-build-the-plugin-works-on-itself)** in the guide: how Codex and Claude made the commit comparison for 0.24.0, what the loop caught and what it missed.
- An icon. The plugin also passes `claude plugin validate --strict`, and GitHub now checks that on every push.

## 0.24.0 (2026-12-26)

After a code review, the pane now shows whether Claude committed the version that was approved. Until now only the files before the commit were checked.

### Added

- **What made it into the commit.** A green line says that everything approved is committed. Under it are any files in the same commit that nobody reviewed. If only some of the approved files went in, the pane lists the rest. The commit is never blocked: if another version went in, a yellow card names the files, and Claude gets a note to tell you and to commit the approved version or offer another round. The plugin checks every commit Claude makes in the 12 hours after the approval, including an amended one and one that was undone and made again. See [how commits are compared](docs/verification.md).
- **Compare it yourself.** Before a commit, click **Compare with the approved version** in the pane or type `/duet verify`. Both check your working files and what you staged. Use them after a commit made in a terminal or by a script too, because the plugin doesn't notice those on its own.

### Changed

- For a code review, `verify` also says what was committed and exits with 1 if it was another version. The report keeps the result.

### What to expect

- Whole files are compared. If you pull in a teammate's edits to the same file before the commit, or a commit hook reformats it, that counts as another version.
- A review approved before this update is compared only after its next round.
- Builds have no such line. There `finish` commits only the approved version.

## 0.23.0 (2026-12-26)

A closed issue now shows what became of the check that had failed. A review asks whether to continue only when a fix keeps failing, not whenever new issues turn up.

### Added

- **Failed, fixed, passed.** Before it accepts a fix, the reviewer is asked to run the command that showed the bug once more. The end of the closed issue's row says how that went, for example “check failed → passed”, “check failed → failed again” or “check failed → not repeated”. Expand the row to see the failure, Claude's answer and the rerun. The summary and the report say the same. The exit code comes from the command log, not from the reviewer's word, and only a run in the round that closed the issue counts. Try C1 in `/duet demo`. Plan, code and file reviews have this, builds do not yet. See [what counts as a rerun](docs/verification.md).

### Changed

- **A review counts as stalled only when a fix keeps failing.** A review or build used to stop and ask you when the number of open issues had not fallen for two rounds, even if every earlier issue had been fixed. Now one issue must also still be open after three fixes. The question shows how many fixes did not help. Disputes and the round limit work as before. See the [stop policy](docs/guide.md#stop-policy-scriptspolicymjs).
- **The pane leaves out tasks of other projects.** A review running in another project could push your own finished one out of the pane. Now another window's task appears only in the same project: a Git repository with all its worktrees or, outside Git, a folder with its subfolders. Your own tasks stay visible wherever they run.

## 0.22.0 (2026-12-26)

In Manual mode, one “don't ask again” now covers every round of a review or build. The rest closes an audit of 0.21.2: a build could lose an edit, a High issue could turn into Medium, and a failed test could pass for a clean finish.

### Added

- **A guide to [choosing a model](docs/engines.md#choosing-a-model)** for one review, one project or every session.

### Changed

- **Claude answers each round in plain text instead of JSON.** Claude Code can't check a command that contains JSON. In Manual mode it asked before every answer, and no rule could stop that. The new format has a section per issue and a line per field. An error names the line, the issue and the field. JSON still works.
- **Commands call the runner directly, without `node` in front.** The permission question now offers a rule for that runner command alone. It used to offer `node *`, which covers every script. The skill's own permission shrinks from any `node` command to this one script. [What runs in your sessions](docs/security.md#what-runs-in-your-sessions) says how long it lasts and gives a rule for all projects. `claude -p` in Manual mode needs that rule, or the loop stops after the first round.
- **`AGENT_DUET_MODEL` and `AGENT_DUET_EFFORT` apply to the default engine only.** A Codex model there used to stop a session started with agy. If yours name an agy model, set `AGENT_DUET_ENGINE=agy` as well. Without it they no longer take effect.

### Fixed

- **A build keeps edits that Git hides.** With Git's `core.ignorestat` on, `finish` could remove the worktree although an edit had not reached the branch. A code review now names files whose local edits Git hides, because the verdict does not cover them.
- **High no longer turns into Medium by accident.** When Claude's review of a build left the severity out, the runner recorded Medium and could end the build as approved. Now it keeps the recorded severity, refuses unknown values and asks for a reason before lowering an open Critical or High issue. The report shows every change.
- **A test that failed in the log counts as failed, even if it was reported as passed.** The decision, the line above the prompt and the notification show it. Before, only the open pane did.
- **The summary, the pane and `doctor` show the model Codex really used,** also when a project's `.codex/config.toml` or a resumed conversation decides.
- New files outside the folders of a sparse checkout no longer stop a review or build. This needs Git 2.34 or later.
- `status` and `verify` no longer copy new files, such as a fresh `.env`, into Git's object store.
- The README says that the commit block of a code review ends 12 hours after the review's last update.

## 0.21.2 (2026-12-26)

The result of a finished review no longer sits above the prompt after you have read it.

### Added

- **Hide a finished review or build from the line above the prompt.** The desktop app draws its own close button there, a terminal shows `✕`. Only the line goes away: the result stays in the pane, and Claude is told nothing. A running task and a question for you have no such button.

### Fixed

- **Your next message clears the result too.** It used to stay for ten minutes even after you had moved on. A review that ends while you are typing stays until the message after that.
- **“Continue the review?” no longer lists fixed problems as if they were still there.** The heading above fixes that nobody has rechecked now ends with “What was wrong:”.

## 0.21.1 (2026-12-25)

A check of the plugin through a newcomer's eyes: in a small terminal the demo hid its own buttons. It also closes three gaps in **End as is** and stops a running build from alarming you about checks that Claude handles.

### Changed

- **The question comes first.** Dispute cards, in the demo and in real reviews, start with the question and both choices. The reason for the stop and the two positions follow. In an 80×24 terminal `/duet demo` now shows both buttons without scrolling.
- **Failed checks of a running build are Claude's to sort out.** The pane shows one dim line, for example “Round 1 · Claude is reviewing · 8 checks failed”, which opens into the list. The yellow “Needs a look” card returns when the build needs your decision or has ended.
- After **End as is**, another round needs only `--max-rounds`: the answers already given are sent with it.

### Fixed

- **The demo shows what your choice did.** After scrolling down and pressing `1` or `2`, the result stayed out of view. The pane now returns to the top.
- **End as is works after a failed turn.** It also works after a stopped or cancelled turn, or a lost runner, once at least one round is complete. Before, only `retry` or `discard` worked. The runner refuses if a paid answer is waiting to be recorded, or if a build was left with edits nobody reviewed, and says what to do.
- **End as is no longer accepts a gap in your request silently.** If the reviewer said that something you asked for is missing but raised no issue, the question now tells you before you choose. The report records what you accepted.
- The “continue agent-duet” suggestion no longer appears beside a question for you.

## 0.21.0 (2026-12-24)

When a review stops although nobody disagrees, you now get one clear question. Before, the pane asked you to side with Codex or with Claude, showed Claude's technical notes as its position, and sometimes no position at all.

### Added

- **“Continue the review?”** When the rounds run out, or Codex keeps finding problems while Claude agrees and fixes them, the pane asks one question about the whole review. It says why the review stopped and lists in plain words what nobody has rechecked. Under each button is what it does: **3 more rounds** or **End as is**. A build asks the same way.
- **Claude answers first.** It fixes the new findings before you are asked, and no paid round starts until you choose.
- **End as is.** Ends a review or a build without another round. The report names the fixes nobody rechecked and the issues left open. `verify` checks the files you accepted, and `finish` records your decision in the commit. Nothing says that the reviewer approved.
- **Plain explanations.** The reviewer describes every open issue in one sentence for someone who does not read code. In a dispute both sides do. The technical answers stay in the issue rows and the report.

### Changed

- An ordinary `reply` at the round limit records Claude's answers and asks you. It used to fail.
- After **3 more rounds** the next question comes after three rounds. A stall used to stop the review again after every round.
- For `disputed` and `needs-user`, Claude has to name the outcome of its side and explain it in plain words.
- A review that the owner ended starts another round only with `--max-rounds`.

### Fixed

- A settled deadlock no longer stops every later round as a deadlock.
- The dispute card says why you are asked. If one side gave no label, its button still says what happens.

## 0.20.0 (2026-12-24)

Fixes from an audit before a wider announcement: a first build that works without setup, a review that survives `/clear`, and a stop when a new file looks like a secret or a merge would replace your files.

### Added

- **`--untrusted` for someone else's code.** A pull request or a downloaded folder can bring its own `.codex/config.toml`, `AGENTS.md` and skills. In a project you trust in Codex, it used them even with `--sandbox read-only`, including commands of MCP servers. With `--untrusted` Codex starts in an empty folder with a read-only shell and loads none of them. For reviews and audits with Codex.
- **`/duet close`.** Lists the open reviews of this window or folder. `/duet close <id>` ends one for good and keeps its report.
- **A stop before possible secrets leave.** A code review checks new files by name and content before storing or sending them, and names what it found. In a `secrets.yaml`, every value must look like a template or encrypted text. In a Kubernetes file this applies to the Secrets, and other objects are checked for passwords, tokens and common key names. `--allow-secrets` sends the files on your word.
- **Files changed while the reviewer worked.** The summary, the report and the pane name them, and approval does not cover them. The next prompt tells the reviewer that the edits may not be the author's. For edits and deletions the runner prints tested undo commands. New files are only listed.
- `doctor` shows whether Codex is signed in and which access it will get in this project.

### Changed

- **A Codex build asks for write access itself** when you have set none. Before, a first build in a project that Codex did not know ran read-only, used a paid turn and wrote nothing. An explicit read-only setting now stops the build before it starts.
- **`finish` keeps files that Git ignores.** They used to disappear with the worktree. Now they move to the session folder and are named. Caches, dependencies, links and large build output are still removed. Nothing cleans that folder later.
- **`finish` stops before a merge that would replace your files:** ignored files, a submodule, or untracked files in a sparse checkout. If the delegate linked `node_modules` or `data` to your folder, merging the branch replaced the real folder with a link to itself.
- The README and `doctor` no longer ask you to allow 12-hour background commands. The terminal, desktop app and VS Code have no limit. Unattended sessions still stop them after two hours by default.

### Fixed

- **A review stays in its window after `/clear`, `/branch`, `/resume` and a plugin reload**, with its decision buttons, Stop button, selected task and settings. Before, `/clear` lost it.
- **A failed or stopped review no longer blocks commits.** The guard also leaves linked worktrees and nested repositories alone, and its message says how to go on.
- **Builds work in projects with submodules.** `finish` failed for good once a submodule was checked out in the worktree. Now a clean checkout is fine. `finish` stops when it finds files, commits or stashes there that would be lost.
- **A paid answer is kept** when the runner is interrupted while Codex exits, and when Git cannot read the worktree after a build turn. The Stop button still discards the current answer.
- The line above the prompt says `Sent to Claude` once you have decided.
- Advice after a failure fits the failure: sign in, wait for the limit to reset, or wait for your word after a stop. The pane and `status` show the reason from Codex, not just an exit code.
- Node below 22 is refused before a paid turn, not after it.

### Upgrading from 0.19.0

- Let running rounds finish first. The new pane shows a round started by 0.19.0 as lost, although it still runs.
- Then run `/reload-plugins` or open a new session and ask Claude for `status`. Commands printed earlier still call 0.19.0, whose `finish` deletes ignored files.
- A build in a project Codex does not know needs Codex CLI 0.169 or newer. Older versions are now refused.
- `doctor` now exits with 1 when Node is below 22, or when Codex is your default engine and signed out.

### Not verified

- Checked on macOS with Codex CLI 0.179.0 and a local stand-in for the model. The pane was checked in a live Claude Code 2.1.356 window. No paid turn was run with the final code. The automated tests run on Linux in CI.
- agy was tested with a stand-in only.
- The secret check can miss secrets, such as a password in a new `secrets.py`. It reads new files, not edits to existing files or the old text of removed ones.

## 0.19.0 (2026-12-22)

Token counts in the pane: what each round really used, and what Claude spent on the task.

### Added

- **Claude's own tokens.** **Details** in `/duet` now has a totals line, such as `Tokens: Codex 646k + 13.4M cached · Claude 252k + 6.5M cached`. Claude's part counts the turns that began while the task was waiting for Claude, subagents included. Writing the specification and turns triggered by your decision are left out. `≥` marks an incomplete count, for example when several tasks were waiting for Claude at once. The counters are kept by round in `claude-usage.json` in the task's folder: numbers only, no text. Tasks from earlier versions have no Claude figure.

### Fixed

- **A round shows its own tokens.** Codex and agy report a running total for the whole conversation, and the pane showed that total as if one round had used it. For Codex it also included everything read from the cache. In a real five-round review the third round read `11.5M tokens`; it now reads `103k tokens + 2.9M cached`. The first number is uncached input plus output, the second is cache reads, and both mean the same for Codex and agy. Saved sessions are recalculated when the pane shows them.
- Counts from 999,500 now read `1.0M` instead of `1000k`.

### Not verified

- The Claude count was checked in tests and on Claude Code's test kit, not in the live app.
- The change was not run on Claude Code 2.1.300, the oldest supported version.
- The counts do not measure cost.

## 0.18.5 (2026-12-21)

A smaller prompt when a plan or file review has to start a new conversation.

### Fixed

- **A restored plan or file review sends each document once.** When a later round ran in a new conversation, after `retry --fresh` or because the engine's log of the thread was gone, the prompt carried every reviewed document twice: once in the restored first-round context and once in the current round. Both copies came from the same snapshot. The document now appears once, after the changes since the previous round. In a test with a 41 KB file the prompt went from 98,791 to 57,699 characters. The first round, ordinary later rounds, code reviews and builds send the same prompts as before.

### Not verified

- The sizes were measured in characters with a test delegate. The effect on billed tokens was not measured with the real Codex or agy.

## 0.18.4 (2026-12-18)

Findings from the audit of 0.18.3: a test result that a shell trap could fake, `doctor` settings that `start` refused, processes that outlive a build turn, and a demo that is easier to use on a small terminal.

### Fixed

- **A trap or noexec never confirms a test.** In `set -e; trap "exit 0" EXIT; node --check app.js; node --test smoke.js`, a syntax error ends the shell and the trap turns the exit into 0, so the test never ran and was still confirmed as passed. `set -n; npm test` runs nothing and exits 0. When a top-level part of a command sets a trap or turns on noexec (`set -n`, `set -o noexec`, `setopt noexec`, `unsetopt exec`), every check matched to that command stays `unconfirmed`, passed or failed. A script that sets a trap inside itself, such as `sh test.sh`, is still an ordinary check.
- **`doctor` refuses what `start` refuses.** It now uses the same rules for an agy effort that does not exist or conflicts with a model's fixed level, an invalid `AGENT_DUET_SANDBOX`, a sandbox mode that conflicts with `default_permissions` or `permission_profile` in Codex's `config.toml`, and an invalid `AGENT_DUET_TIMEOUT_MIN`. `doctor` still never runs agy and never uses the network. An engine that is neither installed nor selected is shown as `info`, not installed and optional, instead of a green check, and does not change the exit code. In a directory with nothing to review, `/duet demo` is suggested in a sentence of its own.
- **Two decisions with the same words stay two decisions.** The same scope decision recorded in two rounds used to collapse into the later one in `status`, the report and the prompt after `retry --fresh`. Each round's decision is now kept.
- **`/duet stop` works after a crash.** When the runner was killed and its delegate was still running, the pane said it could not verify the process, while `stop --session <id>` could stop it. The pane now hands the stop to that command, which verifies the group itself and keeps the round for `retry`. If the remaining processes cannot be verified, the pane shows the runner's explanation and the command to run by hand. A PID that now belongs to another process is still refused.

### Changed

- **Builds warn about processes left in the worktree.** Codex runs every shell command in a process group of its own. It ends those groups when it is asked to exit and at the end of a turn, so an ordinary Stop and a killed runner leave nothing behind. A process that detaches itself, or a command left running when Codex itself was killed, can outlive the turn and change files after the snapshot. After every build turn, before a `retry` or the next round starts the delegate, and after `stop`, the runner now lists the processes still working in the worktree, by PID and program name only. It never signals them. Wait for them to exit or stop them yourself. This narrows what 0.18.3 promised: the runner stops the delegate's own process group, not every process started from it. `review` and `finish` still compare the worktree with the reviewed tree, so such a change cannot reach the commit unnoticed. The build prompts now ask the delegate to stop its servers, watchers and daemons and never to detach a process.
- **The demo starts with the question.** `/duet demo` asks for keyboard focus, so `1` and `2` can work at once. The C3 question and both buttons now come before the C1 and C2 history, as in a real review, so a small terminal shows them first. A short hint explains the keys and that `/duet` leaves the demo. A real task started during the demo appears right below the hint. The README cards were redrawn.
- `doctor` shows the sandbox mode and the per-turn limit with their sources.

### Not verified

- The native Linux path runs only in CI on Ubuntu.
- The demo's keyboard focus was checked in tests, not in the live app.
- The leftover-process warning was checked with the real Codex 0.177.4 against a local mock model and with test delegates; agy only with a test delegate.

## 0.18.3 (2026-12-17)

Findings from the audit of 0.18.2: what a newcomer sees first (the demo, the README, `doctor`) and six defects in the runner.

### Fixed

- **`/duet demo` matches a real review.** The demo now stops at the end of round 3, the first round in which the shipped policy can hand C3 to you. After a pick, the receipt, the expanded C3 and Details all show the same decision and phone number. Claude's original position stays as its dispute and is no longer labelled as your decision. Nothing keeps asking for a decision you already made. C3 stays open, 2 of 3 closed, because a real review would close it in round 4. A test replays the same three issues through the real runner, so the two cannot drift apart.
- **README commands can be copied whole.** One command per block, without trailing comments. In any `/duet` command, a word starting with `#` now begins a comment: `/duet demo # try it` opens the demo instead of the usage text. The introduction says that Medium and Low findings can stay open after approval and that the report lists them.
- **Old cards cannot answer while the demo is open.** A late click or hotkey from a real task's earlier card saves nothing and sends nothing.
- **A killed runner leaves no old writer behind.** If the runner was killed and the delegate then exited, a background process it had started could live on and overwrite the files of the next round. The group leader now ends its own group when the delegate exits and the runner is gone. If the leader is gone too but its group is still there, `retry`, `reply`, `review`, `finish`, `discard` and a new `start` in that worktree refuse, name the processes (pid and program only, never arguments) and signal nothing. `stop` now also works after a crash: it ends a verified group and keeps the round, the branch and the worktree.
- **A test that never ran is not confirmed as failed.** In `set -e; node --check app.js; npm test`, a syntax error ends the shell before the test, yet the failure was credited to `npm test`. When `set -e`, `set -u`, `setopt errexit`, `emulate` or `trap` may have ended the sequence early, the last command stays `unconfirmed`. `set -e; npm test`, with nothing in between, is still confirmed, and so is any successful last command.
- **Every scope decision you make reaches later rounds.** A second decision used to replace the first in the next prompt, `status` and the report. All of them are now shown in order with their rounds, also after `retry --fresh`. If two conflict, the later one applies. Sessions from 0.18.2 show their earlier decisions too.
- **`doctor` agrees with `start`.** It resolves model and effort as `start` does, including `AGENT_DUET_MODEL` and `AGENT_DUET_EFFORT`, and shows where each value comes from. It fails on a model or an effort that `start` would refuse, and on a missing `ps`. It warns when only the index differs from HEAD, because a review would find nothing. A model from `config.toml` that is not in Codex's cache stays a warning: it may belong to your own provider, and `start` accepts it.
- **A failing `post-checkout` hook leaves nothing behind.** A build that could not start kept its branch and a worktree registration, so the next `start` with the same `--branch` failed. The runner now removes exactly what this session created. If it cannot, it keeps the session and prints the `discard` command. The error names Git's exit code and the likely cause.
- **At the round limit, the next step is the real one.** In a build deadlock the summary suggested raising the limit, which was accepted and started nothing. It now says that the dispute needs your decision. More rounds without a decision are offered only where they really start a round. The stop policy is unchanged.

### Changed

- `doctor` runs ten checks instead of nine: the new one reads the runner's own process identity with `ps`.
- `/duet` commands with extra or unknown words, such as `/duet stop now` or `/duet sound typo`, return the usage text. They used to act on the first word.

### Not verified

- The native Linux path runs only in CI on Ubuntu.
- The demo and the new `doctor` lines were checked in rendered frames and tests, not in the live app.
- Known and left for later: a queue ticket whose pid now belongs to another live process, a state directory inside `--separate-git-dir` within the project, and the pane showing a runner started by a relative path as failed.

## 0.18.2 (2026-12-14)

The last group of findings from the first audit of 0.13.0 (package 6): queue slots on Linux, a delegate left behind by a killed runner, a polite Stop, data boundaries in the prompts, and Codex settings.

### Fixed

- **Queue slots hold under contention on Linux.** Without `O_EXLOCK`, a slot is a pid file. Two runners that both saw a dead holder could both remove the file, and the slower one could delete a reservation made just before. More turns than `AGENT_DUET_MAX_PARALLEL` then ran. A reclaimer now first publishes a claim marker, so two overlapping claims always see each other. A reservation appears in one atomic step with its pid already inside. A live reservation is never removed by another process. Waiting turns no longer count free slots by taking them, so a turn far back in the queue cannot take the slot of the turn at the head. Only the head of the queue takes a slot, and the queue keeps its order. The session lock on Linux is also reclaimed automatically once its holder is gone, so you no longer delete a stale lock by hand after `kill -9`.
- **A killed runner leaves no second writer.** The delegate now starts under a small leader process, `scripts/delegate.mjs`. The runner saves that process group's identity (group, start time and command) before Codex or agy starts. If the runner is killed with `kill -9`, the delegate can live on. `retry`, `reply`, `review`, `finish`, `discard` and a new `start` in the same build worktree then find it and stop it before going on, and they say so. Nothing is signalled unless the identity still matches. `status` and the pane no longer report a running round from a stale or reused pid. A start killed before its first round shows as an interrupted start; `discard` removes it, including a build's worktree and branch.
- **A repeated `reply` or `review` after a crash cannot record the same answers twice.** The answers and the start of the next round are now saved in one write.
- **Reviewed material cannot pose as instructions.** Every block in a prompt is delimited with a random token chosen per prompt. Inputs from the architect, the author and the owner (the spec, the audit task, the review, the owner's rulings) sit in `INPUT` blocks. Reviewed files, diffs and changes between rounds sit in `DATA` blocks, which the delegate is told to treat as untrusted evidence. A reviewed file can no longer close its block and forge an owner ruling. A quote in a file name no longer breaks its attribute. In later rounds the changes come after the rules, not before them.
- **Codex display names with spaces work**, for example `--model "GPT-6.1 Terra"`.
- **`config.toml` is read correctly.** Only keys before the first real table count. Multi-line arrays, single-quoted strings and trailing comments are handled.

### Added

- **`duet.mjs stop --session <id>`.** Asks the runner to stop the current attempt, running or queued, and waits up to 15 seconds for its answer. Exit 0 means stopped, 3 means nothing to stop (the turn had already ended), 4 means no answer in time. A turn that had already finished keeps its reply. The pane's Stop and `/duet stop` now use it, and send TERM only to runners older than this release.
- **A clear refusal for Codex permission profiles.** With `default_permissions` or `permission_profile` at the top of `config.toml`, Codex refuses an explicit `--sandbox` mode. This is true of 0.177.3 too. `start` now refuses that combination at once and names the key. A failed turn with that error names it too, and `doctor` shows the key.

### Not verified

- The native Linux path runs only in CI on Ubuntu.
- A 0.18.1 runner and this one sharing the same state directory were not tested together. The 0.18.1 runner keeps its own reclaim race until it is upgraded.
- The new prompt blocks were checked on generated prompts and test delegates, not with live models.

## 0.18.1 (2026-12-13)

A short README that leads with the decision you make; the reference moves to `docs/`.

### Changed

- **The README is a one-minute introduction.** It opens with what the plugin is for (Claude fixes, Codex rechecks, you make only the calls they can't), a still frame of the decision card from `/duet demo`, the install command and the first four commands to run, the three ways to use it, and why you can trust the result. It is about 430 words in English, down from about 9,300. The Russian and Chinese READMEs follow the same plan.
- **The reference lives in `docs/`.** Eight pages in each of the three languages: the guide, the pane, verification, engines, configuration, security, troubleshooting and development. The text moved as it was; only headings and links changed. Links to sections of the old README now lead to these pages, including the `doctor` hint for the 12-hour background setting.
- **New README images.** `assets/decision-card.svg`, `.ru.svg` and `.zh.svg` are drawn by the pane's own code from the built-in demo, with `node assets/capture/pane.mjs --cards`. The animated pane image moved to the pane page.

### Added

- A documentation check in `tests/run.mjs`: every relative link and anchor in the Markdown files resolves, the three languages have the same pages and sections, and the English README stays under 600 words.

## 0.18.0 (2026-12-13)

Try the decision card before your first review, and check your setup without spending a turn.

### Added

- **`/duet demo`.** Opens the `/duet` pane on a built-in example: a review of a CSV contact import that stopped at one disputed issue. Two rows share an email address; Codex wants the phone from the CSV, Claude wants to keep the number someone corrected by hand. The first screen also says what became of the other two issues: a crash Claude fixed and Codex rechecked, and a claim Codex withdrew after Claude pointed to an existing test. Pick a side with a click or `1`/`2` to see the receipt and what a real review would do next. The example is drawn by the same code as real sessions. It needs no second account, spends no tokens, writes nothing and sends nothing to Claude. Leave it with its button, by choosing a real task, or with the Pane button above the prompt.
- **`duet.mjs doctor` and `/duet doctor`.** Nine checks without calling a model: Node, Git, Codex (its version, and whether the model in `config.toml` is in your account's model cache), agy (found, and the model its settings name), the default engine, the state directory, what a code review here would cover, the background timeout and the delegate's language. Every warning comes with the next step. It writes nothing, makes no network request, runs Codex only as `codex --version` and does not run agy. `doctor --json` gives the same result as JSON; exit code 1 means a check failed. `/duet doctor` shows the result in the interface language.

### Changed

- `start` checks that the engine's executable can be found before it creates a session. If not, it names the other engine when that one is installed, and `doctor`.
- When a code review finds nothing to review, the message suggests `--base <ref>` (when a ref with changes is found), `--kind file` or `/duet demo`.
- With no session to show, the pane offers the demo as a button and names `/duet doctor`.

## 0.17.4 (2026-12-13)

The rest of the re-audit of 0.17.2: six fixes around failed checks, the last round and the command line.

### Fixed

- **A failed check is called a reproduction only when the reviewer says what it shows.** Since 0.17.2 every confirmed failed check of a running review appeared under “Codex reproduced bugs”, a test runner that is not installed included. A reviewer's check now carries an `issue` field. The calm block holds only failed checks that the reviewer linked to an open issue and explained, and each row starts with the issue id. Every other failure is back in “Needs a look”; a command that exited 126 or 127 is described as one that could not run.
- **Any decision made with no round left asks about the round.** The card collected every pick and named the extra round only when the round limit was the reason for the stop. An issue parked for you on the last round, or a deadlock reached there, still told Claude to fix it without permission for another round, and the runner refused the reply. The card now goes by the rounds that are left, and issues parked for you are part of the same card.
- **“Accept as is” at the round limit can be recorded.** With an open issue that a finished review may keep, the runner refused the ruling for want of an answer on that issue. A reply that carries only the ruling is now recorded without a new round, and the stop policy decides again.
- **A decision is sent only for the task on screen.** After a switch to another task, a key or a click that reached a drawing of the first one still sent a decision on it.
- **`start` refuses options its kind does not use.** `start --kind code --branch x` was accepted and the branch ignored. Each option is now checked against the kind before the session is created. The refusal for `--branch` names `--base` for comparing with another ref.
- **`verify` of a closed session no longer offers `reply`.** It says that the session is closed and how to start a new review or build.

### Changed

- `--max-rounds` with `--kind audit` is a usage error; it used to be ignored.
- Review replies carry `issue` on every check. Replies and sessions without it work as before: their failed checks are plain failures.
- The usage text of `start` lists the options kind by kind.

## 0.17.3 (2026-12-13)

Three fixes from a re-audit of 0.17.2.

### Fixed

- **A button no longer offers an outcome its side has moved on from.** When a side answered an open issue again without naming an outcome (for example, the author disputed with “Lowercase every name”, then changed the code and answered `fixed`), the button still showed the earlier words, and a click sent them as your decision. Now only the outcome given with a side's latest position counts. Without two current outcomes the buttons name the sides only and the pane invites you to answer in your own words. A pick made for an outcome that has since changed is dropped. Sessions stored by 0.17.2 are corrected when they are read.
- **An empty `--session` is refused.** `discard --session ""`, as an unset variable in a script produces it, searched for the session of the current directory and could delete the only matching build. A `--session` with an empty or whitespace-only value now ends with exit code 2 before any session is looked up, in every command. Leaving the option out still finds the only session of the directory.
- **A passing check clears only the failure of the same run.** Two checks reported as `npm test`, one failing in `backend` and one passing in `frontend`, were taken for one command run twice, and the failure disappeared from the `Decision:` line and from the pane. A pass now clears an earlier failure only when the command log shows the same command, in the same working directory where the log records one, later in the log. The runner and the pane are tested against one table of cases.

### Changed

- The prompts tell the delegate to put the directory into the command when a check runs elsewhere (`cd backend && npm test`). Codex does not record a command's working directory, so two identical commands are taken to have started in the session's directory.
- An empty `choice` in a reply or a review now retires that side's earlier outcome. To keep an outcome through a continuing dispute, repeat it.

## 0.17.2 (2026-12-13)

The card that lists the delegate's checks can be read.

### Fixed

- **The checks that need a look are a list.** The “Needs a look” card showed every such check in one paragraph, joined by semicolons, with the command almost in full. Each check is now a row: what the delegate said about it, then, dimmed, the status, a short name of the command and the exit code. A line above the rows says how many checks there are and what is wrong with them, for example “The command log does not confirm 18 checks”. Three rows are shown, and a button opens the rest.
- **`env -i` no longer makes a check unconfirmed.** A check the delegate ran as `env -i python3 …` was found in the command log and still marked unconfirmed, because any option of `env` was treated as able to hide the exit code. `-i`, `--ignore-environment`, `-u NAME` and `--unset=NAME` only shape the environment and are now passed over. `-S`, which runs a string, still leaves the check unconfirmed. Receipts already stored in a session are not recomputed.
- **Inline scripts are named, not quoted.** A command such as `python3 -B -S -c '…'` is described as “runs a Python script”, and `python3 -B -S -m unittest …` as a test run, in the rows, in the “Now” card and in the recent commands. Before, interpreter options in front of `-c` or `-m` left the first 70 characters of the source on screen.

### Changed

- **A reviewer's failing probe is evidence, not an alarm.** While a review is running, a check the reviewer ran to reproduce a defect (it exits non-zero, and the log confirms it) no longer appears in “Needs a look”. The pane shows a folded line near the issues, for example “Codex reproduced bugs in 12 checks”, which opens into the same rows. A check that contradicts the log, or that the log does not back, still warns. So does a failed check of a build or of a finished review.
- “Confirmed N of M” counts every run the command log backs, including confirmed failures. Skipped checks are listed on lines of their own.

## 0.17.1 (2026-12-12)

The last five findings of the review of 0.16.0, and two fixes found on the way.

### Fixed

- **At the round limit the pane asks for every decision and for the round.** When a review or a build stops at its round limit, the decision card collects your choice on every listed issue before anything is sent. If a choice changes the work, the button says what it allows, for example “Send and allow round 3”; otherwise it reads “Send final decisions”. The request card says the same about “Require the request”. The runner's summary prints both commands for Claude, and you can still simply allow more rounds without ruling on each issue. Nothing raises the limit on its own. Before, the card let you send one decision of two and told Claude to continue, and the runner then refused.
- **A queued turn cannot lose its place.** A queue ticket now appears together with its process id, and a waiting turn that finds its ticket gone publishes it again. Before, another process could remove a ticket in the moment between its creation and the write of the id, and the turn waited beside a free slot.
- **A state directory inside the project is refused unless Git ignores it.** With `AGENT_DUET_HOME` inside the repository and visible to Git, session files entered the reviewed content and `verify` failed right after an approval. `start` and the later commands now refuse and name the two ways out: an ignore rule, or a directory outside the repository. A directory inside `.git` needs no rule.
- **`Model:` names the model a finished round ran on.** `status` and the summaries took it from the current `config.toml`, so a finished round was attributed to a model configured later.
- **Each window keeps its own language.** The pane language is now published per Claude session, so a review started from an English window no longer gets the language of a Russian window opened later. The shared file stays as the fallback outside Claude Code.
- **The Pane button shows a pane that is open but out of sight.** With the side area hidden, the Pane button above the prompt, the Duet button in the footer and `/duet` did nothing, because Claude Code only retitles a pane that is already open. They now open it anew, and say why when it cannot be placed.
- **Two sessions started in the same second no longer collide.** A session id is the start second plus four random hex digits, and a `start` that drew a taken id failed with `EEXIST`. It now draws another.

### Changed

- At the round limit a single disputed issue is no longer sent by one click: you pick a side, then send.
- Per-session language entries live in `.pane-languages/` in the state directory and are removed after 30 days without an update.

## 0.17.0 (2026-12-12)

The decision buttons say what each choice does.

### Added

- **Outcomes on the decision buttons.** Each side of a dispute now names, in a few words, what you get by taking its side. The `/duet` pane puts those words on the two buttons, with the side's name: “Codex · Keep names as entered”, “Claude · Lowercase every column”. Before, the buttons read “Codex is right” and “Claude is right”. The request card does the same when the deciding check names its two outcomes, such as “Add the JSON export” and “Ship with CSV only”.
- The message the pane sends to Claude, and the receipt shown afterwards, name the outcome you picked. In chat, Claude offers the same two outcomes as the options.

### Changed

- When a side gave no outcome, the buttons stay as they were, and a line under them invites you to answer Claude in your own words.
- Review and build replies carry new fields: `choice` on issues and answers, `require` and `accept` in `request_check`. Replies and sessions without them work as before.
- The outcomes are written by the models. The prompts ask for a neutral action of at most 40 characters, and both positions stay above the buttons.
- The decision frame of the README image shows the new buttons.

## 0.16.2 (2026-12-12)

Three more fixes from the review of 0.16.0, and a correction to the language rule of 0.16.0.

### Fixed

- **A finished review does not look clean when a check failed.** When the last delegate turn has a confirmed failed check that no later run of the same command put right, the status chip, the task list, the band, the minimized widget and the notification say so, for example “Review complete · 1 check failed”, in the warning tone. The `Decision:` line, `status` and the report give the number of failed checks and their commands. Before, only the full pane showed it.
- **The command `verify` prints can be run.** It lists every open issue with a place for the answer, and at the round limit it carries `--max-rounds`. Before, it always printed `"responses": []`, which a session with an open issue refuses.
- **A discarded build says so.** `status`, `report` and the report file give the outcome as discarded, keep the review's last decision on its own line, and say that the branch and the worktree were deleted. Before, the report still read `Outcome: done`.
- **The delegate's language stops at the project's files.** Since 0.16.0 the delegate writes to you in the interface language, and it also wrote code comments and test names in that language. Now the session language covers only what the delegate tells people about the work. Code, comments, test names, documentation and commit messages follow the language the project's files already use.

### Changed

- The plugin's own tests are in English again: the test names and fixtures that 0.16.1 added in Russian were translated.

## 0.16.1 (2026-12-12)

Four fixes from an independent review of 0.16.0, and one for the session history.

### Fixed

- **`finish` keeps a staged version.** `finish` and `finish --unreviewed` refuse when a path's staged content differs from the working file. They name the paths and leave the branch, the index and the worktree as they were. Before, `finish` staged everything again and the staged version was lost.
- **Options are checked.** Every command accepts only its own options. A misspelt option, or one that belongs to another command, ends the call before a session is locked or an engine is started. `--sandbox` on `reply`, `review` or `retry` used to be accepted and ignored; now the refusal names the mode the session runs in. Round summaries and `status` show the sandbox mode.
- **A question left for you stays yours.** In a build, the implementer's answer to an issue parked for the owner no longer releases it. Only your decision does.
- **The pane asks the question that stopped the loop.** When a narrowed request stops a session while unrelated issues are open, the pane shows the request check of the round that decided it, with two buttons: require the request, or accept the result as it is. Before, it showed the side-picking card of an unrelated issue. The band, the footer, the widget and the notification name the request too.
- **An issue keeps the wording it was raised with.** A later reply of the reviewer used to replace an issue's text, and the first wording was lost. The session history now keeps each wording, and the report shows the first one when it differs.

### Changed

- `list` refuses `--session`, which it never read.

## 0.16.0 (2026-12-03)

The delegate now writes in your interface language, and the pane's settings say what they do.

### Added

- **The delegate writes for you in the interface language.** Codex and agy write their progress notes, summaries, questions, findings and issue text in the language of the `/duet` pane: English, Russian or Simplified Chinese. Before, they followed the language of the specification, task or subject, so an English spec gave English notes in a Russian pane. Code, commands, paths and quoted lines stay as they are. `start --language en|ru|zh` or `AGENT_DUET_LANGUAGE` sets the language for one session. Where the pane has not run and neither is given, the old rule applies.

### Changed

- **Sound is off by default.** A choice you already saved is kept.
- **Settings you can read.** Three settings, each with a plain name and a one-line hint: the line above the prompt, notifications (they were “toasts”) and sound. They sit in one card with their switches in one column. The score switch is gone: the issue counts are always shown in Details, and `/duet score on|off` now only says so.
- The card of a running round no longer shows the host's untranslated “Running...”.
- On a new installation the pane module creates the state folder when a session starts, to leave its language there for the runner.

## 0.15.2 (2026-12-02)

The remaining findings of the Codex audit of 0.15.0.

### Fixed

- **Quotes.** A multi-line quote is checked as one contiguous fragment. Before, one matching line was enough for `ok`. When the fragment is absent but one of its lines of 12 characters or more is in the cited file, the quote gets the new mark `partial:<L>`, shown as a quote problem in summaries, the report and the `/duet` pane.
- **`revise` never ends in `DONE` by itself.** A plan or file review whose reviewer returns `revise` with no issues no longer finishes. The runner asks the reviewer once for specifics, and a second empty `revise` comes to you. Code reviews and builds already came to you in that case.
- **Build turns check their worktree.** `review`, `retry` and a turn that waited in the queue verify the build worktree and its branch before the delegate starts. After a manual branch switch the turn is refused instead of writing there.
- **Large plans and files.** When documents are too large to put in the prompt, the delegate reads the copies saved for the round, the same ones its quotes are checked against. Before, it read the live files.
- **Staged changes.** When the working files match the base while a different version is staged, `start` names those paths and says how to review them, instead of answering `nothing to review`. A review of partly staged paths says which version it covers.
- **Snapshots survive `git gc`.** Each round's snapshot of a code review or a build is held by a ref under `refs/agent-duet/<session>/` in the reviewed repository. The refs are removed on `finish` and `discard`, and `start` prunes those of sessions that are gone or idle for 30 days. If a snapshot is lost anyway, the runner says so and how to go on.
- **The pane keeps a request to you.** A task of your Claude session that waits for your decision stays in the pane, the band and the footer after 12 hours.
- **Session folders are private.** New ones are created with mode `0700`, and older ones are tightened when loaded.

### Changed

- `start --kind build` and `start --kind audit` refuse `--focus`, which they used to accept and drop. Put the focus in the specification or the task.
- The README names every case in which the loop comes to you, and says that the engine CLIs send your code and prompts to the model provider you chose. The plugin itself still sends nothing.

## 0.15.1 (2026-12-02)

Fixes for the three most serious findings of an independent Codex audit of 0.15.0.

### Fixed

- **A failed build keeps its work.** A failed build in the `/duet` pane now gets **Hide** instead of Dismiss. Hide removes the failure from the pane, the band and the footer of your Claude session and changes nothing on disk: the branch, the worktree and the session stay, and the task comes back when it is retried. Since 0.14.0, Dismiss on a failed build ran `discard`, which deletes the build's branch and worktree. Audits and reviews keep Dismiss, which closes the session and keeps its files.
- **An unsettled request gap blocks approval.** In a build, an ordinary approval needs `matches` from both the implementer and Claude; `narrowed` or `unclear` from either side comes to you. In a review, a reported `narrowed` holds the session until a later check reports `matches` or you rule on it, and an `unclear` in between no longer clears it. Your ruling settles what was reported up to and including its round, so a new gap in a later round comes to you again. Before, one ruling switched the check off for the rest of the session.
- **Heavy checks run on the reviewed code.** In a code review with a writable sandbox, each round's prompt carries a command that copies that round's snapshot into a temporary directory, new files included, without writing to the repository. The earlier hint, `git worktree add`, checked out `HEAD`, so a test could pass on code that was not under review.

## 0.15.0 (2026-12-01)

A redesigned `/duet` pane: what is happening and whether anything is asked of you is visible at a glance.

### Changed

- **Status first.** The pane opens with the task in plain words (“Code review”, “Build”, “Audit”) and a status chip beside it. The session id, the policy's decision line, the scoreboard and the round history share one folded Details section.
- **Decisions in a card.** A deadlock shows the issue, both positions and the two choices in one card. For a single disputed issue, click a side, or focus the pane and press `1` or `2`, and the decision goes to Claude at once. With several issues, pick a side on each and send them together. An answered card shows which side you sent, so a second press sends nothing.
- **A running round** shows the delegate's current action, its latest words and its plan in one card.
- **Issues** show their severity and status as marks, with one progress line for how many are closed. Empty blocks are not drawn.
- Colors come from your Claude theme. The pane uses the host's native progress bar where the surface has one.
- The plugin now requires Claude Code 2.1.300 or newer. On a host that refuses the new layout, the pane falls back to a plain view instead of disappearing.

### Added

- A minimized desktop pane shows the current action, the pending decision or the outcome in two lines.

## 0.14.1 (2026-11-20)

### Fixed

- The module no longer sets a host status line. The desktop app prefixes a status with the plugin's name, so it read “agent-duet agent-duet …”, and it repeated the footer label.
- An agy model slug already ends in its level (`gemini-4-neon-xhigh`), so the status band and the task list no longer append the level a second time.

## 0.14.0 (2026-11-20)

This release fixes the findings of two independent audits of the whole plugin, one by Codex and one by agy, and of agy's review of the agy engine and the rename. The fixes were built in batches through agent-duet itself: Codex implemented, Claude reviewed.

### Added

- `discard` closes audits and reviews, not only builds. It deletes nothing and records who closed the session, when and from which phase. A failed task in the `/duet` pane gets a **Dismiss** button.
- When agy denies an MCP tool in a read-only turn, the error names the tool and lists the ways out: grant it in Antigravity, forbid MCP in the task, or run the task with Codex.

### Fixed

- **Retry.** A retried round resends its full prompt when the delegate never received it, instead of a bare “carry on”. An approval after a resumed turn covers the tree that was submitted, not a later one. Codex recovery handles `retry --fresh`, a missing thread log and compressed logs.
- **Approval.** A `revise` verdict with no open issues no longer produces an approval.
- **Finishing a build.** `finish` and `discard` check that the worktree, the branch and its tip are the ones the session created. `finish` keeps edits that a commit hook left unstaged and sends them back for review. `verify` also checks staged content. The runner ignores inherited `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE`. A failed or stopped build can be discarded.
- **agy engine, against agy 1.5.10.** Command lines that agy clips in its event stream are recovered, so long checks can be confirmed. A turn that answered after a soft denial keeps its answer. A family-only model choice shows the model agy actually picked. The runner never opens a browser sign-in window on its own.
- **Commit guard and pane.** Every active session is guarded, not only the 30 newest. Worktrees reached through a symlink are guarded. The guard reads more shell forms: exclusive branches, loops, here-strings, `env -S`, `pushd +N`, repeated `!`. The Stop button verifies that the process is this session's runner before signalling it. A confirmed failing check stays visible when the receipt is `executed`.
- **Receipts and quotes.** A check is confirmed only by the exact command with its own exit; `sh -c '… || true'` and similar forms stay unconfirmed, and one command event confirms one claim. A quote on a wrong or invented path is marked `MISSING` or `other_file`, and multiline quotes match CRLF files.
- **Rename.** Empty `AGENT_DUET_ENGINE` and `AGENT_DUET_SANDBOX` clear the old `CODEX_DUET_*` values. An interrupted move of the state directory is repaired on the next run.

## 0.13.0 (2026-11-14)

### Changed

- The plugin is now **agent-duet** (it was codex-duet): the command is `/agent-duet` and the variables are `AGENT_DUET_*`. Old sessions, preferences, `CODEX_DUET_*` variables and `codex-duet/` branches carry over without manual steps.
- `finish` keeps a Conventional Commits title as the commit subject, and the commit body names the engine that implemented the work.

## 0.12.0 (2026-11-14)

### Added

- **agy (Antigravity CLI) as a second engine**: `start --engine agy`, in all five modes. Models are chosen as a family plus a level. Read-only is a promise in the prompt plus a file check after the turn, since agy has no enforced read-only mode.

## 0.11.2 (2026-11-04)

### Changed

- The verification note is calmer: what the delegate did not check is a plain note, and only a failed or unconfirmed check draws attention. Repeated runs of one command are matched in order.

## 0.11.1 (2026-10-29)

### Fixed

- A script fed to an interpreter through a here-document is confirmed by its exit. A long check is named by what it runs instead of its whole source.

## 0.11.0 (2026-10-26)

### Added

- **Owner brief**: both sides check the work against your own words and report whether it still matches.
- **Approval bound to content**: an approval names the reviewed tree; `verify` and `finish` catch later changes, and `finish --unreviewed` records an override.
- **Verification receipts**: the checks a delegate claims are compared with the commands it ran.
- **Quote checks**: each issue's quote is matched against the snapshot it was raised on.
- **Commit guard** that reads a command the way the shell runs it.

## 0.10.0 (2026-10-21)

First public release, as codex-duet: reviews of plans, code and files in which Claude and Codex settle each issue between themselves, build mode, audit mode, the `/duet` pane with a status band, toasts and sounds, a stop policy you can edit, and an interface in English, Russian and Simplified Chinese.
