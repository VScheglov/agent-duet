#!/usr/bin/env node
// Fake `codex` for tests: replays scripted reviewer replies and records every call.
//   FAKE_CODEX_SCRIPT  JSON array, one entry per call:
//                        {"reply": {...}}                   answer
//                        {"reply": {...}, "delayMs": 1500}  answer after a pause
//                        {"hang": true}                     never answer (dies on SIGTERM)
//                        {"hang": true, "ignoreTerm": true} never answer, ignore SIGTERM
//                        {"fail": "message"}                exit 1 with the message on stderr
//                      any entry may add "descendant": "stdout" | "quiet" | "writer": a child that ignores
//                      SIGTERM and either keeps our stdout open or holds no pipe at all,
//                      "descendant": "detached": a child in a separate group and a nested directory,
//                      "write": {"file": "text"}: files the implementer writes (build mode),
//                      "commands": [{"command": "node --test", "exit_code": 0, "status": "completed"}]:
//                      shell events only (never executed); completed: false emits just the start,
//                      rawCommand overrides the usual /bin/zsh -lc wrapper for shell-format tests,
//                      and "tier": "priority": the service tier logged for the turn, as Codex 0.160 logs it
//                      in $CODEX_HOME/sessions/…/rollout-…-<thread>.jsonl before the thread is named;
//                      "context": {"model": "m", "effort": "high"}: the turn's own settings, logged the same way;
//                      a "hang" entry with "started": true names its thread (and logs a "tier") first,
//                      like a Codex cut off midway through its work
//   FAKE_CODEX_SETUP  JSON app-server answers (version, config, origins, account, requiresOpenaiAuth), hang or exit.
//   FAKE_CODEX_STATE   JSON file where calls (args, prompt, cwd) are appended; descendants' pids go to <file>.pids
import { createInterface } from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--version') {
  console.log('codex-cli 1.2.3');
  process.exit(0);
}
// The setup probe never consumes a turn.
if (args[0] === 'app-server') {
  if (!process.env.FAKE_CODEX_SETUP || args.join(' ') !== 'app-server -c features.plugins=false') process.exit(1);
  const setup = JSON.parse(process.env.FAKE_CODEX_SETUP);
  if (setup.exit) process.exit(1);
  if (setup.noise) console.log('wrapper is ready');
  if (setup.worktreeConfig && path.basename(process.cwd()) === 'worktree') setup.config = setup.worktreeConfig;
  if (setup.probe) fs.appendFileSync(setup.probe, JSON.stringify({ cwd: process.cwd(), pid: process.pid }) + '\n');
  if (setup.hang) await new Promise(() => setInterval(() => {}, 1000));
  const respond = (id, result) => console.log(JSON.stringify({ id, result }));
  let initialized = false;
  for await (const line of createInterface({ input: process.stdin })) {
    const { method, params, id } = JSON.parse(line);
    if (method === 'initialize' && params.clientInfo.name === 'difftwice') {
      respond(id, { userAgent: `difftwice/${setup.version ?? '0.179.0'} (test)` });
    } else if (method === 'initialized') initialized = true;
    else if (!initialized) process.exit(1);
    else if (method === 'config/read' && params.includeLayers === false && params.cwd === process.cwd()) {
      if (setup.error) console.log(JSON.stringify({ id, error: setup.error }));
      else respond(id, { config: setup.config ?? {}, origins: setup.origins });
      console.log(JSON.stringify({ method: 'notification' }));
    } else if (method === 'account/read' && params.refreshToken === false) {
      respond(id, { account: 'account' in setup ? setup.account : { type: 'chatgpt' }, requiresOpenaiAuth: setup.requiresOpenaiAuth ?? true });
    } else process.exit(1);
  }
  if (setup.linger) await new Promise(() => setInterval(() => {}, 1000));
  process.exit(setup.exitAfter ?? 0);
}
const prompt = fs.readFileSync(0, 'utf8');
const script = JSON.parse(fs.readFileSync(process.env.FAKE_CODEX_SCRIPT, 'utf8'));
const statePath = process.env.FAKE_CODEX_STATE;
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : { calls: [] };
const step = script[state.calls.length];
const subcommand = args[1] === '-C' ? 3 : 1;
const resume = args[0] === 'exec' && args[subcommand] === 'resume';
const threadId = resume ? args[subcommand + 1] : crypto.randomUUID();
const call = { args, prompt, cwd: process.cwd(), threadId };
if (step?.exclusive) {
  fs.writeFileSync(step.exclusive, String(process.pid), { flag: 'wx' });
  process.once('exit', () => fs.rmSync(step.exclusive, { force: true }));
}
if (step?.probePid) call.pid = process.pid;
if (step?.mustBeGone) {
  try { process.kill(step.mustBeGone, 0); process.exit(9); } catch {}
}
if (step?.probeEnv) call.gitSelectors = step.probeEnv.filter((key) => key in process.env);
state.calls.push(call);
fs.writeFileSync(statePath, JSON.stringify(state, null, 2));

