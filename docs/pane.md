[← README](../README.md)

[Guide](guide.md) · [Verification](verification.md) · [Engines](engines.md) · [Configuration](configuration.md) · [Security](security.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

<p align="center"><img src="../assets/duet-pane.svg" alt="The /duet pane in three moments: Codex is reviewing a diff; three issues wait for Claude; one deadlock waits for your decision with two buttons" width="830"></p>

<p align="center"><sub>A demo review in the <code>/duet</code> pane: Codex finds three issues, Claude fixes two and disputes one, and the deadlock comes to you.<br>Drawn by the plugin's own pane code from a scripted session; <a href="../assets/capture/pane.mjs">see how</a>.</sub></p>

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

`/duet demo` opens the local example at the end of round 3. Click a choice or press `1` for the CSV number or `2` for the saved number. Expand C3 to see both positions and your decision. Two issues are closed. The demo stops before round 4 and sends nothing.

Only `/duet demo` asks for keyboard focus. If the interface keeps focus on the prompt, click the pane first. In a small terminal, scroll inside the pane to see the rest of the review. Type `/duet` to leave the demo and follow a real review, or select a task in the list. While the demo is open, the pane ignores clicks and hotkeys from earlier decision cards.

`/duet doctor` checks your setup in the current directory and shows the results in your interface language. In any `/duet` command, a word starting with `#` begins a comment. For example, `/duet demo # try it` opens the demo.

`/duet` opens the pane. The Stop button and `/duet stop` check the selected task, Claude session and runner identity with `ps`. They call `stop --session <id>` for the selected running or queued attempt and wait up to 25 seconds for acknowledgement. After a crash the same runner command can stop a verified delegate group. Exit 0 confirms the stop, 2 includes refusal to signal an unverifiable group, 3 means nothing to stop and 4 means no acknowledgement. Check `status` after a timeout. Only older runners receive TERM directly after verification, with a small risk of PID reuse. Resume with `retry`.

In **Settings**, use the switch next to the line above the prompt (`/duet band on|off`), notifications (`/duet toasts on|off`) or sound (`/duet sound on|off`). Select **▶ Preview** or run `/duet sound test` to hear the three cues, even with sound turned off. The module leaves a one-line `.ui-trace.json` trace for debugging. The runner handles session file updates.

Once a failed task's runner exits, `/duet` offers an action for tasks owned by the current Claude session or without an owner. For an audit or review, **Dismiss** rechecks that the task is still failed, runs `discard --session <id>` and shows the result in a notification. For a build, **Hide** hides this failed attempt from this session's pane, band and footer. The notification names the branch, confirms that the branch and worktree are kept, and explains how to ask Claude to retry or discard the build. The task appears again on retry.

`discard` works for every session kind. For an audit or a plan, code or file review, it keeps the session directory, prompts and replies. The closed session stays in recent tasks for inspection and stops counting as active. For a build, the same command removes the worktree and branch. `status` and `report.md` show `discarded`, identify the deleted branch and record the last review decision separately.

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
