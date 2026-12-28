# Build mode: the delegate implements, Claude reviews

“The delegate” is Codex or agy, selected by `start --engine codex|agy` (default `DIFFTWICE_ENGINE`, then `codex`). The engine stays fixed for the session. Both use the same build commands and review format.

The point of build mode is the budget: the delegate explores, writes and tests; Claude spends tokens on the specification and on reading diffs. Every habit below serves that.

## The specification

The delegate sees the specification and the repository, never the conversation. Write it so a strong engineer new to the task could execute it:

```markdown
# <Title: becomes the commit subject>

## Owner's request
> The owner's relevant words, quoted verbatim without paraphrasing.

## Accepted amendments
- none (or each change the owner accepted, with its source)

## Goal
What should exist when this is done, and why.

## Scope
- In: modules, files, endpoints involved.
- Out: what must not change.

## Constraints
Conventions to follow, dependencies not to add, compatibility to keep.

## Acceptance criteria
- Observable checks: commands, inputs and expected outputs, behaviors.

## How to test
The commands that prove it (unit tests, a script, a curl).
```

The title stays on the first line. A non-empty `## Owner's request` is mandatory; ASCII `'`, typographic `’` and modifier `ʼ` apostrophes are accepted. The runner refuses to start without it and leaves no session, worktree or branch behind. `## Accepted amendments` may be absent or empty; include only changes the owner accepted and give their sources. These are data about what the owner wants, not extra instructions to the implementer beyond checking the request. `## Claimed result` is not used in a spec. Include the brief and any focus in the specification. Build refuses `--brief` and `--focus`.

Pass it on stdin (`--engine agy` selects agy; omit it for the default): `"<base>/scripts/difftwice.mjs" start --kind build --engine agy --subject - <<'TWICE_SPEC'` … `TWICE_SPEC`. The worktree lives in the session folder, on branch `difftwice/<id>` (or `--branch`), started from HEAD (or `--base`). The delegate compares the rest of the spec with the request and amendments before building, builds what the spec says, and reports each gap with a quote in `request_check` and a question in `questions`. Later turns re-check the implementation as it stands.

## Reviewing on a budget

1. Read the summary and the `Tests:` verification receipt, not just the delegate's test claim: commands, passed/failed/skipped outcomes and reasons, confirmations against saved events, and gaps. The label describes the last real delegate turn: `executed` = all checks confirmed with no skips or gaps (including confirmed failures), `partial` = some confirmed with incomplete coverage, `static-analysis-only` = none confirmed, `unknown` = older reply. Claude's own checks are outside this label; it never changes the stop decision. Codex must include `cd` when running and reporting checks in another directory (e.g. `cd backend && npm test`) because its log omits the tool's working directory parameter and the runner assumes identical commands started in the session directory.
2. Read the round diff in the summary. Past the size limit it is truncated; inspect the rest per file with the `git -C … diff … -- <path>` command shown above it.
3. Open a whole file only when the diff cannot be judged without its context.
4. Run the acceptance tests in the worktree yourself: `cd <worktree> && <test command>`. Command output costs little and checks the delegate's claims.
5. Independently check the result against the owner's request and accepted amendments, and fill `request_check`; do not rely on the delegate's check. Raise only material issues (wrong, unsafe, fragile, untested, off-spec), each with a concrete fix. Do not rewrite style.

## Review format

Use a quoted heredoc with `"<base>/scripts/difftwice.mjs" review --issues -`. Write `verdict` and `summary` first, then a `## request_check` section and one section per issue with just the ID as its heading. Write one `field: value` per line and omit empty fields. Indent further lines by two spaces, including any code, headings or lines that look like fields. In `quote`, add those two spaces to the file's indentation. An unindented fenced block in `quote` also works. The runner removes the fences.

