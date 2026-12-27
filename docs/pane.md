[← README](../README.md)

[Guide](guide.md) · [Verification](verification.md) · [Engines](engines.md) · [Configuration](configuration.md) · [Security](security.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

<p align="center"><img src="../assets/duet-pane.svg" alt="The /duet pane in three moments: Codex is reviewing a diff; three issues wait for Claude; one deadlock waits for your decision with two buttons" width="830"></p>

<p align="center"><sub>A demo review in the <code>/duet</code> pane: Codex finds three issues, Claude fixes two and disputes one, and the deadlock comes to you.<br>Drawn by the plugin's own pane code from a scripted session; <a href="../assets/capture/pane.mjs">see how</a>.</sub></p>

## The `/duet` pane and safeguards

Every 2 seconds the pane checks the session files and the current Claude session ID. **This window keeps its reviews** after `/clear`, `/branch` and `/resume`, including the selected task, decision buttons and settings. You may need to pick unsent decisions again. A background round can finish after you switch conversations.

When `CLAUDE_CODE_SESSION_ID` is set for a command, the runner records which window ran it. If you continue a review in another window with `reply` or `retry`, it moves there, even if you reopened an earlier conversation. A queued round, an automatic follow-up or a retry from a terminal without a session ID keeps the original owner.

The window keeps its own tasks even when you change folders. **Tasks from other windows appear only in the same project.** A Git repository and all its worktrees form one project. Nested repositories and submodules are separate projects. Outside Git, a folder and its subfolders belong together. A folder that simply holds repositories is a separate project from each of them. A build belongs to its source repository. The same project rule applies to tasks with no owner, including those started outside Claude Code or before 0.6.0. Tasks from other windows have a label. You can’t steer them here, and they have no notifications, sound, band or footer in this window.

By default the pane shows this window’s active task first, then a running task in the same project. Otherwise it shows this window’s latest task, then the latest in the project, or stays empty.

| Surface | Contents |
|---|---|
| **Pane** (`/duet`) | Everything about the session; see the list below |
| **Line above the prompt** | Shows the current task on one line, with its phase, timer and the delegate's current action. After a review or build ends, the result stays there until you hide it or send your next message, for ten minutes at most. Other modules’ lines appear below it |
| **Footer** | A label such as “Duet r3 ⏳ 4:12”; click it to open the pane. Visible even when the band is turned off |
| **Notifications** | Pop up when a round starts or ends, your decision is needed, a task finishes or a turn fails. After a review round without a question for you, accept the “continue agent-duet” suggestion with Tab |
| **Sound** | Off by default. Turn it on for a short cue when your decision is needed, a task finishes, or a turn fails or its process disappears. Previews and alerts use the Claude app's built-in sounds (`tool_approval_needed`, `enter_voice_mode` and `disconnected`) or the files in `sounds/` when the app is unavailable |

Each live Claude session carries its own selected task, pending choices and expanded issues over from codex-duet once. Saved settings apply across sessions.

When you open `/duet`, the status beside the task title tells you whose turn it is. The pane shows the sections that apply to the selected task.

- **Tasks.** If the session has several tasks, select a row to switch. Each row shows its status, and the selected row is marked. A task in this window that awaits your decision stays in the list and counts in the band and footer even after 12 hours. The usual activity window applies again once it leaves escalation. If a plan, code or file review failed before completing a round, a newer review of the same kind in this window takes its place if it covers the same files or, for code, the same checkout regardless of the base commit. Plans read from stdin match by folder. The failed attempt stays in the list for retry or dismissal.
- **Status.** The chip shows elapsed time while the delegate works, queue position while it waits, and whose turn comes next. Under it are the subject, engine, model and round number.
- **After a code review.** A green check beside the commit result means that this branch received every approved file exactly as approved. Later work on top doesn’t take the check away. If the pane names one commit that holds them all, it also lists any extra files in it. If a merge commit holds them all, the pane says **Everything approved is committed**, without a commit ID or file list. If a file was committed but this branch never held its approved version, or is back at an older one, the pane names it and shows no check. The work may be on another branch, or a rebase may have combined it with somebody else’s edits. If you committed only some files, it lists the ones still missing. The yellow **Another version was committed** label points you to **Needs a look** for the files and the next step. If you hide the warning above the prompt, checking the same mismatch again won’t bring it back.
  - Before committing, click **Compare with the approved version** under the title. If you chose **End as is** or overruled the reviewer, the button reads **Compare with the accepted version**. The answer covers your working files and the next commit separately. A green line about the commit means that exactly the approved version is staged. If only some of the approved files are staged, the pane says how many and names the rest, because the commit may not work without them. Yellow marks another version of an approved file and staged edits outside the review, even if only the index still has them. Once nothing from the review is left to commit, whatever you stage is later work and stays dim. Dim lines also name your other edits and the files whose local edits Git hides. The pane never stages anything for you. The answer shows when you checked and disappears after ten minutes. It doesn’t follow later changes: if you stage, unstage or edit something, compare again.
  - Matching files say nothing about the tests. If a check failed in the last round, the title still says so.
  - The button disappears once everything is committed on this branch or another code review starts in this checkout. If you close that newer review with `/duet close <id>`, you can compare the earlier one again.
- **Continue the review or build?** When there is no dispute to settle, one card explains the stop and lists what would stay open. Each line shows severity and the effect on people. Disputed items also show the author's explanation. Claude answers new review issues before you choose. If ending would accept a gap in your request, the card shows the note, who reported it and the round. Press `1` for **3 more rounds** or `2` for **End as is**. The first sends the saved answers for another check or asks the builder to fix the issues. The second records your acceptance and lists open issues and unchecked fixes in the report. When available, the time estimate uses the median round duration. The pane sends one message to Claude and shows your choice.
- **Disputes.** The question and both choices come first. The reason for the stop and each side's position follow. If a button label is shortened, the full outcome appears with that side's position. A missing label defaults to fixing the issue or leaving the result as it is. If Claude asked you to settle a parked issue before the continuation question, each click sends that decision at once and grants no round, even at the limit. On an ordinary dispute card with no rounds left, the list includes all issues parked for you. Pick a side for every listed issue before sending, even if there is only one. If any choice requires changes or Claude still needs to answer issues outside the card, the send button names the extra round you authorize. Otherwise your decisions are final without another round. With rounds left, a click sends your decision immediately for a single issue (with the pane focused, `1` chooses the delegate and `2` chooses Claude). With several issues you can send just the decisions you’re ready to make. After you switch tasks, the pane ignores clicks and hotkeys from the previous task. Each submitted card shows your choice. A disagreement about the original request shows the assessments. When both options are available, the buttons say what fulfilling the request would add and what you’d keep by accepting the result.
- **Failed round.** If Codex signed out, run `codex login` in a terminal. If you hit a usage limit, wait for it to reset, or raise it. Then ask Claude to retry. If you stopped the round, ask Claude to continue when ready. Check `status` for the option to end as is after a completed round.
- **Needs a look.** If files changed during the latest review round or failed attempt, the card shows the first three paths and how many more changed. A reviewer’s command or someone working in the folder may have changed them. After approval, the card reminds you that approval does not cover files that changed while the reviewer was working. The card lists read-only violations separately, without repeating those files.
  - **Builds.** Claude reviews failed checks, unconfirmed results and reports that conflict with the command log. A dim line shows the round that produced the report and the count for each status. Expand it to see all the checks. You don’t need to act on these results while the build is in progress, even if a later round stops. When the build needs your decision or ends, including **End as is**, unresolved problems appear as warnings again.
  - **Reviews.** During a review and after **End as is**, explained failures linked to open issues stay with those issues. Other failures appear here, including those from older receipts. After reviewer approval, all outstanding failures appear here. The pane always warns when the command log contradicts a result or lacks evidence to confirm it. Exit 126 or 127 means the command could not run.
  - The card counts checks by status and shows the first three. Expand the list to see the rest. Each row starts with the delegate’s note, followed by the status, a short command or description and the exit code if known. Without a note, the command comes first.
- **Now.** During a round, follow the current action, the delegate’s latest message in Markdown, its checklist and recent commands. After two quiet minutes, the pane shows how long the delegate has been running its command or thinking. It also shows when its log last changed, if known.
- **Issues.** Each row shows the ID, severity, title and status. Expand an open issue to see the effect on people first, followed by both sides’ evidence. During a review and after **End as is**, the reproduction count includes only confirmed failures the reviewer explained and linked to an open issue in the same reply. The explanation should describe what was tested and how the result differed from what was expected. Expand the row to see each issue ID and check. A progress bar tracks closed issues, using ▰▱ on hosts without a native bar. Closed rows fold away while any issues remain open. A completed audit shows the result, the location of each finding and where to read the report.
  - **After a fix.** When a resolved issue has a recorded failure, the end of its row shows what happened in the round that closed it. For example, “check failed → passed” means the same command passed in that round. If any of several checks failed again, the row shows how many. You can also see when only some checks ran again, a different check passed or none were repeated. Expand the row to see the original failure, Claude’s answer, the result after the fix and the reviewer’s conclusion. Try C1 in `/duet demo`.
- **Details.** Expand this line for the session ID, model, policy decision and round history. Issue counts appear here whenever there is anything to count, with separate totals for owner rulings and reviewer concessions. Expand **Settings** below to see what each of the three switches controls.

The minimized desktop pane shows the status and the current action, pending decision or outcome in two lines. An empty pane offers example commands to start a task.

### Keeping the loop going

The `Stop` reminder covers active tasks owned by the current Claude session ID. After `/clear` it leaves you alone until Claude takes over a review again. If a session is waiting for Claude (to answer issues, or to review a build round) and Claude ends its turn, the module sends Claude back to the loop once, through the `Stop` hook. The reminder stays quiet in these cases.

- Claude has asked you a question. The hook recognizes both `?` and `？`, including when Markdown, quotes or brackets follow the question mark.
- You sent a message and Claude answered it without touching the loop.
- A background task is running or a session wake-up is scheduled.
- The session is waiting for your decision (escalation).
- Claude has just been sent back to the loop.

### Git write guard

The guard blocks `git commit`, `push` and `stash` from any Claude window in the checkout under code review for up to 12 hours after the last session update. It applies while a round is queued or running and while the review waits for Claude or for your decision. Failed and stopped reviews release the guard. A review also releases the guard if its queued or running round loses its runner. This happens when the lock is missing or empty, or `ps` confirms the process is gone. If the lock cannot be read or `ps` cannot confirm this, the guard stays. A review waiting for an answer has no runner and stays guarded.

Subfolders and symlinks to this checkout are covered, including newly created folders. Linked worktrees such as `.claude/worktrees/x`, nested repositories and submodules are separate checkouts, including their Git directories. An empty `.git` directory alone does not count.

To commit now, select a running or queued review in the `/duet` pane of the window running it and press **Stop**. For a waiting review, finish it or use `/duet close <id>`. You can also run Git in your own terminal. Each open review has its own guard. If several reviews cover the checkout, finish or close all of them. A build protects its own worktree for up to 12 hours after the last update, even after a failed turn or a lost runner. Approval releases the guard. `finish` makes the commit. If you commit there by hand, `finish` refuses.

- **Recognized:** quoted paths, `cd`/`pushd`, Git global options, environment assignments, command wrappers, compound commands, substitutions, `eval`, shell `-c`, and heredocs or here-strings fed to a shell. The guard follows alternative paths through `&&`, `||`, `if` and `case`, directory-stack rotations such as `pushd +1`, exported Git paths, `env -S`, `git --attr-source` and shell options such as `+o` and `-c --`. When both a Git directory and a work tree are given, a write is blocked if either is in a guarded tree. With an explicit Git directory and no work tree, the guard also checks the directory where `git stash` runs. With only a work tree specified, Git looks for the repository from the invocation directory, so the guard checks that directory too.
- **Blocked to be safe:** a Git write whose directory depends on variables, substitutions or globs, whenever any session is guarded. If parsing fails (for example, on excessive nesting), any command containing the word `git` is blocked while a session is guarded; other commands pass.
- **Allowed:** quoted mentions, comments, data heredocs, `stash list` and `stash show`.
- **Not recognized:** Git aliases (`git ci`, `git -c alias.x=commit x`), scripts and Makefiles that commit (`sh release.sh`, `npm run release`), and other commands assembled at run time.

For 12 hours after approval, the plugin automatically [checks each commit](verification.md) Claude makes. It recognizes the same commands as the guard and never blocks a commit.

`git reset` alone won’t refresh the pane. It updates the next time Claude’s commit triggers a check. To check right away, or after committing in a terminal or through a script, use `/duet verify` or the button if it’s visible.

### Context after compaction

Your prompts carry a review summary so Claude can continue after compaction. Background notifications already carry the runner’s output. The summary and Claude’s token count follow the conversation through `/clear` and `/branch`. With `/resume` they follow the resumed conversation. If the host omits the switch event, the plugin treats the change like `/clear`.

### Pane commands

`/duet demo` opens the local example at the end of round 3. Click a choice or press `1` for the CSV number or `2` for the saved number. Expand C3 to see both positions and your decision. Two issues are closed. The demo stops before round 4 and sends nothing.

Only `/duet demo` asks for keyboard focus. If the interface keeps focus on the prompt, click the pane first. In an 80×24 terminal the question and both choices fit at the top. Scroll down for both positions and the history. On hosts that support scrolling, opening the demo or choosing an answer brings the top back into view. The result shows what would happen next. Type `/duet` to leave the demo and follow a real review, or select a task in the list. While the demo is open, the pane ignores clicks and hotkeys from earlier decision cards.

`/duet doctor` checks your setup in the current directory and shows the results in your interface language. In any `/duet` command, a word starting with `#` begins a comment. For example, `/duet demo # try it` opens the demo.

`/duet verify` returns the comparison as text, even after everything is committed and the button is gone. It also names the checks that failed in the last round, unless you ended the review as is. The command looks for a finished code review of the checkout you are in. If there is none, it compares nothing and names the worktrees that have one, by branch and folder. To compare a review from another worktree, select it in the task list or use the button in the pane. The answer then starts with that branch and folder.

`/duet` opens the pane. The Stop button and `/duet stop` check the selected task, Claude session and runner identity with `ps`. They call `stop --session <id>` for the selected running or queued attempt and wait up to 25 seconds for acknowledgement. After a crash the same runner command can stop a verified delegate group. Exit 0 confirms the stop, 2 includes refusal to signal an unverifiable group, 3 means nothing to stop and 4 means no acknowledgement. Check `status` after a timeout. Only older runners receive TERM directly after verification, with a small risk of PID reuse. Resume with `retry`.

`/duet close` lists open reviews driven by this window or covering the current folder. It closes nothing, even when a task is selected. Use `/duet close <id>` from any window to end that review permanently. Files and `report.md` are kept. The original window shows the closed review in its list for 10 more minutes. A running round must stop first. For a build, ask Claude to finish or discard it. Discarding a build deletes its branch and worktree.

In **Settings**, use the switch next to the line above the prompt (`/duet band on|off`), notifications (`/duet toasts on|off`) or sound (`/duet sound on|off`). Select **▶ Preview** or run `/duet sound test` to hear the three cues, even with sound turned off. The module leaves a one-line `.ui-trace.json` trace for debugging. The runner handles session file updates.

Once a failed task's runner exits, `/duet` offers an action for tasks owned by this window or without an owner. For an audit or review, **Dismiss** rechecks that the task is still failed, runs `discard --session <id>` and shows the result in a notification. For a build, **Hide** hides this failed attempt from this window's pane, band and footer. The notification names the branch, confirms that the branch and worktree are kept, and explains how to ask Claude to retry or discard the build. The task appears again on retry.

`discard` works for every session kind. For an audit or a plan, code or file review, it keeps the session directory, prompts and replies. The closed session stays in recent tasks for inspection and stops counting as active. For a build, the same command removes the worktree and branch. `status` and `report.md` show `discarded`, identify the deleted branch and record the last review decision separately.

## Language

The plugin's `language` setting is `auto` (the default), `en` (English), `ru` (Russian) or `zh` (Simplified Chinese). It controls the pane and the messages the module sends to Claude. On startup and whenever the setting or session ID changes, the module saves the language in the state directory for the current Claude session (`.pane-languages/<id>`) and in the shared `pane-language` file. Each `start` removes per-session entries that have gone 30 days without an update. The runner's own status messages are in English.

Codex and agy use the interface language for progress notes, summaries, findings, issues and questions. To override it for one session, pass `start --language en|ru|zh`. The runner checks that option first, then `AGENT_DUET_LANGUAGE`, then the pane language for the calling Claude session (`CLAUDE_CODE_SESSION_ID`). If the session has no entry or you start outside Claude Code, it tries the shared `pane-language` file. It treats an empty or whitespace-only variable as unset. An empty `--language` or an unsupported language code prevents the session from starting. The session keeps its language across rounds and retries, even if you change the pane language. Without a saved language the delegate follows the review subject, build specification or audit task. The delegate preserves code, commands, paths, identifiers, field names, status values and quoted lines verbatim. Claude answers each issue in the language of the issue text.

The session language applies only to messages about the work. For code, comments, test names, messages in code, documentation and commit messages, the delegate follows the language already used in the relevant project files and commit history.

To set Russian from a shell:

```bash
echo '{"language":"ru"}' | claude plugin configure agent-duet --values-stdin
```

Replace `ru` with `en`, `zh` or `auto` as needed. `--values-stdin` reads a JSON object of single-line strings; options left out keep their current values. Without `--values-stdin`, `claude plugin configure agent-duet` only shows the configuration. You can also change the language in the plugin's row of the `/plugin` menu.

**How `auto` picks a language.** It takes the first nonempty variable among `LC_ALL`, `LC_MESSAGES` and `LANG`, in that order: a value starting with `ru` selects Russian, one starting with `zh` selects Chinese, anything else selects English. Only when all three are unset or empty does macOS fall back to the first preferred language in `AppleLanguages`, with the same mapping. Other platforms, an empty list or a failed lookup give English.
