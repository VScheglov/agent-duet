#!/usr/bin/env node
// A scripted stand-in for the `codex` binary, used only by assets/capture/pane.mjs to draw the README
// images. It speaks the same protocol as the real CLI (and as tests/fake-codex.mjs): the prompt on
// stdin, JSON events on stdout, the reply in the file named by -o. Unlike the test fake it can narrate,
// post a plan and pause in the middle of a command, so a running round can be captured.
//   DEMO_CODEX_SCRIPT  JSON array, one entry per call:
//     { narration, plan: [{ text, completed }], commands: [{ command, exit_code }],
//       holdOn: "<file>", reply: {...}, usage: { input_tokens, cached_input_tokens, output_tokens } }
//     holdOn: start the last command, then wait until the file exists before finishing the turn.
//   DEMO_CODEX_STATE   counts the calls, so each call replays the next entry.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args[0] === 'app-server') process.exit(1);
fs.readFileSync(0, 'utf8'); // the prompt; the demo's replies are scripted
const script = JSON.parse(fs.readFileSync(process.env.DEMO_CODEX_SCRIPT, 'utf8'));
const statePath = process.env.DEMO_CODEX_STATE;
const calls = fs.existsSync(statePath) ? Number(fs.readFileSync(statePath, 'utf8')) : 0;
fs.writeFileSync(statePath, String(calls + 1));
const step = script[calls];
if (!step) {
  console.error('demo codex: no scripted reply left');
  process.exit(1);
}

const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const resume = args[0] === 'exec' && args[1] === 'resume';
const threadId = resume ? args[2] : crypto.randomUUID();
emit({ type: 'thread.started', thread_id: threadId });
emit({ type: 'turn.started' });
if (step.plan) emit({ type: 'item.completed', item: { id: 'plan_0', type: 'todo_list', items: step.plan } });
if (step.narration) emit({ type: 'item.completed', item: { id: 'said_0', type: 'agent_message', text: step.narration } });

const commands = step.commands ?? [];
for (const [i, entry] of commands.entries()) {
  const item = { id: `command_${i}`, type: 'command_execution', command: `/bin/zsh -lc '${entry.command.replace(/'/g, "'\\''")}'` };
  emit({ type: 'item.started', item: { ...item, exit_code: null, status: 'in_progress' } });
  if (step.holdOn && i === commands.length - 1) {
    // Never outlive the capture: give up after a minute, or when its temporary folder is gone.
    const deadline = Date.now() + 60_000;
    while (!fs.existsSync(step.holdOn)) {
      if (Date.now() > deadline || !fs.existsSync(path.dirname(step.holdOn))) process.exit(1);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  const exit_code = entry.exit_code ?? 0;
  emit({ type: 'item.completed', item: { ...item, exit_code, status: exit_code === 0 ? 'completed' : 'failed' } });
}
// Leave a rollout after the first turn so the runner resumes this thread.
if (!resume) {
  const dir = path.join(process.env.CODEX_HOME, 'sessions', '2026', '10', '04');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `rollout-demo-${threadId}.jsonl`), '');
}
fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(step.reply));
emit({ type: 'item.completed', item: { id: 'reply_0', type: 'agent_message', text: JSON.stringify(step.reply) } });
emit({ type: 'turn.completed', usage: step.usage });
