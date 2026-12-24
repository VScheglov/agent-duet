# Security

## Reporting a vulnerability

Please report it privately: open the repository's **Security** tab and choose **Report a vulnerability** ([direct link](https://github.com/VScheglov/agent-duet/security/advisories/new)). Do not put the details in a public issue.

Include the plugin version (`.claude-plugin/plugin.json`), the engine and its version (Codex CLI or agy), your platform, and the steps that show the problem. You will get an answer in the advisory thread.

Fixes go into the latest release; older versions are not patched.

## What counts

agent-duet starts other tools with your own permissions, so these are in scope:

- a way for reviewed content (a diff, a file, a delegate's reply) to make the runner or the module run something, write outside the session's files, or record an approval that was not given;
- a way around the checks [the verification guide](docs/verification.md) describes as enforced: approval tied to the reviewed tree, `finish` and `verify`, the verification receipts;
- session data exposed to other users of the machine.

Session directories hold prompts, replies, source snapshots and ignored files kept from builds. The runner creates these directories with mode `0700` and tries to remove group and other permissions when loading an existing session.

## What the plugin does not enforce

These limits are by design and are described in [Security](docs/security.md); they are not vulnerabilities by themselves:

- Each engine runs with your configuration and MCP servers. A review keeps your permissions. A Codex build asks for write access when you have set none. The plugin adds no sandbox of its own.
- agy has no enforced read-only mode. A read-only turn is a promise in the prompt plus a file check after the turn.
- Writes through MCP tools are forbidden by the prompt, not by a sandbox.
- The commit guard stops Claude's slips. It does not recognise Git aliases or scripts that commit, and it is not a sandbox.

The plugin makes no network calls of its own. It talks to the engine CLIs and to git on your machine.
