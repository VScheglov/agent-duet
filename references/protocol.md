# Negotiation protocol (author side)

“The delegate” is the session engine, Codex or agy. Engine choice is fixed at `start`; the issue protocol and stop rules are shared.

## Reply format

Use a quoted heredoc with `"<base>/scripts/difftwice.mjs" reply --responses -` so the shell leaves the text alone. Write `changes` and any `request_ruling` before the first issue. Give each issue its own heading with just the ID. Write one `field: value` per line and omit empty fields. Indent further lines by two spaces, including any code, headings or lines that look like fields. An unindented fenced block in a note also keeps its contents together.

To avoid another permission question, cite code by path and line. For a `quote` in a build review, a matching part of the line without `{` is enough. Aim for at least 12 characters (see [Quote checks](#quote-checks)). Claude Code asks about a quotation mark after `{` before the next `}`, even in the heredoc. It also asks when the whole command exceeds 10,000 characters.

```bash
"<base>/scripts/difftwice.mjs" reply --session <id> --responses - <<'TWICE_REPLY'
changes: Guarded empty input in parse(); kept the retry loop as is.

## C1
action: fixed
note: parse() returns [] for empty input: src/parse.js:41-47, test added in parse.test.js:88.

## C2
action: disputed
choice: Keep the three-retry limit
plain: People already get a clear error after a short wait.
note: The retry is bounded: MAX_RETRIES = 3 (src/net.js:12) and the caller times out after 5 s (src/api.js:88).
  An unbounded loop is not reachable.

## C3
action: needs-user
choice: Delete accounts permanently
plain: People who delete their accounts expect their data to be gone for good.
note: The delegate wants soft delete; the user explicitly asked for hard delete. This is a product decision.
TWICE_REPLY
```

- Answer every open issue exactly once, except for a request ruling alone at the round limit. Parked issues need no answer until the user decides.
- `note` is mandatory. It is the technical answer to the reviewer. Make it verifiable: paths with lines, commands with their key output, quotes of requirements.
- For `disputed` and `needs-user`, both `choice` and `plain` are mandatory. Give the outcome of taking your side as a neutral action of at most 40 characters. In `plain`, explain in one sentence why this is better for people. Use at most 160 characters in the session language without file, function, test, field or command names. Repeat both if the position holds. Omit both on `fixed` and `owner-decided`.
- Write notes and choices in the language of the issue text. The reviewer supplies a separate `plain` sentence about the consequence of leaving each issue open.

Issues whose titles start with `Request: ` identify something dropped, narrowed or contradicted from the owner's request, accepted amendments or claimed result. Answer them like any other issue: fix, dispute with evidence, or park for the owner. A dispute must quote the owner's words (and the accepted amendment with its source when relevant) to show why the requirement is still met; the author's narrower specification alone is not evidence. The delegate re-assesses `request_check` each round. Once the reviewer reports `narrowed`, an otherwise complete review escalates until a later check reports `matches` or an owner ruling covers the narrowing's round. A later `unclear`, `no-brief` or missing check leaves the gap open. An `unclear` with no outstanding narrowing still allows `DONE`.

The summary's `Verification:` receipt confirms the delegate's claimed checks against the round's saved command events and lists failures, skips with reasons, unconfirmed or contradicted claims, and gaps. `executed` means all checks confirmed with no skips or gaps (including confirmed failures); `partial` means some confirmed with incomplete coverage; `static-analysis-only` means none confirmed; older replies are `unknown`. The label stays in the runner's details and `report.md` and never changes the stop decision.

At DONE, speak in the owner's language and leave out the receipt labels. First give the failure count, commands and exit codes from the last delegate turn. Include confirmed failures, any checks reported as passes that exited nonzero and tests marked `not reported`. Say which failures the delegate missed or reported as passes. If the log shows that a test marked `skipped` failed, name the command and exit code. Then give the facts from `Result:` and the most important thing nobody checked. Explain any limits. For a reported check, a later confirmed pass in that turn clears the warning only if the full commands in the log match and any recorded working directories agree. A missing match leaves the warning in place.

Each review check has `command`, `outcome`, `note` and `issue`. If a failed check demonstrates a defect reported in that reply, the reviewer sets `issue` to its ID (for example `C1`) and describes the hypothesis, expected result and actual result in `note`. A passing check can link to an issue in the same reply even without a note. Leave `issue` empty on unrelated or skipped checks. The receipt drops links to absent IDs, links on skipped checks and links on failures without a nonblank explanation. During a review the pane counts only confirmed failures with an explanation and a link to a still-open issue as reproductions. Exit 126 or 127 indicates that the command could not run. These failures and failures without a link, including older receipts, stay in the warnings. Build checks have no `issue` field.

For each `fixed` answer, the next prompt's `failed_checks` block lists the commands from the latest round with failures linked to that issue. It gives the issue ID, round, exit code and full command. For commands beyond the 10,000-character budget, the prompt refers back to the earlier reply only if it belongs to the current conversation. Commands from another conversation always appear in full, including after `retry --fresh`.

Before resolving the issue, the reviewer repeats each command exactly and reports each run with the same issue ID. The reviewer substitutes this round's snapshot copy, saved document paths and Git tree ID only for those from the round named in the command's heading. References to older rounds stay unchanged so the comparison uses the same baseline. A run inside an earlier snapshot copy does not count. Demonstrating two issues with one command takes a separate run and explanation for each. If the command no longer works or applies, the reviewer runs the closest allowed equivalent and explains the change in `note`. A nonzero exit despite a correct fix also needs an explanation.

The runner reads the receipts without executing the commands. Only runs in the round that resolves the issue count as repeats. For the same full command and working directory, the last logged exit code counts even if the receipt says `unconfirmed`. Missing codes and exits 126 and 127 do not count. A different command must have a confirmed pass linked to the issue to appear as an alternative.

Report the command as run. The runner unwraps a literal `-c` script for sh, bash, zsh, dash, ksh and mksh, including login forms such as `-lc`. It compares shell words and control operators, ignoring separator spaces and tabs while preserving argument spelling, quotes, escapes, redirects and here-document bodies. For example, `pytest --collect-only` can confirm only the collection run. Report separately invoked commands as separate checks.

Codex must include `cd` when running and reporting checks in another directory (e.g. `cd backend && npm test`) because its log omits the tool’s working directory parameter and the runner assumes identical commands started in the session directory. A single event must cover the whole compound command.

Each event can support one claim. Whole-command matches take priority over segment matches. Within each pass the runner works back from the last listed claim and the latest available run. It accepts a complete segment only when the event establishes that the segment ran and proves its exit. Pipelines, `eval` and masked exits remain unconfirmed, including inside shell wrappers. The receipt and report include the matched command and the event's exit code.

## Quote checks

Each issue has a separate `path`, `line` and `quote`. Before recording a review, the runner checks new or changed citations on open issues against the round's saved Git tree (code/build) or document copies (plan/file). When documents exceed the inline limit, the prompt names the saved copy to read for each listed path. Both paths are valid citations. Original document paths may also be relative to the session cwd or absolute. An empty path selects the only subject file.

A multiline quote matches as one fragment. Each non-blank quoted line, including short lines, must match a successive non-blank line of the file in order. A line may quote part of a file line. Matching tolerates surrounding whitespace, a leading diff marker and LF or CRLF endings. If every trimmed line is shorter than 12 characters, the runner searches for the complete trimmed quote literally, including internal whitespace and line breaks. This fallback requires at least six characters and checks only the whole quote. All line numbers refer to the original snapshot.

| Mark | Meaning |
|---|---|
| `ok` | The fragment starts within three lines of the cited `line`, or anywhere in the cited file when `line` is 0. |
| `moved:<L>` | The fragment starts farther away in the cited file. L is the first matching start line. |
| `other_file:<F>` | The complete fragment occurs in another snapshot file F. This takes precedence over a partial match in the cited file and can also identify a quote whose cited path is absent from the snapshot. |
| `partial:<L>` | The complete multiline fragment was absent. L is the first line in the cited file that matches a quoted line at least 12 characters long after trimming. Ask for a fresh contiguous quote. |
| `MISSING` | A complete search found neither a complete nor a partial match. For the short-quote fallback, this means the literal quote was absent everywhere. |
| `unchecked` | The quote or path is unusable, the search could not finish, or the cited file is binary. |

Summaries, `status` and author prompts show moved, other-file, partial and missing citations. Subsequent reviewer prompts also show `unchecked`. The report keeps every mark and its round. The pane flags partial, missing and other-file citations only on open issues. An existing open issue is checked again only when it carries a nonempty quote and its quote or path changes; changing only the line does not trigger a check. Replies that resolve or withdraw an issue, and replies with unchanged or absent quotes, keep the earlier citation and check. This preserves evidence of the original problem after a fix removes the quoted code. Older issues without a check remain unchecked until re-cited while open.

For `MISSING`, ask the delegate to re-cite. Inspect the evidence before using any mark in a dispute. Marks never resolve, withdraw or park an issue and never change the stop decision. Every open issue still needs an answer.

## Actions

| action | meaning | what the delegate does next |
|---|---|---|
| `fixed` | the change is already on disk | verifies: `resolved`, or keeps it open and says what is still wrong |
| `disputed` | the issue does not hold or is not worth fixing | withdraws it, or answers with new evidence |
| `needs-user` | the decision belongs to the user | keeps it parked; the loop goes on without it |
| `owner-decided` | the user ruled in favor of the current version | must withdraw; the script enforces it |

## Fix, dispute or park

**Fix** when the issue is correct and the fix stays within the task. If only part is right, fix that part and use `disputed` for the part you decline. Explain both in `note`. Never hide a disagreement the reviewer has already rejected in a `fixed` answer.

**Dispute** only with evidence, when one of these holds:
- the claim is factually wrong: show the code, a command and its output, or documentation;
- it contradicts an explicit requirement of the user: quote the requirement;
- the fix costs more than the risk it removes (medium or low severity only): name the trade-off;
- it is outside the task's scope: name the scope.

**Park** (`needs-user`) when the call belongs to the user: a product or business choice, a real risk against an explicit requirement, a fix that needs access or data Claude lacks, or a fix that would widen the scope substantially.

Concede as soon as the delegate brings evidence that was not considered: fix and answer `fixed`. Do not repeat an argument the delegate has already answered. With nothing new to add, either fix the issue or park it. Never dispute just to finish faster.

## Writing a dispute

1. The claim, in one sentence.
2. The evidence: `path:line`, a command plus its key output, a quote.
3. What would change the author's mind.

## Escalation for the user

A `revise` verdict requires a later approval or an owner decision before `DONE`. In a plan or file review, when there are no open or parked issues and a round remains, the runner starts one more reviewer round in the same command. It asks the reviewer to approve or raise each required change as an issue with its path, line and quote. The summary records the request, and `retry` repeats it if that round is interrupted. Handle any issues raised through the normal review loop. A second empty `revise` escalates to the owner. If the first empty `revise` comes at the round limit, it escalates immediately.

**Continue or end here?** When the policy or limit stops a review and the listed issues are not all contested, answer every unparked issue first. The summary says `CONTINUE` and the session waits in `awaiting-author`. Run `"<base>/scripts/difftwice.mjs" reply --session <id> --responses -` without `--max-rounds`. This saves the answers without a reviewer turn. Get a decision on each parked issue first, including any parked in an earlier round. Record each with an ordinary reply (`owner-decided` to keep it, `fixed` after making the requested fix). Even at the limit these decisions grant no round. Earlier answers at this stop still count. If owner decisions alone settle every issue, the review ends.

When the summary asks whether to continue, ask one question in the owner's language. Explain why the review stopped, list the effects of open issues and say which fixes await a check. Use plain words without file or function names. Recommend an answer. Offer both options and run only the one the owner chooses:

- **3 more rounds**: `"<base>/scripts/difftwice.mjs" reply --session <id> --max-rounds <N>` sends the recorded answers. Use the printed total, the current round plus three, even if the old limit was higher. The owner is asked again after these rounds unless the review has ended. Include `--responses -` to update answers or if the owner gave permission before you replied, including on an older ledger.
- **End as is**: `"<base>/scripts/difftwice.mjs" reply --session <id> --as-is` on explicit instruction ends the review with no further check. Before offering this choice, explain any scope gap in plain words, including who reported it and when. Ending accepts the gap even if there is no corresponding issue. Report who accepted it, all open issues including parked ones, and unchecked fixes. Get fresh permission before starting another round. For code, `verify` now checks the owner's snapshot, including your fixes. The usual secret check applies. Get permission before using `--allow-secrets`. A separate request decision needs a request ruling instead.

**Disputes.** A parked issue or an author's latest `disputed` or `needs-user` answer counts as contested. If every listed issue is contested, give both plain explanations in the user's language. Offer each outcome, explaining whether a choice means making a fix or leaving things as they are if a label is missing. For example, “Should people be able to recover deleted accounts, or should deletion be permanent?” Recommend an option and say why.

Outside the parked step above, the owner can explicitly authorize more rounds in plan, code and file reviews without deciding individual issues. Send an ordinary `reply` with `--max-rounds` set to the agreed total. Answer each unparked issue as usual. The reviewer gets a turn before the policy runs again. Reserve `owner-decided` for actual rulings. In a [build](build.md), a higher limit alone cannot settle a deadlock, parked issue or request check.

At the limit the ordinary dispute card includes all issues parked for the owner. If the owner chooses to settle the issues at the limit, collect their decision on **every listed issue** before sending a single `reply`. For each issue where the owner sides with Claude, use `owner-decided`. If the decisions settle every open issue in favor of the current version, record them without another round. If other issues still need your answer, get permission for another round and answer them as usual. If the owner sides with the delegate on any issue or requires the full request, ask explicitly for permission to run one more review unless the pane message already grants it. Make the changes and send `fixed` for the affected issues alongside any `owner-decided` answers. Use `--max-rounds <N+1>` for that review (for example, `--max-rounds 2` at round 1 of 1). Never raise the limit without the owner's permission.

For a request-check escalation, present the reviewer's notes even when there are no issue IDs. Offer the deciding check's `require` and `accept` outcomes, such as “Add JSON export” and “Ship with CSV only”. If either is missing, describe what the owner asked for and what the current result provides. If the owner accepts the narrower result or clarifies that the request is met, relay their decision in a structured field:

```bash
"<base>/scripts/difftwice.mjs" reply --session <id> --responses - <<'TWICE_REPLY'
changes: Owner settled the scope.
request_ruling: The owner accepts CSV only for this release.
TWICE_REPLY
```

`request_ruling` must be a non-empty string conveying the owner's actual decision. It is allowed before an escalation too, persists across later replies, and is shown in summaries, `status` and the report as `Owner decision (final)`. Every later delegate turn, even after `retry --fresh`, receives all rulings as accepted amendments in order with their rounds. The later one applies in a conflict. The latest covers checks through its round. If a later check reports `narrowed`, an otherwise complete review escalates again. Report each new gap as a `Request: ` issue and answer every open issue. At the round limit, a ruling with only `owner-decided` responses (or no responses) is recorded without another delegate turn. A ruling without issue sections at the limit leaves all issues untouched. It keeps any answers already saved at the stop and the pending question. Otherwise it applies the stop policy again. An approved review can finish with Low issues open. A blocker returns to the owner. With rounds left, include ordinary answers to all unparked open issues. If the owner requires the full scope instead, fix the subject and reply with the change.

## Recovery

- Use `"<base>/scripts/difftwice.mjs" stop --session <id>` for a requested stop. By default it waits up to 25 seconds for a live runner to mark this attempt failed. Exit 0 confirms a stop, 2 includes an unverifiable process group, 3 means nothing to stop and 4 means no acknowledgement. Use `status` after a timeout. After a crash `stop` can end a verified group without losing the saved round. If the leader has gone, wait for the listed processes to exit before running `retry`, ending as is, or using `finish` or `discard`. An interrupted start with no round can be discarded.
- For external pull requests and downloaded files, start a Codex review or audit with `--untrusted`. Codex starts in an empty folder without the project's `AGENTS.md`, `.codex` settings or skills. Only the reviewer is restricted. Code can still try to steer it, and it can read outside the project and use the owner's MCP servers and web search. Claude must not install, build or run that code without the owner's word. A downloaded `.git` can make Git run commands. Delete that `.git` first or use `--kind file` from outside the folder.
- Show the owner any secret warning. Use `--allow-secrets` only with their permission. Inspect changes during review before answering. If the command log does not explain an edit, ask before undoing it. After DONE, remove what a command left behind, then run `verify`. Explain intentional edits in `changes`.
- Codex accepts a cached display name such as `--model "GPT-6.1 Terra"`. If `doctor` reports `default_permissions` or `permission_profile`, keep `--sandbox inherit` for reviews and builds. An audit and `--untrusted` need read-only mode. These cannot use a conflicting permission profile. Ask the owner about the conflict before changing permissions.
- After context compaction, run `status` from the working directory or the build's source repository. If several sessions match, use `list` and pass the chosen ID with `--session`. Omit the option to use the only match. An empty or whitespace-only ID stops the command before lookup.
- Before Claude or the owner manually commits reviewed code, run `"<base>/scripts/difftwice.mjs" verify --session <id>` in the foreground. The working tree must match the approved snapshot. You can verify before staging or stage a subset of the reviewed files. Each staged addition, modification or deletion must match its approved entry. Paths marked `not staged` would stay out of the next commit, which may not work without them. When you prepare the commit, stage them too, unless the owner staged the files or wants several commits. Correct any `unapproved staged content`. Unstage anything `staged outside the review` with the printed command unless the owner asked for it. Rerun `verify` after changing the index. After you commit, the plugin compares the commit with the approved version, so follow any note it sends and tell the owner what happened. Working paths are labeled `covered`, `edited-after-review`, or `never-reviewed`. `status` also shows a one-line verdict for a done code or build session.
- After `discard`, use `"<base>/scripts/difftwice.mjs" start --kind code` for a new review. After DONE, removing what a command left behind and running `verify` costs no turn. Only when edits should stay in a code review, use the `reply` command printed by `verify`. Describe the edits in `changes` and fill in `action` and `note` for each listed ID. The template includes all open issues except those parked for the owner. Omit issue sections when there are no IDs. At the round limit, get the owner's explicit permission for one more review before running the command with the printed `--max-rounds`.
- If Git has collected a needed snapshot of an active session, review the current files again with `reply` (or `review` in a build). For an interrupted code review whose pending snapshot was collected, run `retry --fresh`.
- In a build, `finish` commits only approved content; worktree or commit-hook drift returns as a review round with no commit left on the branch. `finish --unreviewed` bypasses the checks only on the owner's explicit word and records that decision in the commit and report.
- After a network, timeout or login failure, fix the cause in the selected CLI, then `retry`. If Codex never opened the first thread and no session was saved, repeat `start` after `codex login`. After a requested stop, wait for the owner. `retry` resends unacknowledged round instructions and feedback in the existing conversation when possible. A confirmed interruption resumes the snapshot submitted for that attempt. For agy, `init` identifies the conversation and a `user_input` or later step confirms delivery. For MCP waits, check the VPN, network and `agy mcp list`. For a credential error, restore access to the keychain and sign in from a terminal with your real `HOME`. A completed agy answer lists any denied actions. If an MCP denial ends a read-only turn, check the tool's Antigravity grant or start a new audit with MCP forbidden in the task. Switch to `--engine codex` only if the owner agrees to send the code to OpenAI. For other denials, check the allowed tools in agy's settings.
- After a failed turn, a stop, a queue cancellation or a lost runner, offer `retry` first. When `status` also offers `"<base>/scripts/difftwice.mjs" reply --session <id> --as-is`, the owner can explicitly end at the last completed round. Earlier answers stand. Mention any files changed during the attempt. The owner accepts the working files as they are now. A first round with no result requires `retry` or `discard`.
- When the owner asks to close an idle audit or review, run `"<base>/scripts/difftwice.mjs" discard --session <id>`. The ledger and report record when it was discarded and from which phase. The session files are kept and the session cannot be continued.
- To reopen the conversation, use `codex resume <thread id>` for Codex or `agy --conversation <conversation id>` for agy; the report contains the id. Codex needs a `.jsonl` or `.jsonl.zst` thread log, and agy needs its conversation `.db` in `DIFFTWICE_AGY_HOME` (default `~/.gemini/antigravity-cli`). If it is missing or you use `retry --fresh`, the runner opens a new conversation. For later rounds it includes the initial task, issue history and current feedback.
- agy saves raw output in `round-N.agy.jsonl` and normalized command events in `round-N.events.jsonl`; the parsed reply remains `round-N.codex.json` for compatibility. For agy read-only reviews, inspect any after-turn fingerprint warning: writes are recorded and never undone automatically; the promise and check do not prevent shell writes.