// Like a stuck MCP server: ignores SIGTERM or detaches and outlives us.
function stubbornDescendant(kind) {
  const writer = `
    const fs = require('node:fs');
    const file = process.env.FAKE_CODEX_STATE;
    process.on('SIGTERM', () => fs.writeFileSync(file + '.term', ''));
    fs.writeFileSync(file + '.ready', '');
    setInterval(() => {
      if (!fs.existsSync(file + '.release')) return;
      fs.writeFileSync('result.txt', 'old writer');
      process.exit(0);
    }, 20);
    setTimeout(() => process.exit(1), 20000);`;
  const detached = kind === 'detached';
  if (detached) fs.mkdirSync('nested', { recursive: true });
  const args = detached ? ['-e', 'setTimeout(() => {}, 60000)', '--', '--api-key=difftwice-test-marker']
    : kind === 'writer' ? ['-e', writer, '--', '--api-key=difftwice-test-marker']
    : ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"];
  const child = spawn(process.execPath, args, {
    detached, cwd: detached ? 'nested' : undefined,
    stdio: kind === 'stdout' ? ['ignore', 'inherit', 'inherit'] : 'ignore',
  });
  child.unref();
  fs.appendFileSync(`${statePath}.pids`, `${child.pid}\n`);
}

// One log file per thread, appended to on every turn, like Codex's own.
function logRecord(threadId, type, payload) {
  const dir = path.join(process.env.CODEX_HOME, 'sessions', '2026', '10', '04');
  fs.mkdirSync(dir, { recursive: true });
  const record = {
    timestamp: new Date().toISOString(),
    type,
    payload,
  };
  fs.appendFileSync(path.join(dir, `rollout-2026-10-04T00-00-00-${threadId}.jsonl`), `${JSON.stringify(record)}\n`);
}

if (step?.selfKill) process.kill(process.pid, 'SIGKILL');
if (!step || step.fail) {
  console.error(step?.fail || 'fake codex: no scripted reply left');
  process.exit(1);
}
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
function emitCommands() {
  for (const [i, entry] of (step.commands ?? []).entries()) {
    const command = entry.rawCommand ?? `/bin/zsh -lc '${entry.command.replace(/'/g, "'\\''")}'`;
    const item = { id: `command_${i}`, type: 'command_execution', command };
    emit({ type: 'item.started', item: { ...item, exit_code: null, status: 'in_progress' } });
    if (entry.completed === false) continue;
    const exit_code = Object.hasOwn(entry, 'exit_code') ? entry.exit_code : 0;
    emit({ type: 'item.completed', item: { ...item, exit_code, status: entry.status ?? (exit_code === 0 ? 'completed' : 'failed') } });
  }
}
// Opening a thread and accepting a user message are separate events.
if (!step.hang || step.started) {
  if (!step.noRollout) {
    if (!resume) logRecord(threadId, 'session_meta', { id: threadId });
    if (step.sandbox || step.context) logRecord(threadId, 'turn_context', { ...step.context, ...(step.sandbox ? { sandbox_policy: { type: step.sandbox } } : {}) });
    if (step.tier) logRecord(threadId, 'event_msg', { type: 'thread_settings_applied', thread_id: threadId, thread_settings: { service_tier: step.tier } });
    if (!step.threadOnly) logRecord(threadId, 'event_msg', { type: 'user_message', message: prompt });
  }
  emit({ type: 'thread.started', thread_id: threadId });
  if (!step.threadOnly && !step.rolloutOnly) emit({ type: 'turn.started' });
}
if (step.interrupt) process.exit(1);
if (step.hang) {
  emitCommands();
  if (step.descendant) stubbornDescendant(step.descendant);
  if (step.ignoreTerm) process.on('SIGTERM', () => {});
  setInterval(() => {}, 1000);
} else {
  emitCommands();
  if (step.delayMs) await new Promise((resolve) => setTimeout(resolve, step.delayMs));
  // Simulate changes made by the delegate or one of its checks.
  for (const [file, text] of Object.entries(step.write ?? {})) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (text === null) fs.unlinkSync(file);
    else fs.writeFileSync(file, text);
  }
  if (step.replaceDir) {
    fs.rmSync(step.replaceDir, { recursive: true });
    if (step.link?.[1] !== step.replaceDir) fs.writeFileSync(step.replaceDir, 'replacement');
  }
  if (step.link) fs.symlinkSync(...step.link);
  if (step.linked) execFileSync('git', ['worktree', 'add', '-q', '--detach', step.linked]);
  if (step.commitIn) execFileSync('git', ['-C', step.commitIn, 'commit', '--allow-empty', '-qm', 'nested']);
  if (step.turnFailed) {
    emit({ type: 'turn.failed', error: { message: step.turnFailed } });
    process.exitCode = 1;
  } else {
    if (step.stage) execFileSync('git', ['add', '--', ...step.stage]);
    fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(step.reply));
    emit({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: JSON.stringify(step.reply) } });
    const turns = state.calls.filter(c => c.threadId === threadId).length;
    emit({ type: 'turn.completed', usage: {
      input_tokens: turns * 182_000, cached_input_tokens: turns * 160_000, cache_write_input_tokens: 0,
      output_tokens: turns * 6400, reasoning_output_tokens: turns * 3100,
    } });
    if (step.waitAfterAnswer) {
      fs.writeFileSync(step.waitAfterAnswer, 'completed');
      await new Promise(resolve => setTimeout(resolve, 6000));
    }
    if (step.descendant) stubbornDescendant(step.descendant);
  }
}
