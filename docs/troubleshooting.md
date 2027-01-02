[← README](../README.md)

[Guide](guide.md) · [Pane](pane.md) · [Verification](verification.md) · [Engines](engines.md) · [Configuration](configuration.md) · [Security](security.md) · [Development](development.md)

## Troubleshooting

- **Codex is not installed.** If you have only agy, run `/difftwice:run code --engine agy`. If you omit the flag, Claude asks before sending the code to Google. You can [make agy the default](engines.md#engine-differences).

- **The pane opens empty.** Your Claude Code is older than 2.1.326. Run `claude update` and start a new session. Versions before 2.1.323 install the plugin without a warning; 2.1.323 to 2.1.325 refuse it.
- **Claude Code asks before every runner command.** Choose “don't ask again” for the command that starts with the path to `scripts/difftwice.mjs`. Avoid granting `node *`, which would allow other scripts too. See [What runs in your sessions](security.md#what-runs-in-your-sessions) for the rule covering all runner commands and its limits.
- **`permission denied` or `env: node: No such file or directory`.** The runner may have lost its execute bit, or `node` may be available only as a shell function. Ask Claude to retry with `node` before the quoted path. To restore direct calls, make the script executable and ensure the Node.js executable is on `PATH`.
- **Claude says it can't commit.** A code review is open for that folder. Let it finish, close it with `/difftwice close <id>` (the report is kept), or run Git yourself. If a round is running, stop it in the pane before closing. A failed or stopped review does not block commits.
- **Codex is not signed in.** Run `codex login` in a terminal, then `retry`. If no session was created, repeat the original command. If the provider uses an API key for sign-in, check that key.
- **The reviewer could not run the tests.** Check the sandbox on the `Model:` line. A review uses your Codex settings. If they set no mode and you have never told Codex whether you trust this project, the reviewer can only read files. Trust lets Codex run MCP commands and read `AGENTS.md` from every branch checked out there. For checks that write files, start a new review with `--sandbox workspace-write` on code you control. If `default_permissions` sets read-only access, change it to `":workspace"` in `config.toml` instead. Update Codex to 0.169.0 or later before requesting writes in a project it does not know.
- **A build changed nothing.** Look for ignored files in the summary. Only files visible to Git reach the branch. `finish` keeps ignored work in the session folder. For exceptions see [Verification](verification.md). For older builds stuck in read-only mode, `retry` or the next `review` that starts a turn requests write access unless your settings forbid it.

After a crash, use `status`. For an interrupted start without a round, use `discard`. Otherwise `retry` checks the previous delegate’s process group, start time and command and stops a matching group before resuming. Answers already recorded with the round need no resubmission. After a completed round, `status` can also offer `--as-is`. Choose it only if you accept the unchecked fixes and any reported gap in your request.

If the runner dies, the group leader stops the other members of its group when the delegate exits. To stop the group sooner, use `/difftwice stop` or `stop --session <id>`. This keeps the saved round, branch and worktree. If the leader has gone but the group is still present, the runner lists the processes and refuses to signal them. Wait for them to exit before trying `retry`, `finish`, `discard` or a new start in that worktree.

The runner stops the delegate’s own process group. When asked to exit, Codex also stops its command groups. A detached process or a command left behind when the delegate was killed can outlive the turn and change files after the snapshot. In a build, the runner warns about processes still working in the worktree or its subdirectories. It does not stop them. Wait for them to exit or stop them yourself before continuing. If the summary says “could not list processes in the worktree”, this check did not run. On macOS that can happen while some program waits for a network drive that does not respond. It does not affect the round itself. `finish` still compares the worktree with the approved tree.

If `git worktree add` fails, check the exit code and `post-checkout` hook. The runner removes its own worktree and branch when it can verify them. If cleanup fails, fix the reported problem and use the printed `discard --session <id>` command before repeating `start`.

### agy (tested with 1.5.10)

- **No output while starting.** agy waits for all configured MCP servers to connect before working. Check VPN and network access, and run `agy mcp list` with the same agy configuration: one unreachable server can hold up the turn. The queue and any configured turn limit still apply.
- **Sign-in or credential manager error.** The runner blocks automatic browser sign-in during agy startup and stops on a credential failure. Unlock your keychain and sign in to agy from a terminal with your real `HOME` before retrying.
- **A tool is denied.** A successful turn keeps its answer and lists the denied action. If an MCP denial ends a read-only turn, choose **Always Allow** for the named tool in the Antigravity app or add its `mcp(<server>/<tool>)` entry to `userSettings.globalPermissionGrants.allow` in `~/.gemini/config/config.json`. To avoid the denied call, forbid MCP in the task and start a new audit, or start a new audit with `--engine codex`. For other tool denials, check the allowed tools in agy's settings.
- **A long command is unconfirmed.** The runner recovers clipped commands from the full conversation transcript. If a command cannot be recovered, the receipt gives truncation as the reason. A cancelled command or output without agy's exit header also leaves the exit unconfirmed.
- **Retry starts over.** Check that the saved conversation `.db` is still in `DIFFTWICE_AGY_HOME` (default `~/.gemini/antigravity-cli`). `retry` uses `--conversation` only when it is there; `--fresh` restarts on purpose.
- **Read-only violation.** Inspect the recorded paths before going on. The comparison excludes the active runner's event logs, state and answer even when session storage is inside the project. It records changes to subject files without undoing them. See [Security](security.md#security).

### Codex CLI pitfalls (0.159)

- `codex exec` waits for EOF on stdin when stdin is not a terminal, and hangs silently. The runner sends the prompt through stdin and closes it.
- `codex exec resume` does not accept `--sandbox`, `--cd` or `--color`.
- `-c 'mcp_servers={}'` does not disable MCP: values are merged, not replaced.
- `codex mcp list --json` prints server environment variables **unmasked**, including tokens.