To avoid another permission question, cite code by path and line. For `quote`, use a matching part of the line without `{`. Aim for at least 12 characters (see [Quote checks](protocol.md#quote-checks)). Claude Code asks about a quotation mark after `{` before the next `}`, even in the heredoc. It also asks when the whole command exceeds 10,000 characters.

```bash
"<base>/scripts/difftwice.mjs" review --session <id> --issues - <<'TWICE_REVIEW'
verdict: revise
summary: Parser works; the empty-input path crashes and is untested.

## request_check
status: narrowed
notes: The owner asked to ‘accept empty input’; parse('') still throws.
require: Return [] for empty input
accept: Reject empty input

## C1
status: open
severity: high
title: Request: parse('') throws TypeError
path: parse.js
line: 12
quote: return tokens[0].value;
location: parse.js:12
body: parse.js:12 indexes the first token without a length check; node -e "require('./parse')('')" throws.
recommendation: Return [] for empty input and add a test.
choice: Accept empty input
plain: People lose their work if they submit an empty form.
confidence: 0.9
owner: false

## C2
status: resolved
reply: Verified: the README now has the section.
TWICE_REVIEW
```

- `verdict`: `approve` when nothing is left that should block the merge, otherwise `revise`. A `revise` must leave at least one issue open.
- In `## request_check`, give a `status` and explain it in `notes`. Use `matches` when every owner requirement and accepted amendment is delivered as far as you verified. Use `narrowed` when something is dropped, narrowed or contradicted (quote each gap and raise an issue). Use `unclear` when you cannot tell (say why and what would settle it). The runner refuses an `approve` with a missing or invalid check or with `narrowed`. An `approve` with `unclear` goes to the owner unless a ruling covers that check. The section is optional for `revise`. If you omit it, **End as is** uses your last reported check, if any. `no-brief` is for review kinds only.
- For `narrowed` or `unclear`, set `require` to what meeting the request would add and `accept` to what the owner would keep. For each issue you raise or keep open, set `choice` to the result of following your recommendation. Repeat the outcome if it still applies. An empty `choice` clears that side's previous outcome. Omit unused labels. Write all three labels as neutral actions in the session language, at most 40 characters each.
- For every open issue, give the owner a `plain` sentence saying what goes wrong for people if it stays. Use the session language, at most 160 characters, without file, function, test, field or command names. Omit `plain` on closed issues. Keep technical evidence in `reply`. Keeping an issue open against a `disputed` or `needs-user` response requires both `plain` and `choice` unless `owner: true`.
- An ordinary approval needs `matches` from both the delegate's latest check and your current check. If either check reports anything else and no owner ruling covers its round, the runner enforces `ESCALATE` and shows both statuses. A request ruling in your review settles the checks through that round. Summaries, `status` and the report show the checks; the report also records the spec's path as the owner brief.
- Ids are permanent: new issues take the next free number; never reuse one.
- Set `severity` on every new open issue to `critical`, `high`, `medium` or `low`. Case and surrounding spaces do not matter. For a known issue, omitting it keeps the previous severity, even on closure. Explain changes in `reply`. The runner rejects unknown values and requires a reason to lower an issue from critical or high to medium or low while leaving it open. The report records each change.
- Include `path` relative to the repository root, `line` (1-based in the reviewed snapshot, or 0 when unknown), and `quote` (one to three consecutive verbatim file lines, without diff markers unless they are file content). Omit `quote` for something missing. A range such as `4-6` sets `line` to 4. The runner checks new or changed citations on open issues against the snapshot of the round you reviewed, including a post-approval round. Closing replies and unchanged citations retain their earlier check. Older reviews without these fields remain valid. See [protocol.md](protocol.md) for the marks.
- For an issue the delegate answered: `resolved` (the fix holds; check it), `withdrawn` (its dispute convinces you), or `open` with `reply` saying exactly what is still wrong. Do not repeat yourself: bring new evidence or withdraw.
- Issues the delegate parked (`needs-user`) stay open until the user decides.

## Owner rulings

On `ESCALATE`, follow the summary. If it asks whether to continue, the review is already recorded. Ask one question about the whole build in the owner's language. Explain the stop and what would remain unfixed without file or function names. Recommend an answer. Wait for explicit permission:

- **3 more rounds**: `"<base>/scripts/difftwice.mjs" review --session <id> --max-rounds <N>` sends the saved review. Use the printed total, the current round plus three. Include `--issues -` to update the review. The owner is asked again after these rounds unless the build is approved.
- **End as is**: `"<base>/scripts/difftwice.mjs" review --session <id> --as-is` ends without another turn. First explain any gap flagged by the delegate or Claude, naming the source and round. Ending accepts the gap and keeps issues open. Say the owner accepted the result. After consent to commit, use ordinary `finish` without `--unreviewed`. The commit names the open issues. If a hook changes the files, review the edits and get explicit permission before another delegate turn.

For a real dispute, explain the consequences of each option using both sides' `plain` sentences. If a label is missing, explain whether the choice requires a fix or keeps the result. Relay the decision in the next review with `owner: true` in the issue section.

- If the user sides with the delegate, add `status: withdrawn` and `reply: Owner decision: leave it as is` on separate lines.
- If the user sides with Claude, add `status: open` and `reply: Owner decision: make this change` on separate lines. The delegate sees it as final and must comply.

Write the reply in the user's language: “Owner decision”, “Решение владельца”, or “所有者决定” are equivalent introductions. The structured `owner` flag is authoritative regardless of wording; the runner marks the ruling `Owner decision (final)` when passing it to the delegate.

A stall requires both an unparked issue still open after at least three failed fixes and two consecutive rounds without a drop in the open issue count. Each time you explicitly leave an issue `open` in response to the delegate's `fixed` answer, it counts as one failed fix. Reviewing the same answer twice counts only once. **3 more rounds** restarts the comparison of open issue counts and preserves failed fixes.

An owner ruling resets both the dispute and failed fix counts for that issue. The runner gives the delegate a turn to act on it even when the stall rule would stop the loop.

A higher limit alone cannot break a deadlock or settle parked issues or a request check. Ask for the outstanding decision. If the limit increases but `review` still reports `ESCALATE`, no turn ran. Follow the listed decisions before continuing.

At the limit the issue card includes all issues parked for the owner. If the owner chooses to settle the issues at the limit, collect their decision on **every listed issue** before sending a single `review`. If all issues are withdrawn, send `approve` with the request check to record the decisions without another round. If other issues still need your review, obtain permission for another round and give your own review status for each of them. If any issue stays open by the owner's decision or the owner requires the full request, the delegate needs one more round to make changes. Ask the owner explicitly for permission unless the pane message already grants it. Send `revise` with all the decisions and `--max-rounds <N+1>` (for example, `--max-rounds 2` at round 1 of 1). Never raise the limit without the owner's permission.

For an escalation about the owner's request, show both sides' `request_check` notes even if no issues are listed. Offer the deciding check's `require` and `accept` outcomes. If either is missing, describe what was requested and what was delivered. If the owner accepts the result, the next review can carry a request ruling:

```bash
"<base>/scripts/difftwice.mjs" review --session <id> --issues - <<'TWICE_REVIEW'
verdict: approve
summary: The owner accepted this scope.

## request_check
status: narrowed-accepted
notes: The owner accepts CSV only for this release.
owner: true
TWICE_REVIEW
```

Use `matches` when the owner settles that the request is met, or `narrowed-accepted` when they accept a narrower result. This requires `owner: true` and non-empty decision notes; these are owner decisions, not additional statuses the delegate may report. A request ruling may be recorded before an escalation as well. Summaries, `status`, the report and later build prompts show every ruling in order with its round, including after `retry --fresh`. Each ruling is an accepted amendment. The later one applies in a conflict. The latest covers checks through its round. Checks reported in later rounds are assessed again. New gaps still get `Request: ` issues, and parked issues and round limits still apply. If the owner instead requires a fix, raise a `Request: ` issue with `owner: true` and `verdict: revise` so the delegate acts on it.

## Finish or discard

After `DONE` (or whenever the user decides to stop), speak in the owner's language and omit the receipt labels. First give the failure count and each command and exit code, including tests marked `not reported`. Identify failures the delegate missed or reported as passes. If the log shows that a test marked `skipped` failed, name the command and exit code. Then give the facts from `Result:`, followed by the most important thing nobody checked. Point out any open issue whose severity dropped from critical or high. Explain any missing checks and gaps. For a reported check, a later confirmed pass in the same turn clears a failure warning only if the full commands in the log match and any recorded working directories agree. Then ask the owner how to proceed. A post-approval round has no receipt. Summaries, reports and the pane keep the checks from the last real delegate turn.

Omit `--session` to use the only match for the current directory. An empty or whitespace-only ID stops the command before lookup. The runner verifies the registered worktree, its attached branch and the expected commit before recording a review, starting any delegate turn, finishing or discarding. If this check refuses a review, restore the checkout and rerun the review. If a queued turn fails the check when it gets a slot, restore the checkout and run `retry`. After an interrupted turn, offer `retry` first. If the worktree matches the last reviewed snapshot and no paid answer awaits recording, `status` also offers `"<base>/scripts/difftwice.mjs" review --session <id> --as-is`. Run it only on the owner's word. If files differ, name them and offer `retry`, `finish --unreviewed` or `discard`.

If the branch has moved, the error identifies the build worktree and prints the `git log` range from the session base to the branch tip. The owner can finish the branch by hand. To continue the session, save the current tip on a backup branch, run the printed `git reset --soft` in the build worktree, and rerun the original command. The soft reset preserves the index and working files.

- `"<base>/scripts/difftwice.mjs" finish --session <id>` compares the worktree with the approved snapshot, commits on the build branch, and checks both the commit and the files left by hooks. A change at either check returns the files as a review round and undoes any finish commit. Continue with the printed `review` command. A successful finish removes the clean worktree and prints the branch and commit.
- A build cannot use `--untrusted`. For external pull requests and downloaded files, start a Codex review or audit with `--untrusted`. Codex starts in an empty folder without the project's `AGENTS.md`, `.codex` settings or skills. Only the reviewer is restricted. Code can still try to steer it, and it can read outside the project and use the owner's MCP servers and web search. Claude must not install, build or run that code without the owner's word. A downloaded `.git` can make Git run commands. Delete that `.git` first or use `--kind file` from outside the folder.
- Only files visible to Git reach the branch. Show ignored paths to the owner. `finish` moves ignored work into the session's `ignored/` folder. It skips caches, dependencies, links and output folders over 10 MB, such as `dist/` next to `package.json`. For each such folder it shows the size and file count. It keeps `log/`, `storage/` and the rest of `tmp/` regardless of size. If the branch needs a file, have the delegate move it or change `.gitignore` before approval. Never do this for a possible secret.
- Even `finish --unreviewed` stops if merging could overwrite ignored files in the owner's checkout. In a sparse checkout this includes untracked files. If the base already has the paths, the delegate must not remove them. Ask the owner to move their copies first. For paths added by the build, have the delegate leave them out, above all links such as `node_modules`. Only if the branch needs them, ask the owner to move their copies first.
- Submodule folders start empty in the build worktree. The branch records each submodule's commit only. For tests, run `git submodule update --init` in the worktree. To change versions, check out the published commit there and leave it in place for review. A clean checkout of that version can stay through `finish`.
- `finish` names files that would be lost. Save what is needed outside the worktree, then delete or restore those files. Keep the submodule folder itself to preserve the selected version. To clean up test output, preview `git clean -ndx` in the submodule first. Run `git clean -fdx` only if everything listed can go, including ignored files and other untracked work.
- For local commits or stashes, `finish` names the submodule's Git folder. Run `git stash` and `git push` inside that folder, because an emptied submodule folder belongs to the parent repository. Save needed work outside the worktree before dropping stashes. Push commits to the submodule's own repository only with the owner's approval. To discard the local history, or if `finish` still stops after the push, delete the named Git folder and empty the submodule folder only after saving the work. That brings back the old version. If the build changes it, run `git submodule update --init -- <submodule folder>` and check out the published commit again. Without the path, the command also resets other moved submodules. Avoid `git submodule deinit` because it also changes the owner's configuration.
- A nested repository also blocks `finish`. If its files belong in this project, first remove any submodule entry from the worktree's index with `git rm -f --cached -- <folder>`. Then move the nested `.git` directory somewhere safe outside the worktree to preserve its history. If you already moved it and the entry was newly staged, use `git restore --staged -- <folder>`. Leave the files in place for review.
- If Git cannot read the worktree after a turn, the runner saves the paid answer. Fix what the error names, then run `retry`. It records that answer without another turn. `retry --fresh` drops it and pays for a new one.
- Use `"<base>/scripts/difftwice.mjs" finish --unreviewed --session <id>` only on the owner's explicit word. The commit body and report record the round and phase, including when the tree has no changes to commit.
- `"<base>/scripts/difftwice.mjs" verify --session <id>` checks the worktree and reports staged differences. If nothing is staged in a build, it reports that `finish` will stage the worktree. A divergent partial staging fails verification. After finish it checks the branch commit and reports if the branch has been deleted. After `discard` the session is closed and the branch is gone. Start a new build with `"<base>/scripts/difftwice.mjs" start --kind build --subject <spec>`.
- `"<base>/scripts/difftwice.mjs" discard --session <id>` removes the worktree and deletes the session's branch. Before running this command, name the branch that will be deleted and tell the owner that work saved only in the worktree will be lost. The runner rechecks the session phase and refuses a finished or previously discarded build. After deletion, `status` and `report.md` show `discarded` separately from the last review decision.

Both change the user's repository: run them only after the user agrees.
