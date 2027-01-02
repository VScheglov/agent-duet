[← README](../README.md)

[Guide](guide.md) · [Pane](pane.md) · [Verification](verification.md) · [Engines](engines.md) · [Configuration](configuration.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

## Security

- Each engine works with its usual setup: your configuration, model, effort, configured MCP servers and the other tools available to it.
- A `code` review sends the changes in your working files, including new files Git does not ignore. If the staged version of a file differs, the working version is reviewed. The reviewer can also open the rest of the project, and Claude fixes findings in the same files. A separate branch does not limit what either of them can read or change. For a first try, use a separate folder such as [the practice project](guide.md#a-small-project-for-your-first-review).
- For a review, `--sandbox inherit` keeps your Codex settings. Codex may be able to edit files. Only the prompt tells the reviewer not to edit, commit or change external systems. A build requests `workspace-write` when no mode or profile is set. The `Model:` line in `status`, summaries and reports shows the mode when known. An explicit mode applies on every turn. See [Engine differences](engines.md#engine-differences).
- **agy's read-only is a promise plus a check after the turn, not an enforced sandbox.** It denies `write_file`, but shell commands can write. Before and after each read-only turn, the runner fingerprints tracked and untracked non-ignored files under the working directory in a Git repository; outside Git, it scans a capped set of files. It records and warns about detected changes without undoing them. Ignored files, paths outside the working directory, files beyond the cap, and changes reverted before the check can go unnoticed. The check cannot make untrusted code safe to run.
- **MCP permissions are separate from shell permissions.** In agy 1.5.10 read-only mode, a matching Antigravity grant lets the whole MCP tool run. Without a grant, headless agy denies the call, and the turn fails if no usable answer follows. A granted tool uses its configured access, which can include writes to external systems. Only the prompt prohibits those writes. Codex's shell sandbox applies to shell commands. Its MCP tools use their configured access and the prompt forbids writes through them too.
- **macOS keychain and temporary `HOME`.** Keep the real `HOME` when starting agy, claude, gh, Git credential helpers or `security`. Since 1.5.9 agy stores its OAuth token in the macOS keychain. When it cannot read that token it can open Google sign-in in your browser. For tests, pin `DIFFTWICE_AGY_BIN` to a fake and use a disposable `DIFFTWICE_AGY_HOME`. For claude and gh, supply `CLAUDE_CODE_OAUTH_TOKEN` or `GH_TOKEN` when available. If macOS shows a “keychain not found” dialog, click **Cancel**. “Reset to Defaults” creates a new keychain. Linking `~/Library/Keychains` into a test home gives the process access to your whole keychain.

### Someone else's code

For external pull requests and downloaded files, ask for `--engine codex --untrusted`. With a normal start, trusting a project in Codex lets it run MCP commands and read `AGENTS.md` from **every branch** checked out there, even with `--sandbox read-only`. With `--untrusted`, Codex starts each turn in a new empty folder with a read-only shell. It does not load the project's `AGENTS.md`, `.codex` settings or skills. This works for reviews and audits only.

Only the reviewer is restricted. Text in code can still try to steer it. It may run the project's code in that shell. Even in read-only mode it can read ignored files such as `.env` and files outside the project. It can use your MCP servers and web search. Claude must get your permission before installing dependencies, building or running that code. A downloaded folder's own `.git` can make Git run commands. Delete that `.git` first or use `--kind file` from outside the folder.

### Secrets and changes during review

Before a code snapshot, the runner checks new regular files against the base, skipping paths already submitted. It checks every name and reads up to 100 KB each from at most 2,000 files. This can miss secrets. A removed file's old text is still part of the diff. If it stops, remove the listed files from the change. Replace a secret already in history. Only if the files are safe to send, authorize `--allow-secrets` on `start --kind code`, `reply` or `retry`. Runner diffs disable `textconv`. A `git diff` the reviewer runs itself can still show decrypted text.

A review covers the files as submitted. The runner lists changes detected during a turn, including failed attempts. Inspect its patch or document copies before undoing anything. After DONE, remove what a command left behind, then run `verify` for code. See [Verification](verification.md).

### What runs in your sessions

Typing `/difftwice:run` lets Claude run the plugin's runner without asking until that turn ends. Each round runs in the background, so Claude answers in a later turn. In Manual mode (`default` in the settings), Claude Code asks for permission again before sending that answer. Choosing “don't ask again” saves a rule for that runner command (such as `reply`) in this project. In auto mode, where new terminal and VS Code sessions start, a classifier reviews commands and these questions don't appear.

To allow all commands of the installed runner in every project, add this rule to `permissions.allow` in `~/.claude/settings.json`. Replace `/Users/you` with the full path to your home folder and keep `*` in place of the plugin version.

```json
{
  "permissions": {
    "allow": [
      "Bash(\"/Users/you/.claude/plugins/cache/difftwice/difftwice/*/scripts/difftwice.mjs\" *)"
    ]
  }
}
```

Claude Code still asks when it can't check a command, for example if the command exceeds 10,000 characters or contains a single or double quote after `{` and before the next `}`. This includes the answer text. Other commands, including other `node` commands, follow your permission settings.

The module loads in every Claude Code session and reads the text of each Bash command. During a code review or build, it blocks `git commit`, `git push` and `git stash` in that folder and when it cannot tell which folder the command uses. The [guard](pane.md#git-write-guard) lasts up to 12 hours after the last session update. Commands you type in your own terminal are never blocked.

When a review or build waits for Claude and Claude ends its turn, the module can send Claude back once per turn for up to 12 hours. While a review, build or audit of this session is open, it adds a short status note to messages you send in that project.

The module polls its own session folder for the pane, the line above the prompt and notifications. During a turn it also checks when the engine last wrote to its own conversation log. It keeps the pane language, token counts and a small trace file in the session folder. It runs the plugin's runner and small local programs (`ps`, `kill`, `tail`, `head`, `grep`, `mkdir`, `sh` when it cannot run Node.js, plus `defaults` and `afplay` on macOS). It makes no network calls.
