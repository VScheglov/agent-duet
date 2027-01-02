#!/usr/bin/env node
// Self-test for the mod (hooks/register.tsx) on a stand-in engine: node tests/mod.mjs
// The sessions it reads are real ones, made by scripts/difftwice.mjs against the fake Codex.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { BELOW, boot as bootEngine, compile, lines, nodes } from './mod-engine.mjs';
import { olderPlugin } from './older-plugin.mjs';
import { testCommitHook } from './commit-hook.mjs';
import { testCommitPane } from './commit-pane.mjs';
import { testDemo } from './demo.mjs';
import { doctorPaneTests } from './doctor.mjs';
import { failureCases, rerunCases, reviewReceipt } from './verification.mjs';
import { resultFacts, resultText } from '../scripts/result.mjs';
import { assertRunnerCommands } from './answers.mjs';
import { decisionCard, layout as captureLayout } from '../assets/capture/pane.mjs';

// Check every tree this suite draws, including the band, footer and open folds.
const themeKeys = new Set(['text', 'inverseText', 'inactive', 'subtle', 'suggestion', 'remember', 'success', 'error',
  'warning', 'merged', 'claude', 'permission', 'planMode', 'autoAccept', 'promptBorder', 'bashBorder', 'ide',
  'diffAdded', 'diffRemoved', 'diffAddedDimmed', 'diffRemovedDimmed', 'diffAddedWord', 'diffRemovedWord']);
async function boot(file, options) {
  const engine = await bootEngine(file, options);
  const render = engine.render;
  engine.render = async (...args) => {
    const tree = await render(...args);
    for (const { type, props } of nodes(tree)) {
      for (const key of ['color', 'backgroundColor', 'borderColor']) {
        if (props[key] != null) assert.ok(themeKeys.has(props[key]), `${type}.${key} = ${props[key]}`);
      }
    }
    return tree;
  };
  return engine;
}

const byKey = (tree, key) => nodes(tree).find((node) => node.props.key === key);
async function openDetails(engine) {
  let pane = await engine.render('Pane');
  if (byKey(pane, 'details')?.props.label.startsWith('▸')) {
    await engine.press(pane, 'details');
    pane = await engine.render('Pane');
  }
  return pane;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TWICE = path.join(HERE, '..', 'scripts', 'difftwice.mjs');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'difftwice-mod-')));
const repo = path.join(tmp, 'repo');
const elsewhere = path.join(tmp, 'elsewhere');
const insideSpace = path.join(repo, 'in with space');
const outsideSpace = path.join(tmp, 'elsewhere with space');
const home = path.join(tmp, 'state');
const scriptFile = path.join(tmp, 'codex-script.json');
const fakeState = path.join(tmp, 'codex-calls.json');
const decisions = JSON.stringify({ 1: 'continue', 2: 'escalate', 3: 'done' });

const baseEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:DIFFTWICE|AGENT_DUET|CODEX_DUET)_/.test(key))),
  DIFFTWICE_ENGINE: 'codex',
  DIFFTWICE_TEST_PORTABLE: process.env.DIFFTWICE_TEST_PORTABLE,
  DIFFTWICE_HOME: home,
  DIFFTWICE_CODEX_BIN: path.join(HERE, 'fake-codex.mjs'),
  DIFFTWICE_AGY_BIN: path.join(HERE, 'fake-agy.mjs'),
  DIFFTWICE_AGY_HOME: path.join(tmp, 'agy-home'),
  DIFFTWICE_POLICY: path.join(HERE, 'fixture-policy.mjs'),
  FAKE_CODEX_SCRIPT: scriptFile,
  FAKE_CODEX_STATE: fakeState,
  FIXTURE_DECISIONS: decisions,
  CODEX_HOME: path.join(tmp, 'no-codex-home'), // no model catalog, none of the owner's defaults
  DIFFTWICE_MODEL: '',
  DIFFTWICE_EFFORT: '',
  CLAUDE_CODE_SESSION_ID: 'claude-me', // the session the stand-in engine is, unless a call says otherwise
};

const issue = (id, status, severity = 'high', extra = {}) => ({
  id, status, severity, title: `Issue ${id}`, body: `Body of ${id}`, location: 'a.js:1',
  recommendation: `Fix ${id}`, confidence: 0.8, reply: '', ...extra,
});
const disputedIssue = (id, extra = {}) => issue(id, 'open', 'high', {
  author: { action: 'disputed', note: 'The caller checks this input.', round: 1 }, ...extra,
});
const turn = (verdict, issues) => ({ reply: { verdict, summary: `summary: ${verdict}`, issues } });
const responses = (list) => JSON.stringify({ changes: 'x', responses: list });

function scriptCodex(steps) {
  fs.writeFileSync(scriptFile, JSON.stringify(steps));
  fs.rmSync(fakeState, { force: true });
}
function twice(args, input = '', env = {}, cwd = repo) {
  const r = spawnSync(process.execPath, [TWICE, ...args], { cwd, input, env: { ...baseEnv, ...env }, encoding: 'utf8' });
  assertRunnerCommands(r.stdout);
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function git(args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}
const sessionId = (out) => /difftwice (\d{8}-\d{6}-[0-9a-f]{4})/.exec(out)?.[1];
const stateFile = (sid) => path.join(home, sid, 'state.json');
// The pane rereads a ledger only when its mtime or size changes, and Linux can give two quick writes the same mtime.
function writeLedger(file, text) {
  const before = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  fs.writeFileSync(file, text);
  if (!(fs.statSync(file).mtimeMs <= before)) return;
  fs.utimesSync(file, Date.now() / 1000, (before + 1) / 1000);
  assert.ok(fs.statSync(file).mtimeMs > before);
}
const rewrite = (sid, change) => {
  const st = JSON.parse(fs.readFileSync(stateFile(sid), 'utf8'));
  writeLedger(stateFile(sid), JSON.stringify({ ...st, ...change(st), updatedAt: new Date().toISOString() }));
};
const footer = async (E, options) => lines(await E.render('SessionMode', options));
const RUNNER = `"${TWICE}"`;

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

fs.mkdirSync(repo);
fs.mkdirSync(elsewhere);
fs.mkdirSync(path.join(repo, 'sub'));
fs.mkdirSync(insideSpace);
fs.mkdirSync(outsideSpace);
git(['init', '-q']);
fs.writeFileSync(path.join(repo, 'a.js'), 'export const a = 1;\n');
git(['add', 'a.js']);
git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'a']);

async function waitFor(check, timeoutMs = 2000) {
  const until = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const compiled = compile(path.join(HERE, '..', 'hooks', 'register.tsx'), tmp);
// installed from a marketplace, the plugin lives in a folder of the engine's choosing, not in ~/.claude/skills
const installed = path.join(tmp, 'plugins', 'cache', 'difftwice', 'difftwice', '0.10.0');
const E = await boot(compiled, { options: { language: 'ru' }, env: { HOME: os.homedir(), DIFFTWICE_HOME: home, CODEX_HOME: baseEnv.CODEX_HOME }, cwd: repo, root: installed });
// The Claude app's sounds, as register.tsx names them; the stub says they exist whatever this machine has.
const APP_SFX = '/Applications/Claude.app/Contents/Resources/ion-dist/audio/voice/sfx';
const APP_SOUNDS = ['tool_approval_needed.mp3', 'enter_voice_mode.mp3', 'disconnected.mp3'];
const SYNTH_SOUNDS = ['sounds/decision.wav', 'sounds/done.wav', 'sounds/error.wav'];
const setAppSounds = (isThere) => APP_SOUNDS.forEach((name) => E.setFile(`${APP_SFX}/${name}`, isThere));
setAppSounds(true);
let id;

await test('rename: legacy language settings survive, with explicit new language and auto taking precedence', async () => {
  for (const [options, pluginConfigs, expected] of [
    [{ language: 'auto' }, { 'agent-duet@skills-dir': { options: { language: 'ru' } } }, /Сессий DiffTwice не найдено/],
    [{ language: 'auto' }, { 'codex-duet@codex-duet': { options: { language: 'zh' } } }, /未找到 DiffTwice 会话/],
    [{ language: 'auto' }, { 'codex-duet@skills-dir': { options: { language: 'ru' } }, 'agent-duet@agent-duet': { options: { language: 'zh' } } }, /未找到 DiffTwice 会话/],
    [{ language: 'auto' }, { 'agent-duet@skills-dir': { options: { language: 'ru' } }, 'agent-duet@agent-duet': { options: { language: 'zh' } } }, /No DiffTwice sessions found/],
    [{ language: 'en' }, { 'agent-duet@skills-dir': { options: { language: 'ru' } } }, /No DiffTwice sessions found/],
    [{ language: 'auto' }, { 'difftwice@skills-dir': { options: { language: 'auto' } }, 'agent-duet@skills-dir': { options: { language: 'ru' } } }, /No DiffTwice sessions found/],
  ]) {
    const m = await boot(compiled, {
      env: { HOME: os.homedir(), DIFFTWICE_HOME: path.join(tmp, 'language-rename'), LC_ALL: 'en_US.UTF-8' },
      cwd: repo, options, settings: { pluginConfigs },
    });
    assert.match(lines(await m.render('Pane')).join('\n'), expected);
  }
});

await test('the pane publishes its resolved language on first use and after each language change', async () => {
  const root = path.join(tmp, 'new-install', 'nested', 'state');
  const entry = path.join(root, '.pane-languages', 'claude-me');
  for (const [option, expected] of [['ru', 'ru'], ['zh', 'zh'], ['en', 'en'], ['auto', 'ru']]) {
    if (fs.existsSync(entry)) fs.utimesSync(entry, 1, 1);
    const engine = await boot(compiled, {
      cwd: repo, options: { language: option },
      env: { HOME: os.homedir(), DIFFTWICE_HOME: root, LANG: 'ru_RU.UTF-8' },
    });
    assert.equal(fs.readFileSync(path.join(root, 'pane-language'), 'utf8').trim(), expected);
    assert.equal(fs.readFileSync(entry, 'utf8').trim(), expected);
    assert.ok(fs.statSync(entry).mtimeMs > 1000);
    await engine.tick();
    assert.deepEqual(engine.atoms.get('difftwice:list'), []);
    assert.doesNotMatch(lines(await engine.render('Pane')).join('\n'), /pane-language/);
  }
});

await test('two Claude windows publish independent languages in either order, with a shared fallback', async () => {
  const windows = [['window-A', 'en'], ['window_B', 'ru']];
  for (const order of [windows, [...windows].reverse()]) {
    const root = path.join(tmp, `windows-${order[0][0]}`);
    const publish = (sessionId, language) => boot(compiled, {
      cwd: repo, sessionId, options: { language }, env: { HOME: os.homedir(), DIFFTWICE_HOME: root },
    });
    const start = (owner, variable, ...args) => {
      scriptCodex([turn('approve', [])]);
      const r = twice(['start', '--kind', 'file', '--subject', 'a.js', ...args], '', {
        DIFFTWICE_HOME: root, CLAUDE_CODE_SESSION_ID: owner, DIFFTWICE_LANGUAGE: variable,
      });
      assert.equal(r.code, 0, r.err);
      return JSON.parse(fs.readFileSync(path.join(root, sessionId(r.out), 'state.json'), 'utf8')).language;
    };
    const first = await publish(...order[0]);
    await publish(...order[1]);
    const decoy = path.join(root, '.pane-languages', 'state.json');
    fs.writeFileSync(decoy, JSON.stringify({
      id: '.pane-languages', owner: order[0][0], cwd: repo, kind: 'code', phase: 'awaiting-author', updatedAt: new Date().toISOString(),
    }));
    await first.tick();
    assert.deepEqual(first.atoms.get('difftwice:list'), []);
    assert.ok(!first.reads.includes(decoy));
    for (const [owner, language] of windows) assert.equal(start(owner), language);
    assert.equal(start(undefined), order[1][1]);
    assert.equal(start('window-A', 'zh'), 'zh');
    assert.equal(start('window-A', 'zh', '--language', 'ru'), 'ru');

    const outside = path.join(root, 'other-language');
    fs.writeFileSync(outside, 'zh');
    await publish('../other-language', 'en');
    assert.equal(fs.readFileSync(outside, 'utf8'), 'zh');
    assert.equal(start('../other-language'), 'en');
  }
});

await test('publishing a window language leaves linked directories and files alone', async () => {
  for (const link of ['directory', 'file']) {
    const root = path.join(tmp, `language-link-${link}`);
    const entries = path.join(root, '.pane-languages');
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside, { recursive: true });
    const target = path.join(outside, 'claude-me');
    fs.writeFileSync(target, 'zh');
    if (link === 'directory') fs.symlinkSync(outside, entries);
    else {
      fs.mkdirSync(entries);
      fs.symlinkSync(target, path.join(entries, 'claude-me'));
    }
    await boot(compiled, { cwd: repo, options: { language: 'en' }, env: { HOME: os.homedir(), DIFFTWICE_HOME: root } });
    assert.equal(fs.readFileSync(target, 'utf8'), 'zh');
    assert.equal(fs.readFileSync(path.join(root, 'pane-language'), 'utf8').trim(), 'en');
  }
});

await test('the pane and status keep the completed Codex model when config.toml changes', async () => {
  const codex = path.join(tmp, 'model-history');
  const config = path.join(codex, 'config.toml');
  const env = { DIFFTWICE_HOME: path.join(tmp, 'model-state'), CODEX_HOME: codex };
  fs.mkdirSync(codex);
  fs.writeFileSync(config, 'model = "test-a"\n');
  scriptCodex([turn('approve', [])]);
  const start = twice(['start', '--kind', 'file', '--subject', 'a.js'], '', env);
  assert.equal(start.code, 0, start.err);
  const sid = sessionId(start.out);
  fs.writeFileSync(config, 'model = "test-b"\n');
  const status = twice(['status', '--session', sid], '', env);
  assert.equal(status.code, 0, status.err);
  assert.match(status.out, /Model: test-a \(config\)/);
  const engine = await boot(compiled, { cwd: repo, options: { language: 'en' }, env: { HOME: os.homedir(), ...env } });
  assert.equal(engine.atoms.get('difftwice:view').id, sid);
  assert.match(lines(await openDetails(engine)).join('\n'), /Model: test-a \(from config\)/);
});

await test('rename: the pane reads the same folder as the runner and never creates another', async () => {
  const xdg = path.join(tmp, 'mod-roots');
  const at = async (env) => (await boot(compiled, { env: { HOME: os.homedir(), ...env }, cwd: repo })).atoms.get('difftwice:diag').root;
  for (const name of ['codex-duet', 'agent-duet', 'difftwice']) {
    fs.mkdirSync(path.join(xdg, name), { recursive: true });
    const before = fs.readdirSync(xdg);
    assert.equal(await at({ XDG_STATE_HOME: xdg }), path.join(xdg, name), 'the newest folder that exists');
    assert.deepEqual(fs.readdirSync(xdg), before);
  }
  // 0.13.0 to 0.24.1 moved codex-duet and left a link behind.
  const moved = path.join(tmp, 'mod-moved');
  fs.mkdirSync(path.join(moved, 'agent-duet'), { recursive: true });
  fs.symlinkSync(path.join(moved, 'agent-duet'), path.join(moved, 'codex-duet'));
  assert.equal(await at({ XDG_STATE_HOME: moved }), path.join(moved, 'agent-duet'));
  const [first, second, third] = ['difftwice', 'agent-duet', 'codex-duet'].map((name) => path.join(xdg, name));
  assert.equal(await at({ CODEX_DUET_HOME: third }), third);
  assert.equal(await at({ CODEX_DUET_HOME: third, AGENT_DUET_HOME: second }), second);
  assert.equal(await at({ CODEX_DUET_HOME: third, AGENT_DUET_HOME: second, DIFFTWICE_HOME: first }), first);
});

await test('a command name that is already taken leaves the rest of the pane working', async () => {
  const env = { HOME: os.homedir(), DIFFTWICE_HOME: path.join(tmp, 'taken-command') };
  for (const [taken, registered] of [[[], ['difftwice']], [['difftwice'], ['difftwice-pane']], [['difftwice', 'difftwice-pane'], []]]) {
    const m = await boot(compiled, { env, cwd: repo, options: { language: 'en' }, taken });
    assert.deepEqual(m.commands, registered);
    assert.equal(m.atoms.get('difftwice:diag').root, env.DIFFTWICE_HOME, 'the pane goes on reading sessions');
    // Whoever holds /difftwice keeps it, and every hint names the command that works here.
    for (const name of taken) assert.equal((await m.command(name, 'help')).text, `another /${name} ran: help`);
    for (const name of registered) {
      const help = (await m.command(name, 'help')).text;
      for (const what of ['verify', 'close', 'demo', 'doctor']) assert.ok(help.includes(`/${name} ${what}`), help);
      assert.equal(help.includes('/difftwice '), name === 'difftwice', help);
      assert.ok(help.includes('/difftwice:run code'));
      assert.ok((await m.command(name, 'code')).text.endsWith(` /${name} alone opens the pane.`));
      assert.ok((await m.command(name, 'code -- why does /difftwice print twice')).text.includes('-- why does /difftwice print twice.'));
    }
    const works = registered[0] ?? 'difftwice'; // with both names taken the hints at least agree
    const pane = lines(await m.render('Pane')).join('\n');
    for (const what of ['demo', 'doctor']) assert.ok(pane.includes(`/${works} ${what}`), pane);
  }
});

await test('asking the pane command for a review names the command that starts one', async () => {
  const env = { HOME: os.homedir(), DIFFTWICE_HOME: path.join(tmp, 'start-hint') };
  for (const language of ['en', 'ru', 'zh']) {
    const m = await boot(compiled, { env, cwd: repo, options: { language } });
    for (const args of ['code', 'code --base main -- fix issue #12, then the docs', 'plan', 'file docs/a.md', 'build', 'audit', 'status']) {
      const { text } = await m.command('difftwice', args);
      assert.ok(text.includes(`/difftwice:run ${args}`), text);
    }
    assert.doesNotMatch((await m.command('difftwice', 'code   # a comment pasted from the docs')).text, /pasted/);
    assert.ok((await m.command('difftwice', 'help')).text.startsWith('/difftwice:run code — '), 'help starts with the review');
    assert.deepEqual(m.submitted, [], 'nothing reaches the model');
  }
});

await test('rename: live atom preferences and choices carry over once, with new settings taking precedence', async () => {
  const prefs = { band: false, sound: false, toasts: true, score: false };
  const choices = { 'session:C1': 'claude' };
  const initialState = new Map([
    ['agent-duet:prefs', prefs], ['agent-duet:focus', 'session'],
    ['agent-duet:choices', choices], ['agent-duet:expanded', { settings: true }],
  ]);
  const env = { HOME: os.homedir(), DIFFTWICE_HOME: path.join(tmp, 'prefs-root'), CLAUDE_CODE_PLUGIN_CACHE_DIR: path.join(tmp, 'empty-cache') };
  const first = await boot(compiled, { env, cwd: repo, initialState });
  assert.deepEqual(first.atoms.get('difftwice:prefs'), prefs);
  assert.deepEqual(first.stored.get('prefs'), prefs, 'the imported prefs survive the next session');
  assert.deepEqual(first.atoms.get('difftwice:choices'), choices);
  assert.equal(first.atoms.get('difftwice:focus'), 'session');
  assert.deepEqual(first.atoms.get('difftwice:expanded'), { settings: true });
  await first.command('difftwice', 'sound on');
  const second = await boot(compiled, { env, cwd: repo, initialState, store: first.stored });
  assert.equal(second.atoms.get('difftwice:prefs').sound, true, 'a reload must not import old prefs again');
  const newPrefs = { band: true, sound: true, toasts: false, score: true };
  const explicit = await boot(compiled, { env, cwd: repo, initialState, store: new Map([['prefs', newPrefs]]) });
  assert.deepEqual(explicit.atoms.get('difftwice:prefs'), newPrefs);
});

await test('rename: persisted legacy preferences also carry over in a new Claude session', async () => {
  const cache = path.join(tmp, 'legacy-store-cache');
  fs.mkdirSync(path.join(cache, 'store'), { recursive: true });
  const prefs = { band: false, sound: false, score: false, toasts: false };
  const oldest = path.join(cache, 'store', 'codex-duet_skills-dir-012345abcdef.json');
  fs.writeFileSync(oldest, JSON.stringify({ prefs: { ...prefs, band: true } }));
  fs.utimesSync(oldest, 1, 1);
  const oldStore = path.join(cache, 'store', 'agent-duet_skills-dir-012345abcdef.json');
  fs.writeFileSync(oldStore, JSON.stringify({ prefs }));
  const env = { HOME: os.homedir(), DIFFTWICE_HOME: path.join(tmp, 'persisted-root'), CLAUDE_CODE_PLUGIN_CACHE_DIR: cache };
  const first = await boot(compiled, { env, cwd: repo });
  assert.deepEqual(first.atoms.get('difftwice:prefs'), prefs);
  assert.deepEqual(first.stored.get('prefs'), prefs);
  const second = await boot(compiled, { env, cwd: repo, store: first.stored });
  assert.deepEqual(second.atoms.get('difftwice:prefs'), prefs);
  assert.deepEqual(JSON.parse(fs.readFileSync(oldStore, 'utf8')), { prefs }, 'legacy storage is read-only');
});

await test('no session: nothing above the prompt or in the footer, the pane says where it looks', async () => {
  assert.equal(await E.render('AbovePrompt'), BELOW);
  assert.equal(await E.render('SessionMode'), BELOW);
  const tree = await E.render('Pane');
  await E.press(tree, 'settings');
  const pane = lines(await E.render('Pane'));
  assert.ok(pane.includes('Сессий DiffTwice не найдено.'), pane.join('\n'));
  assert.equal(byKey(await E.render('Pane'), 'pref-sound').props.label, 'Выкл');
  assert.ok(pane.includes('[▶ Прослушать]'));
  await E.press(await E.render('Pane'), 'settings');
});

await test("round 1 ends: toast and suggestion, no sound; band and footer show Claude's turn over other mods' rows", async () => {
  scriptCodex([
    turn('revise', [issue('C1', 'open', 'high', { choice: 'Guard the call' }), issue('C2', 'open', 'medium')]),
    turn('revise', [issue('C1', 'open', 'high', { reply: 'Still reachable', choice: 'Guard the call' }), issue('C2', 'resolved', 'medium')]),
    turn('approve', [issue('C1', 'open', 'high', { reply: 'I still disagree' })]),
  ]);
  fs.writeFileSync(path.join(repo, 'a.js'), 'export const a = 2;\n');
  const r = twice(['start', '--kind', 'code']);
  assert.equal(r.code, 0, r.err);
  id = sessionId(r.out);
  await E.tick();
  assert.deepEqual(E.sounds, []);
  assert.ok(E.toasts.some((t) => /раунд 1: открыто 2, из них critical\/high: 1/.test(t)), E.toasts.join('\n'));
  assert.deepEqual(E.suggested, ['продолжай DiffTwice']);
  const band = await E.render('AbovePrompt');
  assert.match(lines(band)[0], /ход Claude: 2 замечания/);
  assert.equal(band.children.at(-1), BELOW);
  assert.deepEqual(await footer(E), ['[DiffTwice r1 ✍️]']);
  assert.deepEqual(await footer(E, { surface: 'terminal' }), ['DiffTwice r1 ✍️'], 'no clicks outside fullscreen: plain text');
  assert.equal((await E.render('SessionMode')).children.at(-1), BELOW);
});

await test('the Pane button, the footer button and /difftwice show a pane the engine already holds open', async () => {
  const calls = () => E.paneCalls.splice(0);
  E.dropPane('difftwice'); // the person closed it by hand
  calls();
  await E.press(await E.render('AbovePrompt'), 'open-pane');
  assert.deepEqual(calls(), ['open'], 'a closed pane is simply opened');
  // Held open but out of sight: another open would only retitle it, so it is closed and opened anew.
  await E.press(await E.render('AbovePrompt'), 'open-pane');
  assert.deepEqual(calls(), ['close', 'open']);
  await E.press(await E.render('SessionMode'), 'difftwice-footer');
  assert.deepEqual(calls(), ['close', 'open']);
  assert.equal((await E.command('difftwice')).text, 'Панель DiffTwice открыта.');
  assert.deepEqual(calls(), ['close', 'open']);
  assert.ok(E.closed.length && E.closed.every((id) => id === 'difftwice'));
  // A pane that waits undrawn says why: a toast after a press, the reply of the command.
  const toasts = E.toasts.length;
  E.setOpenResult({ isPlaced: false, reason: 'needs 144 columns, has 100' });
  await E.press(await E.render('AbovePrompt'), 'open-pane');
  assert.equal(E.toasts.length, toasts + 1);
  assert.equal(E.toasts.at(-1), 'Панель DiffTwice открыта, но не показана: needs 144 columns, has 100');
  assert.equal((await E.command('difftwice')).text, 'Панель DiffTwice открыта, но не показана: needs 144 columns, has 100');
  assert.equal(E.toasts.length, toasts + 1, 'the command answers in its reply, without a toast');
  assert.ok(E.openArgs.every(args => !Object.hasOwn(args, 'focus')));
  E.setOpenResult({ isPlaced: true });

  // An engine without $.ui.panes() keeps the plain open.
  const old = await boot(compiled, {
    options: { language: 'ru' }, env: { HOME: os.homedir(), DIFFTWICE_HOME: home, CODEX_HOME: baseEnv.CODEX_HOME }, cwd: repo, root: installed, hasPanes: false,
  });
  old.paneCalls.splice(0);
  await old.press(await old.render('AbovePrompt'), 'open-pane');
  await old.press(await old.render('AbovePrompt'), 'open-pane');
  assert.deepEqual(old.paneCalls, ['open', 'retitle']);
  assert.deepEqual(old.closed, []);
});

await test('commit guard: no commit, push or stash in the reviewed repository; everything else passes', async () => {
  assert.match((await E.bash('git commit -m x')).deny ?? '', /идёт ревью/);
  assert.match((await E.bash('cd sub && git push')).deny ?? '', /идёт ревью/);
  assert.equal((await E.bash('git status')).result, 'core reached');
  assert.equal((await E.bash(`git -C ${elsewhere} commit -m x`)).result, 'core reached');
});

await test('commit guard ignores Git in a quoted runner answer but blocks a chained commit', async () => {
  const command = (suffix = '') => [
    `"${installed}/scripts/difftwice.mjs" reply --session ${id} --responses - <<'TWICE_REPLY'${suffix}`,
    'changes: Documented git commit, git push and git stash.',
    '## C1',
    'action: fixed',
    'note: `git commit`, `git push`, `git stash`',
    '  $(git commit) $(git push) $(git stash)',
    'TWICE_REPLY',
  ].join('\n');
  assert.equal((await E.bash(command())).result, 'core reached');
  const blocked = await E.bash(command(' && git commit'));
  assert.ok(blocked.deny?.includes(id));
  assert.equal(blocked.result, undefined);
});

// Every row goes through tool.call, without ever executing the supplied command on the host.
const writeActions = ['commit -m x', 'push', 'stash'];
const writeForms = [
  (action) => `git ${action}`,
  (action) => `git -C "${insideSpace}" ${action}`,
  (action) => `git -C '${repo}' ${action}`,
  (action) => `git -C sub -C .. ${action}`,
  (action) => `git -c user.name=x ${action}`,
  (action) => `git --no-pager -C ${repo} ${action}`,
  (action) => `git --work-tree="${insideSpace}" ${action}`,
  (action) => `GIT_DIR=${repo}/.git git ${action}`,
  (action) => `cd "${insideSpace}" && git ${action}`,
  (action) => `cd sub && git ${action}`,
  (action) => `ls; git ${action}`,
  (action) => `false || git ${action}`,
  (action) => `ls\ngit ${action}`,
  (action) => `(git ${action})`,
  (action) => `{ git ${action}; }`,
  (action) => `if git ${action}; then :; fi`,
  (action) => `out="$(git ${action})"`,
  (action) => `echo \`git ${action}\``,
  (action) => `bash -lc 'git ${action}'`,
  (action) => `eval 'git ${action}'`,
  (action) => `bash <<'EOF'\ngit ${action}\nEOF`,
  (action) => `FOO=1 git ${action}`,
  (action) => `env FOO=1 git ${action}`,
  (action) => `sudo -u bob git ${action}`,
  (action) => `nohup git ${action} &`,
  (action) => `command git ${action}`,
  (action) => `timeout 60 git ${action}`,
  (action) => `\\git ${action}`,
  (action) => `/usr/bin/git ${action}`,
  (action) => `git -C "$REPO" ${action}`,
  (action) => `cd "$(mktemp -d)" && git ${action}`,
];
for (const action of writeActions) {
  for (const form of writeForms) {
    const command = form(action);
    await test(`commit guard denies: ${JSON.stringify(command)}`, async () => {
      const result = await E.bash(command);
      assert.match(result.deny ?? '', /идёт ревью|открыто ревью/, command);
      assert.ok(result.deny.includes(id), 'the denial names the guarded session');
      assert.equal(result.result, undefined, 'a denied call never reaches the core');
    });
  }
}

const allowedCommands = [
  "rg 'git commit' docs", 'grep -rn "git push" .', 'echo git commit', 'echo "it\'s git stash"',
  "FOO='git commit' ls", 'ls # git commit', '# git push\nls',
  "cat <<'EOF' > notes.md\ngit commit -m x\nEOF",
  'git status', 'git log --grep commit', 'git diff -- commit.txt', 'git show HEAD:push.md',
  'git stash list', 'git stash show', 'git config alias.ci commit',
  ...writeActions.flatMap((action) => [
    `git -C "${outsideSpace}" ${action}`,
    `git -C ${elsewhere} ${action}`,
    `cd "${outsideSpace}" && git ${action}`,
    `(cd ${elsewhere} && git ${action})`,
  ]),
];
for (const command of allowedCommands) {
  await test(`commit guard allows: ${JSON.stringify(command)}`, async () => {
    assert.equal((await E.bash(command)).result, 'core reached', command);
  });
}
for (const action of ['stash push -m wip', 'stash pop']) {
  await test(`commit guard denies: git ${action}`, async () => {
    assert.match((await E.bash(`git ${action}`)).deny ?? '', /идёт ревью/);
  });
}

for (const [name, prefix] of [
  ['assignments', '; x=1'.repeat(12_000)],
  ['newlines', '\n'.repeat(60_000)],
  ['arguments', '-a '.repeat(20_000)],
]) {
  await test(`commit guard: 60 KB of ${name} is decided in under a second`, async () => {
    assert.equal(prefix.length, 60_000, 'the performance input is a full 60 KB');
    for (const [command, denied] of [[prefix, false], [`${prefix}; git push`, true]]) {
      const start = performance.now();
      const result = await E.bash(command);
      const elapsed = performance.now() - start;
      assert.ok(elapsed < 1000, `${name}: ${elapsed.toFixed(1)} ms`);
      assert.equal(Boolean(result.deny), denied);
      console.log(`  ${name}${denied ? ' with write' : ''}: ${elapsed.toFixed(1)} ms`);
    }
  });
}

const deepForms = [
  ['substitutions', (program) => '$('.repeat(20_000) + program + ')'.repeat(20_000)],
  ['subshells', (program) => '('.repeat(50_000) + program + ')'.repeat(50_000)],
];
for (const [name, form] of deepForms) {
  await test(`commit guard: deeply nested ${name} with git are denied without throwing`, async () => {
    const result = await E.bash(form('git commit'));
    assert.match(result.deny ?? '', /явным путём/);
    assert.ok(result.deny.includes(id), 'the fallback names the first guarded session');
    assert.equal(result.result, undefined);
  });
  await test(`commit guard: deeply nested ${name} without the word git reach core`, async () => {
    for (const program of ['pwd', 'echo legitimate']) {
      assert.equal((await E.bash(form(program))).result, 'core reached');
    }
  });
}

await test('commit guard: every write passes when no session is guarded', async () => {
  const emptyHome = path.join(tmp, 'unguarded');
  fs.mkdirSync(emptyHome);
  const unguarded = await boot(compiled, {
    cwd: repo, env: { HOME: os.homedir(), DIFFTWICE_HOME: emptyHome },
  });
  await unguarded.tick();
  for (const action of writeActions) {
    for (const form of writeForms) {
      assert.equal((await unguarded.bash(form(action))).result, 'core reached', form(action));
    }
  }
  for (const [, form] of deepForms) {
    for (const program of ['git commit', 'pwd', 'echo legitimate']) {
      assert.equal((await unguarded.bash(form(program))).result, 'core reached');
    }
  }
});

const parserDir = path.join(tmp, 'shell-unit');
fs.mkdirSync(parserDir);
const { gitWrites } = await import(pathToFileURL(compile(path.join(HERE, '..', 'hooks', 'shell.ts'), parserDir)).href);
const parserCases = [
  ['git -C a -C "../b c" push', [['push', '/review/b c']]],
  ['git -C ~/project commit', [['commit', '/home/me/project']]],
  ["git -C '~/project' push", [['push', '/review/~/project']]],
  ['git -C \\~/project push', [['push', '/review/~/project']]],
  ['git -C ~"/project" push', [['push', '/review/~/project']]],
  ['git --work-tree=~/project push', [['push', '/review/~/project']]],
  ['git -C ~/"a b" push', [['push', '/home/me/a b']]],
  ["GIT_WORK_TREE='~/project' git push", [['push', '/review/~/project']]],
  ['GIT_WORK_TREE=~/project git push', [['push', '/home/me/project']]],
  ['git -C ~someone/project push', [['push', null]]],
  ['git -C ../review-other push', [['push', '/review-other']]],
  ['git --git-dir=/review/.git push', [['push', '/review']]],
  ['git --git-dir /review/admin push', [['push', '/review/admin']]],
  ['git -C sub --git-dir ../.git push', [['push', '/review']]],
  ['git --work-tree "a b" --git-dir /other/.git commit', [['commit', '/review/a b']]],
  ['git --work-tree sub -C /elsewhere push', [['push', '/elsewhere/sub']]],
  ['GIT_WORK_TREE="a b" GIT_DIR=/other/.git git push', [['push', '/review/a b']]],
  ['GIT_DIR=/other/.git git --work-tree . push', [['push', '/review']]],
  ['GIT_WORK_TREE=/elsewhere git --work-tree /review push', [['push', '/review']]],
  ['git --namespace ns --exec-path=/tools -P --bare --no-replace-objects --literal-pathspecs push', [['push', '/review']]],
  ['git --namespace=ns --exec-path --paginate -p --no-optional-locks -c x=y push', [['push', '/review']]],
  ['git -c alias.x=commit x', []],
  ['cd "a b"; git commit; cd ../sub && git push', [['commit', '/review/a b'], ['push', '/review/sub']]],
  ['pushd sub; git push; popd; git commit', [['push', '/review/sub'], ['commit', '/review']]],
  ['pushd /elsewhere; pushd; git push', [['push', '/review']]],
  ['pushd -n /elsewhere; git push; popd; git commit', [['push', '/review'], ['commit', '/elsewhere']]],
  ['(cd /elsewhere && git push); git commit', [['push', '/elsewhere'], ['commit', '/review']]],
  ['{ cd sub; }; git push', [['push', '/review/sub']]],
  ['out="$(cd /elsewhere && git push)"; git commit', [['push', '/elsewhere'], ['commit', '/review']]],
  ['bash -c "cd /elsewhere; git push"; git commit', [['push', '/elsewhere'], ['commit', '/review']]],
  ['eval \'cd sub\'; git push', [['push', '/review/sub']]],
  ['GIT_WORK_TREE=/elsewhere eval "git push"', [['push', '/elsewhere']]],
  ['GIT_WORK_TREE=/elsewhere eval "git push"; git commit', [['push', '/elsewhere'], ['commit', '/review']]],
  ['cd /elsewhere || git push', [['push', '/review']]],
  ['cd /elsewhere || :; git push', [['push', null]]],
  ['cd /review || :; git push', [['push', '/review']]],
  ['eval "GIT_WORK_TREE=/elsewhere"; git push', [['push', '/elsewhere']]],
  ['cd "$DIR"; git commit; git -C /known push', [['commit', null], ['push', '/known']]],
  ['git -C "a*" push; git --work-tree "$DIR" commit; GIT_DIR="`pwd`" git stash', [['push', null], ['commit', null], ['stash', null]]],
  ['echo git#commit; echo "$(git push)"; echo \'$(git commit)\'', [['push', '/review']]],
  ['echo { git push }', []],
  ["'FOO=1' git push; F'OO'=1 git commit", []],
  ["FOO='git push' git commit", [['commit', '/review']]],
  ["env 'GIT_WORK_TREE=/elsewhere' git push", [['push', '/elsewhere']]],
  ['command FOO=1 git push', []],
  ['FOO=1 command git push; time FOO=1 git commit', [['push', '/review'], ['commit', '/review']]],
  ['echo } git push', []],
  ['echo ${x:-\'$(git push)\'}', []],
  ['echo "${x:-"a; git push "}"', []],
  ['echo "${x:-\'$(git push)\'}"', [['push', '/review']]],
  ['echo "\\$(git push)"', []],
  ['echo \'git push\'; echo $\'git commit\\\' mention\'; git status', []],
  ['echo $\'a\\\'b\'; git push', [['push', '/review']]],
  ['git push 2>/tmp/output; >out git commit', [['push', '/review'], ['commit', '/review']]],
  ['echo x >"$(git push)"', [['push', '/review']]],
  ['cat <<EOF && git push\ngit commit\nEOF', [['push', '/review']]],
  ['cat <<EOF\n$(git push)\nEOF', [['push', '/review']]],
  ["cat <<'EOF'\n$(git push)\nEOF", []],
  ['bash <<EOF\ncd /elsewhere\n$(git push)\nEOF', [['push', '/review']]],
  ['bash <<EOF\ncd /elsewhere\n\\$(git push)\nEOF', [['push', '/elsewhere']]],
  ['cat <<-EOF\n\tgit push\n\tEOF\ngit commit', [['commit', '/review']]],
  ['bash <<-"EOF"\n\tcd sub; git push\n\tEOF', [['push', '/review/sub']]],
  ['cat <<FIRST; bash <<SECOND\ngit commit\nFIRST\ngit push\nSECOND', [['push', '/review']]],
  ['bash <<EOF | cat\ngit push\nEOF', [['push', '/review']]],
  ["cat <<'EOF' | bash\ngit push\nEOF", [['push', '/review']]],
  ["(bash) <<'EOF'\ngit push\nEOF", [['push', '/review']]],
  ["cat <<'EOF' | cat | (sh)\ngit push\nEOF", [['push', '/review']]],
  ["cat <<'EOF' >/tmp/notes | bash\ngit push\nEOF", []],
  ["cat file.txt <<'EOF' | bash\ngit push\nEOF", []],
  ["out=\"$(cat <<'EOF'\ngit commit\nEOF\n)\"", []],
  ['eval \'bash -c "git push"\'', [['push', '/review']]],
  ['bash -lc \'eval "git push"\'', [['push', '/review']]],
  ['echo "$(echo $(git push))"', [['push', '/review']]],
  ['echo "`git push`"', [['push', '/review']]],
  ['echo `echo \\`git push\\``', [['push', '/review']]],
  ['if :; then git push; elif git commit; then :; else git stash; fi', [['push', '/review'], ['commit', '/review'], ['stash', '/review']]],
  ['while git push; do :; done; until git stash; do :; done; ! git commit', [['push', '/review'], ['stash', '/review'], ['commit', '/review']]],
  ['cd /elsewhere | cat; git push', [['push', '/review']]],
  ['echo x | cd /elsewhere; git push', [['push', '/review']]],
  ['cd /elsewhere |\ncat; git push', [['push', '/review']]],
  ['cd /elsewhere && git push & git commit', [['push', '/elsewhere'], ['commit', '/review']]],
  ['cd /elsewhere &&\ngit push & git commit', [['push', '/elsewhere'], ['commit', '/review']]],
  ['GIT_DIR=/elsewhere/.git; env --unset=GIT_DIR git push', [['push', '/review']]],
  ['env --ignore-environment -u GIT_DIR -C /review/sub git push', [['push', '/review/sub']]],
  ['env -C /elsewhere bash -c "git push"', [['push', '/elsewhere']]],
  ['sudo --user bob --group staff -- git push', [['push', '/review']]],
  ['sudo -nu bob git push', [['push', '/review']]],
  ['GIT_DIR=/elsewhere/.git; env -uGIT_DIR git push', [['push', '/review']]],
  ['env -iC/elsewhere git push', [['push', '/elsewhere']]],
  ['xargs -tI {} git push', [['push', '/review']]],
  ['command -pv git commit; command -pV git push', []],
  ['sudo -D /elsewhere -u bob git push', [['push', '/elsewhere']]],
  ['time -o /tmp/timing git push', [['push', '/review']]],
  ['nice -n 10 timeout --signal TERM --kill-after=2 60 xargs -n 1 -I {} git push', [['push', '/review']]],
  ['command -v git commit; command -V git push', []],
  ['builtin git push; exec -a git-process git commit; time -p git stash', [['push', '/review'], ['commit', '/review'], ['stash', '/review']]],
  ["bash -s -- arg <<'EOF'\ngit push\nEOF", [['push', '/review']]],
  ["bash 3<<'EOF'\ngit push\nEOF", []],
  ["bash <<'EOF' </dev/null\ngit push\nEOF", []],
  ["bash release.sh <<'EOF'\ngit push\nEOF", []],
  ["bash <<'EOF'\n(cd /elsewhere; git push)\ngit commit\nEOF", [['push', '/elsewhere'], ['commit', '/review']]],
  ['git --work-tree', []], ['xargs -n', []], ['sudo -u', []],
  ['echo {git,stash}; echo git\\ push; echo "git; push"', []],
];
for (const [command, expected] of parserCases) {
  await test(`shell parser: ${JSON.stringify(command)}`, () => {
    assert.deepEqual(gitWrites(command, '/review', '/home/me').map((write) => [write.action, write.cwd]), expected);
  });
}

const extraHookCases = [
  [`test -n "$x" || cd "${elsewhere}" && git push`, true],
  [`test -n "$x" && cd "${elsewhere}"; git push`, true],
  [`test -n "$x" && cd "${elsewhere}" && test -e x || git push`, true],
  [`if test -e a; then cd "${elsewhere}"; elif test -e b; then :; else git push; fi`, true],
  [`if cd "${elsewhere}"; then git push; else :; fi`, false],
  [`if cd "${elsewhere}"; then :; else git push; fi`, true],
  [`cd "${elsewhere}"; if test -e a; then cd "${repo}"; else git push; fi`, false],
  [`if ! { cd "${elsewhere}"; test -e x; }; then git push; fi`, false],
  [`cd "${elsewhere}"; if ! { cd "${repo}"; test -e x; }; then git push; fi`, true],
  [`! if cd "${elsewhere}"; then :; else git push; fi`, true],
  [`cd "${elsewhere}"; eval 'cd "${repo}"; false' || git push`, true],
  [`case "$x" in a|b) cd "${elsewhere}" ;; c) git push ;; esac`, true],
  [`cd "${elsewhere}"; case "$x" in a) cd "${repo}" ;; b) git push ;; esac`, false],
  [`case "$x" in a) cd "${elsewhere}" ;; esac; git push`, true],
  [`(case "$x" in (a) cd "${elsewhere}" ;; (b) git push ;; esac)`, true],
  ["case x in git|commit) echo 'git commit' ;; esac", false],
  [`cd "${elsewhere}"; case "$x" in a) cd "${repo}" ;& b) git push ;; esac`, true],
  [`cd "${elsewhere}"; case "$x" in a) cd "${repo}" ;;& b) git push ;; esac`, true],
  ["case x in a) echo 'git push' ;& b) cat <<'EOF'\ngit commit\nEOF\n;; esac", false],
  ["if cat <<'EOF'; then\ngit push\nEOF\n:; fi", false],
  ["case x in a) cat <<'EOF' ;;\ngit push\nEOF\nesac", false],
  ["sh -c -- 'git push'", true], ["bash +e -lc -- 'git stash'", true],
  ["zsh +o nomatch -c 'git push'", true], ["set +o noglob; git push", true],
  ['git --attr-source HEAD commit', true], ['git --attr-source=HEAD commit', true],
  [`cd "${elsewhere}"; export GIT_DIR="${repo}/.git"; git push`, true],
  [`export GIT_WORK_TREE="${elsewhere}"; git push`, true],
  ["env -S 'git push'", true], ["env --split-string='git' push", true],
  [`env -S 'git -C "${outsideSpace}"' push`, false], ["env -S 'echo git push'", false],
  ["env -S 'sh -c \"git push\"'", true],
  ["bash <<< 'git push'", true], ["cat <<< 'git push' | sh", true],
  ["cat <<< 'git push'", false], ["sh 3<<< 'git push'", false],
  ["sh <<< 'git push' </dev/null", false], ["cat <<< \"$(git push)\"", true],
  [`pushd "${elsewhere}"; pushd +1; git push`, true],
  [`pushd "${elsewhere}"; pushd +0; git push`, false],
  [`pushd "${elsewhere}"; pushd "${outsideSpace}"; pushd -0; git push`, true],
  [`pushd "${elsewhere}"; pushd +1; popd; git push`, false],
  ...writeActions.flatMap((action) => [
    [`git --git-dir="${repo}/.git" --work-tree="${outsideSpace}" ${action}`, true],
    [`git --work-tree="${outsideSpace}" --git-dir="${repo}/.git" ${action}`, true],
  ]),
  [`GIT_DIR="${repo}/.git" GIT_WORK_TREE="${outsideSpace}" git push`, true],
  [`GIT_WORK_TREE="${outsideSpace}" GIT_DIR="${repo}/.git" git push`, true],
  [`git -C sub --git-dir=../.git --work-tree="${outsideSpace}" commit -m x`, true],
  [`git --git-dir="$REPO/.git" --work-tree="${outsideSpace}" push`, true],
  [`git --git-dir="${elsewhere}/.git" --work-tree="${outsideSpace}" push`, false],
  [`git --git-dir="${repo}/.git" --work-tree="${outsideSpace}" stash list`, false],
  [`git --git-dir="${repo}/.git" --work-tree="${outsideSpace}" stash show`, false],
  ['git --git-dir .git push', true],
  [`GIT_WORK_TREE="${insideSpace}" git commit`, true],
  [`git --git-dir="${elsewhere}/.git" --work-tree "${insideSpace}" push`, true],
  [`git -C "${outsideSpace}" --work-tree "${insideSpace}" push`, true],
  ['builtin git commit', true], ['exec git push', true], ['nice -n 10 git push', true],
  ['xargs -n 1 git push', true], ['time -p git commit', true], ['ls | git push', true],
  ['while git push; do :; done', true], ['until git stash; do :; done', true], ['! git commit', true],
  // A loop body may run zero times: its cd must not move a later write out of the guarded tree.
  [`while false; do cd "${outsideSpace}"; done; git commit -m x`, true],
  [`until true; do cd "${outsideSpace}"; done; git commit -m x`, true],
  [`for d in; do cd "${outsideSpace}"; done; git commit -m x`, true],
  [`for d in a b\ndo\n  cd "${outsideSpace}"\ndone\ngit push`, true],
  ['for d in a $(git push); do :; done', true], ['for d in a b; do git commit -m "$d"; done', true],
  [`for d in a b; do echo "$d"; done; cd "${outsideSpace}" && git push`, false],
  [`while read -r f; do echo "$f"; done < list; cd "${outsideSpace}" && git push`, false],
  // Each ! inverts again: ! ! cd x || git commit runs the commit only when cd failed.
  [`! ! cd "${outsideSpace}" || git commit -m x`, true],
  [`! cd "${outsideSpace}" || git push`, false],
  ['git -C a* push', true], ['git -C `pwd` push', true],
  [`(cd "${outsideSpace}" && git status); git push`, true],
  [`out="$(cd "${outsideSpace}" && git status)"; git push`, true],
  [`cd "${outsideSpace}" && git status & git push`, true],
  ['bash -ic \'eval "git push"\'', true],
  ['cat <<EOF\n$(git push)\nEOF', true],
  ['bash <<-"EOF"\n\tgit push\n\tEOF', true],
  ['cat <<EOF\ngit push\nEOF', false], ['cat <<"EOF"\ngit push\nEOF', false],
  ["echo $'git commit\\\' is a mention'", false],
  ['echo "\\$(git push)"', false], ['echo git#push', false],
  [`GIT_WORK_TREE="${outsideSpace}" git push`, true],
  [`git --git-dir="${elsewhere}/.git" push`, false],
  [`git --work-tree="${outsideSpace}" push`, true],
  [`cd "${outsideSpace}" && git status; git push`, false],
  [`git -C "${insideSpace}/../../elsewhere" push`, false],
  [`git -C "${repo}-other" push`, false],
  ["git -C '~/project' push", true], ['git -C \\~/project push', true],
  ['echo { git push }', false], ['echo } git push', false],
  ['echo ${x:-\'$(git push)\'}', false], ['echo "${x:-"a; git push "}"', false],
  ["cat <<'EOF' | bash\ngit push\nEOF", true],
  ["(bash) <<'EOF'\ngit push\nEOF", true],
  [`cd "${outsideSpace}" || git push`, true],
  [`cd "${outsideSpace}" && GIT_WORK_TREE="${insideSpace}" eval 'git push'`, true],
  [`GIT_WORK_TREE="${outsideSpace}" eval 'git push'`, true],
  ['sudo -nu bob git push', true], ['xargs -tI {} git push', true],
  [`pushd "${outsideSpace}"; pushd; git push`, true],
  ["'FOO=1' git push", false], ['command FOO=1 git push', false],
  ...['bash', 'sh', 'zsh', 'dash', 'ksh'].flatMap((shell) => ['-c', '-lc', '-ic'].map((option) => [
    `${shell} ${option} 'git push'`, true,
  ])),
];
for (const [command, denied] of extraHookCases) {
  await test(`commit guard ${denied ? 'denies' : 'allows'}: ${JSON.stringify(command)}`, async () => {
    const result = await E.bash(command);
    assert.equal(Boolean(result.deny), denied, command);
    assert.equal(result.result, denied ? undefined : 'core reached');
  });
}

for (const [command, dirs] of [
  ['git -C sub --work-tree=/elsewhere commit', ['/elsewhere', '/review/sub']],
  ['GIT_WORK_TREE=/elsewhere git push', ['/elsewhere', '/review']],
  ['git --git-dir=/review/.git --work-tree=/elsewhere commit', ['/elsewhere', '/review/.git']],
  ['git --work-tree=/elsewhere --git-dir=/review/.git commit', ['/elsewhere', '/review/.git']],
  ['GIT_DIR=/review/.git GIT_WORK_TREE=/elsewhere git push', ['/elsewhere', '/review/.git']],
  ['git -C sub --git-dir=../.git --work-tree=../../elsewhere push', ['/review/sub/../../elsewhere', '/review/sub/../.git']],
  ['git --git-dir=$REPO/.git --work-tree=/elsewhere push', ['/elsewhere', null]],
  ['git --git-dir=/review/.git push', ['/review/.git']],
  ['GIT_DIR=/repo/.git/worktrees/x git -C sub stash', ['/repo/.git/worktrees/x', '/review/sub']],
  ['git --git-dir=/repo/.git/worktrees/x stash', ['/repo/.git/worktrees/x', '/review']],
  ['GIT_DIR=/repo/.git/worktrees/x GIT_WORK_TREE=/work git stash', ['/work', '/repo/.git/worktrees/x']],
]) {
  await test(`shell parser reports every affected directory: ${JSON.stringify(command)}`, () => {
    assert.deepEqual(gitWrites(command, '/review', '/home/me').map((write) => write.dirs), [dirs]);
  });
}

await test("context note: on the person's own messages in the Claude session that drives the review", async () => {
  const typed = await E.prompt('как дела?');
  assert.match(typed.context.join('\n'), new RegExp(`^\\[difftwice\\] Активная сессия ревью ${id}`));
  assert.ok(typed.context.join('\n').includes(`: "${installed}/scripts/difftwice.mjs" status --session ${id}`), 'the runner where the plugin is installed');
  assert.ok((await E.prompt('с телефона', 'bridge')).context, 'Remote Control is the person too');
  assert.equal((await E.prompt('<task-notification>', 'task-notification')).context, undefined);
  E.setCwd(elsewhere);
  assert.ok((await E.prompt('из другой папки')).context, 'ownership, not the folder, decides; other sessions are tested below');
  E.setCwd(repo);
});

await test('Stop hold: Claude ran the runner and stopped while the loop waits on it: sent back once', async () => {
  await E.bash(`${RUNNER} status --session ${id}`);
  const r = await E.stop();
  assert.match(r.block ?? '', new RegExp(`^difftwice ${id}: раунд 1/10 закончен, открыто 2: .*reply`));
  assert.equal((await E.stop({ stop_hook_active: true })).block, undefined);
});

await test('Stop hold: quiet for a question, background work, a scheduled wake-up', async () => {
  assert.equal((await E.stop({ last_assistant_message: 'Исправить C1 так?' })).block, undefined);
  const task = { id: 'b1', type: 'shell', status: 'running', description: 'round 2' };
  assert.equal((await E.stop({ background_tasks: [task] })).block, undefined);
  assert.equal((await E.stop({ session_crons: [{ id: 'c1' }] })).block, undefined);
});

await test("Stop hold: the person's message the loop did not answer lets Claude stop; a notification's turn does not", async () => {
  await E.prompt('а что такое C2?');
  assert.equal((await E.stop()).block, undefined);
  await E.bash(`${RUNNER} status --session ${id}`, { agentId: 'sub-1' });
  assert.equal((await E.stop()).block, undefined, "a subagent's run is not Claude answering");
  await E.bash(`${RUNNER} status --session ${id}`);
  assert.ok((await E.stop()).block);
  await E.prompt('<task-notification>', 'task-notification');
  assert.ok((await E.stop()).block);
});

await test('escalation: decision cue and toast, footer asks for you, the pane sends the chosen side to Claude', async () => {
  await E.command('difftwice', 'sound on');
  const r = twice(['reply', '--session', id, '--responses', '-'], responses([
    { id: 'C1', action: 'disputed', note: 'not reachable', choice: 'Keep caller checks', plain: 'The caller already checks each entry.' },
    { id: 'C2', action: 'fixed', note: 'done' },
  ]));
  assert.equal(r.code, 0, r.err);
  await E.tick();
  assert.deepEqual(E.sounds, ['tool_approval_needed.mp3']);
  assert.ok(E.toasts.some((t) => /нужно твоё решение — C1/.test(t)));
  assert.match(lines(await E.render('AbovePrompt'))[0], /ждёт твоего решения: C1/);
  assert.deepEqual(await footer(E), ['[DiffTwice 🙋 нужен ты]']);
  assert.equal((await E.stop()).block, undefined, 'escalated: the owner moves next');
  const pane = await E.render('Pane');
  assert.match(lines(byKey(pane, 'pick-codex-C1'))[0], /Guard the call/);
  assert.match(lines(byKey(pane, 'pick-claude-C1'))[0], /Keep caller checks/);
  await E.press(pane, 'pick-codex-C1');
  assert.match(E.submitted.at(-1), new RegExp(`^difftwice ${id}: мои решения[\\s\\S]*C1: прав Codex`));
  assert.match(E.submitted.at(-1), /«Guard the call»/);
});

await test('the board: a long title wraps whole beside its badge, an issue unfolds to both sides, closed issues fold away', async () => {
  const long = 'Строка с теми же полями в другом порядке проходит проверку, хотя схема требует порядок колонок'.repeat(3);
  rewrite(id, (st) => ({ issues: { ...st.issues, C1: { ...st.issues.C1, title: long } } }));
  await E.tick();
  let tree = await E.render('Pane');
  let rows = lines(tree);
  const title = nodes(byKey(tree, 'issue-C1')).find((n) => n.type === 'Text' && n.children.join('').includes(long));
  assert.equal(title?.props.wrap, 'wrap', rows.join('\n'));
  assert.ok(!rows.some((l) => l.endsWith('…')), `the mod cuts no text but the task list's labels:\n${rows.join('\n')}`);
  assert.ok(rows.includes('[▸ закрытые · 1]') && !rows.includes('Issue C2'), `C2 is closed and folds while C1 is open:\n${rows.join('\n')}`);
  await E.press(tree, `fold-${id}:C1`);
  const unfolded = lines(byKey(await E.render('Pane'), 'issue-C1'));
  assert.deepEqual(unfolded.slice(-3), ['Codex: Still reachable', 'Claude (возразил): not reachable', 'споров: 1'], unfolded.join('\n'));
  await E.press(await E.render('Pane'), 'fold-closed');
  assert.ok(lines(await E.render('Pane')).includes('Issue C2'));
});

await test('the sound toggle: off silences the cues, toasts stay; the setting is saved', async () => {
  let pane = await E.render('Pane');
  assert.ok(lines(pane).includes('[▸ Настройки]'), 'the switches fold away under one line');
  await E.press(pane, 'settings');
  pane = await E.render('Pane');
  await E.press(pane, 'pref-sound');
  assert.equal(E.stored.get('prefs').sound, false);
  const r = twice(['reply', '--session', id, '--responses', '-'], responses([{ id: 'C1', action: 'fixed', note: 'owner: guard the call' }]));
  assert.equal(r.code, 0, r.err);
  await E.tick();
  assert.deepEqual(E.sounds, ['tool_approval_needed.mp3'], 'no done cue while muted');
  assert.ok(E.toasts.some((t) => /ревью завершено за 3/.test(t)));
  assert.match(lines(await E.render('AbovePrompt'))[0], /✅ Codex одобрил · 1 замечание закрыто · открыто 1/, 'a recently finished review shows its result');
  assert.equal(await E.render('SessionMode'), BELOW);
  assert.match((await E.command('difftwice', 'sound on')).text, /Звук.*вкл/i);
});

await test("/difftwice sound test: the Claude app's sounds in turn; without the app or a working afplay, the plugin's own", async () => {
  const hear = async () => {
    const before = E.sounds.length;
    assert.match((await E.command('difftwice', 'sound test')).text, /эскалация → конец ревью → сбой/);
    await waitFor(() => E.sounds.length >= before + 3);
    return E.sounds.slice(before);
  };
  assert.deepEqual(await hear(), APP_SOUNDS);
  setAppSounds(false);
  assert.deepEqual(await hear(), SYNTH_SOUNDS, 'no app: the synthesized cues');
  setAppSounds(true);
  E.setAfplayExit(1);
  assert.deepEqual(await hear(), SYNTH_SOUNDS, 'afplay failed: the engine plays the synthesized cues');
  E.setAfplayExit(0);
});

let failed;
await test('a failed round sounds the error cue', async () => {
  scriptCodex([{ fail: 'simulated network error' }]);
  fs.writeFileSync(path.join(repo, 'a.js'), 'export const a = 3;\n');
  const r = twice(['start', '--kind', 'code']);
  assert.equal(r.code, 1);
  failed = sessionId(r.out + r.err) ?? fs.readdirSync(home).filter((n) => n !== id && fs.existsSync(stateFile(n))).at(-1);
  await E.tick();
  assert.equal(E.sounds.at(-1), 'disconnected.mp3');
  assert.deepEqual(await footer(E), ['[DiffTwice ⚠️ сбой]']);
});

await test('a running turn: the band names its model, the pane shows it and wraps what Codex says', async () => {
  const long = `I will ${'carefully check one more thing, '.repeat(12)}then report.`;
  const said = { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: long } };
  fs.writeFileSync(path.join(home, failed, 'round-1.events.jsonl'), `${JSON.stringify(said)}\n`);
  const codexModel = { model: 'gpt-6.1-sol', effort: 'max', fromConfig: ['model', 'effort'] };
  rewrite(failed, () => ({ phase: 'awaiting-codex', pending: { round: 1, startedAt: new Date().toISOString(), codexModel } }));
  fs.writeFileSync(path.join(home, failed, 'lock'), '42424242'); // a runner that lives
  await E.tick();
  assert.match(lines(await E.render('AbovePrompt'))[0], /^⏳ Codex gpt-6\.1-sol\/max · r1\/10 · /);
  const pane = await openDetails(E);
  assert.ok(lines(pane).includes('Модель: gpt-6.1-sol (из конфига) · max (из конфига)'), lines(pane).join('\n'));
  // markdown, which every surface wraps as it wraps a reply
  const words = nodes(pane).find((n) => n.type === 'Markdown' && n.props.text.startsWith('Codex: I will'));
  assert.equal(words?.props.text, `Codex: ${long}`, 'whole, not cut to one line');
});

await test('Fast: ⚡ on the band and in the pane while a turn runs in Fast; "(из конфига)" until Codex logs it', async () => {
  const runAs = async (tier, fromConfig) => {
    rewrite(failed, (st) => ({ pending: { ...st.pending, codexModel: { model: 'gpt-6.1-sol', effort: 'max', fromConfig, tier } } }));
    await E.tick();
    return { band: lines(await E.render('AbovePrompt'))[0], pane: lines(await E.render('Pane')) };
  };
  const asked = await runAs('priority', ['model', 'effort', 'tier']);
  assert.match(asked.band, /^⏳ Codex gpt-6\.1-sol\/max ⚡ · r1\/10 · /);
  assert.ok(asked.pane.includes('Модель: gpt-6.1-sol (из конфига) · max (из конфига) · ⚡ Fast (из конфига)'), asked.pane.join('\n'));
  const logged = await runAs('priority', ['model', 'effort']);
  assert.ok(logged.pane.includes('Модель: gpt-6.1-sol (из конфига) · max (из конфига) · ⚡ Fast'), logged.pane.join('\n'));
  const standard = await runAs('default', ['model', 'effort']);
  assert.match(standard.band, /^⏳ Codex gpt-6\.1-sol\/max · r1\/10 · /);
  assert.ok(!standard.pane.some((l) => l.includes('⚡')), standard.pane.join('\n'));
});

// ---- a quiet stream: how old Codex's words are, how long it has thought, whether its own log still grows
const MIN = 60_000;
const past = (ms) => new Date(Date.now() - ms);
// the running round's event stream as the runner writes it, last grown `quietMs` ago
const stream = (sid, events, quietMs) => {
  const file = path.join(home, sid, 'round-1.events.jsonl');
  fs.writeFileSync(file, `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  fs.utimesSync(file, past(quietMs), past(quietMs));
  return file;
};
const ran = (id, command, at) => [
  { type: 'item.started', item: { id, type: 'command_execution', command }, _at: at },
  { type: 'item.completed', item: { id, type: 'command_execution', command, exit_code: 0 }, _at: at },
];

await test('a quiet stream: the words show their age, the pane says how long Codex thinks and how fresh its own log is', async () => {
  const thread = '01a1-quiet-thread';
  const log = path.join(tmp, 'no-codex-home', 'sessions', '2026', '10', '04', `rollout-2026-10-04T00-32-25-${thread}.jsonl`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, '{}\n');
  const touchLog = () => fs.utimesSync(log, past(20_000), past(20_000));
  const started = { type: 'thread.started', thread_id: thread, _at: past(60 * MIN).toISOString() };
  const said = { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Closing the bypass now.' }, _at: past(30 * MIN).toISOString() };
  stream(failed, [started, said, ...ran('c1', "/bin/zsh -lc 'git status'", past(15 * MIN).toISOString())], 15 * MIN);
  touchLog();
  await E.tick();
  assert.match(lines(await E.render('AbovePrompt'))[0], /· думает 15 мин(?: ·|$)/, 'the band does not pass old words for news');
  let pane = lines(await E.render('Pane'));
  assert.ok(pane.includes('Сейчас: думает 15 мин'), pane.join('\n'));
  assert.ok(pane.some((l) => /^журнал Codex обновлён 2\d с назад$/.test(l)), pane.join('\n'));
  assert.ok(pane.includes('Codex, 30 мин назад: Closing the bypass now.'), pane.join('\n'));
  // a runner from before 0.7.2 stamps nothing: the words are at least as old as the silence after them
  const bare = (e) => ({ ...e, _at: undefined });
  stream(failed, [started, said, ...ran('c1', "/bin/zsh -lc 'git status'")].map(bare), 15 * MIN);
  await E.tick();
  pane = lines(await E.render('Pane'));
  assert.ok(pane.includes('Codex, больше 15 мин назад: Closing the bypass now.'), pane.join('\n'));
  // a long command: what it runs and for how long; a stream that just grew needs no age at all
  stream(failed, [started, { type: 'item.started', item: { id: 'c2', type: 'command_execution',
    command: "/bin/zsh -lc '/bin/bash scripts/test_import.sh > log 2>&1; tail -2 log'" } }].map(bare), 6 * MIN);
  touchLog();
  await E.tick();
  pane = lines(await E.render('Pane'));
  assert.ok(pane.includes('Сейчас: запускает scripts/test_import.sh · 6 мин'), pane.join('\n'));
  assert.ok(pane.some((l) => /^журнал Codex обновлён 2\d с назад$/.test(l)), pane.join('\n'));
  stream(failed, [started, said].map(bare), 0);
  await E.tick();
  pane = lines(await E.render('Pane'));
  assert.ok(pane.includes('Codex: Closing the bypass now.'), pane.join('\n'));
  // markdown keeps its paragraphs and list in the pane; the band takes it as one line
  const listed = { type: 'item.completed', item: { id: 'm2', type: 'agent_message', text: 'Checked `parser`.  \n\n\n- one\n- two' } };
  stream(failed, [started, listed].map(bare), 0);
  await E.tick();
  pane = lines(await E.render('Pane'));
  assert.ok(pane.includes('Codex: Checked `parser`.\n\n- one\n- two'), pane.join('\n'));
  assert.match(lines(await E.render('AbovePrompt'))[0], /· Checked `parser`\. - one - two/);
});

await test('commands read as what they do: the script it runs, the file after the options, no bare flags or long paths', async () => {
  const commands = [
    "/bin/zsh -lc 'IMPORT_TEST_REPORT=\"$PWD/r.tsv\" /bin/bash scripts/test_import.sh > .import-new.log 2>&1; result=$?; tail -2 .import-new.log'",
    "/bin/zsh -lc 'git diff --stat | tail -2'",
    "/bin/zsh -lc 'tail -n 20 build.log'",
    "/bin/zsh -lc 'tail -2 .import-old.log'",
    "/bin/zsh -lc 'PYTHONDONTWRITEBYTECODE=1 /Users/x/.codex/venvs/common/bin/python /Users/x/.codex/skills/.system/skill-creator/scripts/quick_validate.py skills/my-skill'",
    "/bin/zsh -lc 'LANG=C /opt/homebrew/bin/jq -r .version /Users/x/proj/package.json'",
  ];
  stream(failed, commands.flatMap((command, n) => ran(`k${n}`, command)), 0);
  await E.tick();
  const shown = lines(await E.render('Pane')).filter((l) => l.startsWith('  · ')).map((l) => l.slice(4));
  assert.deepEqual(shown, [
    'запускает scripts/test_import.sh',
    'git diff',
    'читает build.log',
    'читает .import-old.log',
    'запускает scripts/quick_validate.py',
    '…/jq -r .version …/package.json',
  ]);
  // code fed on stdin says nothing in its first line; a test run names its suite, never a redirection
  const more = [
    "/bin/zsh -lc \"python3 - <<'PY'\nimport json,sys\nsys.path.insert(0, '.')\nPY\"",
    "/bin/zsh -lc 'python3 -m unittest tests.test_importer_parse_rows'",
    "/bin/zsh -lc 'npm test 2>&1 | tail -5'",
    "/bin/zsh -lc 'node -e \"console.log(1)\"'",
    "node --no-warnings -e 'console.log(2)'",
    "python3 -B -S -c 'example = \"run python other.py\"\nprint(example)'",
  ];
  stream(failed, more.flatMap((command, n) => ran(`m${n}`, command)), 0);
  await E.tick();
  assert.deepEqual(lines(await E.render('Pane')).filter((l) => l.startsWith('  · ')).map((l) => l.slice(4)), [
    'запускает скрипт Python',
    'запускает тесты tests.test_importer_parse_rows',
    'запускает тесты',
    'запускает скрипт Node',
    'запускает скрипт Node',
    'запускает скрипт Python',
  ]);
});

await test('a stream past 4 MiB is read from its end: the latest words and the count of every command', async () => {
  const pad = 'x'.repeat(100_000);
  const big = [{ type: 'thread.started', thread_id: 'big-thread' }];
  for (let n = 0; n < 45; n += 1) {
    big.push({ type: 'item.started', item: { id: `b${n}`, type: 'command_execution', command: "/bin/zsh -lc 'git log'" } });
    big.push({ type: 'item.completed', item: { id: `b${n}`, type: 'command_execution', command: "/bin/zsh -lc 'git log'", aggregated_output: pad } });
  }
  big.push({ type: 'item.started', item: { id: 'pending', type: 'command_execution', command: 'still-running' } });
  big.push({ type: 'item.completed', item: { id: 'm9', type: 'agent_message', text: 'The latest words.' } });
  const file = stream(failed, big, 0);
  assert.ok(fs.statSync(file).size > 4_194_304, 'past what $.fs.read takes');
  await E.tick();
  const pane = lines(await E.render('Pane'));
  assert.ok(pane.includes('Codex: The latest words.'), pane.join('\n'));
  assert.ok(pane.includes('команд выполнено: 45'), pane.join('\n'));
});

await test('a runner gone mid-round: error cue and toast once, footer asks for retry', async () => {
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  rewrite(failed, () => ({ phase: 'awaiting-codex', pending: { round: 1, startedAt: new Date().toISOString() } }));
  fs.writeFileSync(path.join(home, failed, 'lock'), String(dead));
  const before = E.sounds.length;
  await E.tick();
  assert.deepEqual(E.sounds.slice(before), ['disconnected.mp3']);
  assert.ok(E.toasts.some((t) => /процесс раунда 1 пропал/.test(t)));
  await E.tick();
  assert.equal(E.sounds.length, before + 1, 'once per round');
  assert.deepEqual(await footer(E), ['[DiffTwice ⚠️ retry]']);
  const pane = await openDetails(E);
  assert.ok(byKey(pane, 'failure'));
  assert.equal(byKey(pane, 'now'), undefined, 'a dead runner has no live indicator');
  assert.ok(lines(pane).includes('Codex: The latest words.'), 'last recorded activity remains in Details');
});

await test("build: Codex works in a worktree outside the project, yet the hold and the note follow the project", async () => {
  // as initBuildSubject leaves it: the session's cwd is its worktree, under the session's own folder
  const worktree = path.join(home, failed, 'worktree');
  rewrite(failed, () => ({
    kind: 'build', cwd: worktree, subject: { repo, worktree, branch: 'difftwice/x' }, phase: 'awaiting-review', round: 1, pending: null,
  }));
  await E.tick();
  await E.bash(`${RUNNER} status --session ${failed}`);
  assert.match((await E.stop()).block ?? '', /Codex закончил раунд 1\/10 и ждёт ревью: .*review/);
  assert.ok((await E.prompt('как там build?')).context, "the note reaches the owner's messages in the project");
  assert.match((await E.bash(`git -C ${worktree} commit -m x`)).deny ?? '', /сборки.*finish/, 'no commits in the worktree: finish makes them');
  assert.equal((await E.bash('git commit -m x')).result, 'core reached', "the project's own checkout stays the owner's");
  assert.deepEqual(await footer(E), ['[DiffTwice r1 🔍]']);
});

let foreign;
await test("another Claude session's review: no band, footer, toasts, sounds or hold here; the pane names it; the guard holds", async () => {
  rewrite(failed, () => ({ phase: 'finished' }));
  await E.tick();
  scriptCodex([
    turn('revise', [issue('C1', 'open')]),
    turn('revise', [issue('C1', 'open', 'high', { reply: 'Still reachable' })]),
    turn('approve', [issue('C1', 'resolved')]),
  ]);
  fs.writeFileSync(path.join(repo, 'a.js'), 'export const a = 5;\n');
  const before = [E.toasts.length, E.sounds.length, E.opened.length];
  const r = twice(['start', '--kind', 'code'], '', { CLAUDE_CODE_SESSION_ID: 'claude-other' });
  assert.equal(r.code, 0, r.err);
  foreign = sessionId(r.out);
  await E.tick();
  assert.equal(await E.render('AbovePrompt'), BELOW);
  assert.equal(await E.render('SessionMode'), BELOW);
  assert.deepEqual([E.toasts.length, E.sounds.length, E.opened.length], before, 'nothing announced here');
  const pane = lines(await openDetails(E));
  assert.ok(pane.some((l) => l.includes('ведёт другая сессия Claude')) && pane.some((l) => l.includes(foreign)), pane.join('\n'));
  await E.bash(`${RUNNER} status --session ${foreign}`);
  assert.equal((await E.stop()).block, undefined, 'not this session to keep going');
  assert.equal((await E.prompt('что там у Codex?')).context, undefined);
  assert.match((await E.bash('git commit -m x')).deny ?? '', /идёт ревью/, 'the repository is guarded from every session');
});

await test('a reply from this session takes the review over: band, footer and cues come here', async () => {
  const r = twice(['reply', '--session', foreign, '--responses', '-'], responses([{ id: 'C1', action: 'disputed', note: 'not reachable', choice: 'Keep checks', plain: 'The caller already checks each entry.' }]));
  assert.equal(r.code, 0, r.err);
  const before = E.sounds.length;
  await E.tick();
  assert.deepEqual(E.sounds.slice(before), ['tool_approval_needed.mp3'], 'round 2 escalates, and the cue sounds here now');
  assert.match(lines(await E.render('AbovePrompt'))[0], /ждёт твоего решения: C1/);
  assert.deepEqual(await footer(E), ['[DiffTwice 🙋 нужен ты]']);
  assert.ok(!lines(await E.render('Pane')).some((l) => l.includes('другая сессия')));
});

await test('a review from before owners shows in other windows of its project, but an old change is not news', async () => {
  const other = await boot(compiled, { options: { language: 'ru' }, env: { HOME: os.homedir(), DIFFTWICE_HOME: home, CODEX_HOME: baseEnv.CODEX_HOME }, cwd: repo, sessionId: 'claude-third' });
  await other.tick();
  assert.equal(await other.render('AbovePrompt'), BELOW);
  // no owner, last written an hour ago: a review from before 0.6.0 that a fresh session meets for the first time
  const st = JSON.parse(fs.readFileSync(stateFile(foreign), 'utf8'));
  delete st.owner;
  st.updatedAt = new Date(Date.now() - 3_600_000).toISOString();
  writeLedger(stateFile(foreign), JSON.stringify(st));
  const late = await boot(compiled, { options: { language: 'ru' }, env: { HOME: os.homedir(), DIFFTWICE_HOME: home, CODEX_HOME: baseEnv.CODEX_HOME }, cwd: repo, sessionId: 'claude-fourth' });
  await late.tick();
  assert.match(lines(await late.render('AbovePrompt'))[0], /ждёт твоего решения: C1/, 'shown here, as before owners');
  assert.deepEqual([late.sounds.length, late.toasts.length], [0, 0], 'an hour-old state is history, not a cue');
  // without an owner the hold keeps its old test: this session ran the runner, and sits in the project
  const waiting = JSON.parse(fs.readFileSync(stateFile(foreign), 'utf8'));
  waiting.phase = 'awaiting-author';
  writeLedger(stateFile(foreign), JSON.stringify(waiting));
  assert.equal((await late.stop()).block, undefined, 'a session that never ran the runner is left alone');
  await late.bash(`${RUNNER} status --session ${foreign}`);
  assert.match((await late.stop()).block ?? '', new RegExp(`^difftwice ${foreign}:`));
});

await test('the commit guard covers every running review, not only the one this session shows', async () => {
  // the build from before runs again, now driven by another Claude session; this one shows its own review
  rewrite(failed, () => ({ phase: 'awaiting-review', owner: 'claude-other' }));
  await E.tick();
  assert.ok(lines(await openDetails(E)).some((line) => line.includes(foreign)), 'the other owner’s build is not on screen');
  const worktree = path.join(home, failed, 'worktree');
  assert.match((await E.bash(`git -C ${worktree} commit -m x`)).deny ?? '', /сборки.*finish/);
});

// ---- several tasks of one Claude session: the list, the queue, cues per task
// Sessions written by hand, as the runner would leave them; ids from the future sort as the newest.
const craft = (sid, fields) => {
  const base = JSON.parse(fs.readFileSync(stateFile(id), 'utf8'));
  fs.mkdirSync(path.join(home, sid), { recursive: true });
  writeLedger(stateFile(sid), JSON.stringify({
    ...base, id: sid, owner: 'claude-me', issues: {}, rounds: [], decision: null, updatedAt: new Date().toISOString(), ...fields,
  }));
};
const buildOf = (branch, prefix = 'difftwice') => ({
  kind: 'build', cwd: path.join(home, `wt-${branch}`),
  subject: { repo, worktree: path.join(home, `wt-${branch}`), branch: `${prefix}/${branch}` },
});
const T = { one: '20991231-000001-aaaa', two: '20991231-000002-bbbb', three: '20991231-000003-cccc' };
const ago = (ms) => new Date(Date.now() - ms).toISOString();

await test('several tasks: the pane lists them, a row opens its details, footer and status line sum them up', async () => {
  const codexModel = { model: 'gpt-6.1-sol', effort: 'max', fromConfig: ['model', 'effort'] };
  craft(T.one, { ...buildOf('task-one'), phase: 'awaiting-codex', round: 0, pending: { round: 1, startedAt: ago(65_000), codexModel } });
  craft(T.two, { ...buildOf('task-two', 'codex-duet'), phase: 'queued', round: 0, pending: { round: 1, queuedAt: ago(30_000) } });
  craft(T.three, { ...buildOf('task-three', 'agent-duet'), phase: 'escalated', round: 2, decision: { action: 'escalate', reason: 'r', issues: ['C1'] } });
  for (const sid of [T.one, T.two]) fs.writeFileSync(path.join(home, sid, 'lock'), '42424242');
  await E.tick();
  const rows = lines(await E.render('Pane'));
  assert.ok(rows.some((l) => /^Задачи · идут 1 · в очереди 1 · всего \d+$/.test(l)), rows.join('\n'));
  assert.ok(rows.some((l) => /⏳ task-one · раунд 1\/10 · 1:0\d · gpt-6\.1-sol\/max\]$/.test(l)), rows.join('\n'));
  assert.ok(rows.some((l) => l.includes('⏸ task-two · в очереди: 1-я')));
  assert.ok(rows.some((l) => l.includes('🙋 task-three · нужно твоё решение: C1')));
  assert.ok(E.toasts.some((t) => t === 'task-two: раунд 1 ждёт в очереди к Codex'), E.toasts.slice(-5).join('\n'));
  await E.press(await E.render('Pane'), `task-${T.two}`);
  const detail = await openDetails(E);
  assert.ok(lines(detail).some((l) => l.includes(T.two)), lines(detail).join('\n'));
  assert.match(lines(byKey(detail, 'status')).join(''), /[Оо]череди.*1/);
  const selected = byKey(detail, `task-${T.two}`);
  assert.ok(selected.props.label.startsWith('▸'));
  assert.ok(nodes(selected).some((n) => n.type === 'Text' && n.props.weight === 'semibold'));
  assert.match((await footer(E))[0], /^\[DiffTwice ×\d+ ⏳1 ⏸1 🙋\]$/);
  // The footer label is the one compact indicator; the host status (prefixed with the plugin's name) only gets cleared.
  assert.ok(E.statuses.every((s) => s === undefined), E.statuses.join('\n'));
  assert.match(lines(await E.render('AbovePrompt'))[0], / · ещё задач: \d+$/);
});

await test('cues per task: each toast names its task, and one read sounds once, the decision first', async () => {
  const before = { sounds: E.sounds.length, toasts: E.toasts.length };
  craft(T.one, { ...buildOf('task-one'), phase: 'escalated', round: 1, decision: { action: 'escalate', reason: 'r', issues: ['C2'] } });
  craft(T.three, { ...buildOf('task-three'), phase: 'done', round: 3 });
  await E.tick();
  const toasts = E.toasts.slice(before.toasts);
  assert.ok(toasts.includes('task-one: difftwice: нужно твоё решение — C2. Панель: /difftwice'), toasts.join('\n'));
  assert.ok(toasts.includes('task-three: difftwice: ревью завершено за 3 раунда ✓'), toasts.join('\n'));
  assert.deepEqual(E.sounds.slice(before.sounds), ['tool_approval_needed.mp3'], 'two cues raised, one played: the decision');
});

await test('the Stop hold names every task that waits on Claude', async () => {
  craft(T.one, { ...buildOf('task-one'), phase: 'awaiting-review', round: 1 });
  craft(T.two, { ...buildOf('task-two'), phase: 'awaiting-review', round: 1 });
  await E.tick();
  await E.bash(`${RUNNER} status --session ${T.one}`);
  const block = (await E.stop()).block ?? '';
  assert.match(block, /^difftwice: твоего хода ждут \d+ сессии — /);
  assert.match(block, /task-one: ревью раунда 1\/10/);
  assert.match(block, /task-two: ревью раунда 1\/10/);
});

await test('an audit: the list names it by its task; done, the pane shows its result and findings and no score', async () => {
  const sid = '20991231-000004-dddd';
  const auditOf = { kind: 'audit', cwd: repo, maxRounds: 1, subject: { task: path.join(home, sid, 'task.md'), title: 'Audit the ledger rechecks' } };
  craft(sid, { ...auditOf, phase: 'awaiting-codex', round: 0, pending: { round: 1, startedAt: ago(20_000) } });
  fs.writeFileSync(path.join(home, sid, 'lock'), '42424242');
  await E.tick();
  assert.ok(lines(await E.render('Pane')).some((l) => l.includes('⏳ Audit the ledger rechecks · раунд 1/1 · 0:2')));
  await E.press(await E.render('Pane'), `task-${sid}`);
  let pane = lines(await E.render('Pane'));
  assert.ok(pane.some((l) => /0:2\d/.test(l)) && pane.some((l) => l.includes('Codex')), pane.join('\n'));
  const before = E.toasts.length;
  craft(sid, {
    ...auditOf, phase: 'done', round: 1,
    findings: [
      { id: 'A1', severity: 'high', title: 'Stale outcome survives a recheck', location: 'ledger.py:38-44' },
      { id: 'A2', severity: 'low', title: 'Errored tickets vanish', location: '' },
    ],
    audit: { summary: 'Two stale outcomes.', coverage: 'Read ledger.py.', notes: '' },
    rounds: [{ n: 1, verdict: null, startedAt: ago(20_000), finishedAt: ago(0), open: 2, parked: 0 }],
    decision: { action: 'done', reason: 'audit finished, findings: 2', issues: [] },
  });
  await E.tick();
  const tree = await E.render('Pane');
  pane = lines(tree);
  assert.ok(pane.some((l) => l.includes('✅ аудит · Audit the ledger rechecks · находок 2')), pane.join('\n'));
  assert.ok(pane.includes('Итог: Two stale outcomes.') && pane.includes('Находки · 2'), pane.join('\n'));
  const finding = lines(byKey(tree, 'finding-A1')).join(' ');
  assert.match(finding, /A1/);
  assert.match(finding, /Stale outcome survives a recheck/);
  assert.match(finding, /ledger.py:38-44/);
  assert.ok(!pane.includes('Счёт по замечаниям') && !pane.some((l) => l.startsWith('Замечания')), 'nothing to negotiate or score');
  assert.ok(E.toasts.slice(before).some((t) => t.endsWith('difftwice: аудит готов, находок 2 ✓')), E.toasts.slice(before).join('\n'));
});

// Language choices use their own session folders so the owner's shell locale and the preceding reviews
// cannot decide what these engines display. The text written by Codex and the policy remains untouched.
const LANGUAGE_TEXT = {
  en: {
    empty: /No DiffTwice sessions found\./,
    pane: /Issues/,
    band: /Claude’s turn: 2 issues/,
    toast: /round 1/,
    footer: /DiffTwice 🙋 your decision/,
    sent: 'Sent to Claude',
    context: /Active review session/,
    hold: /round 1\/10 is complete, 2 open/,
    deny: /a review is in progress/,
    decisions: /my decisions/,
    codex: /Codex is right/,
    ownerMarker: /Owner decision: fix/,
  },
  ru: {
    empty: /Сессий DiffTwice не найдено\./,
    pane: /Замечания/,
    band: /ход Claude/,
    toast: /раунд 1/,
    footer: /нужен ты/,
    sent: 'Отправлено Claude',
    context: /Активная сессия ревью/,
    hold: /раунд 1\/10 закончен/,
    deny: /идёт ревью/,
    decisions: /мои решения/,
    codex: /прав Codex/,
    ownerMarker: /Решение владельца: исправить/,
  },
  zh: {
    empty: /未找到 DiffTwice 会话。/,
    pane: /问题[\s\S]*已关闭[\s\S]*0 \/ 2/,
    band: /轮到 Claude：2 个问题/,
    toast: /第 1 轮/,
    footer: /DiffTwice 🙋 等你决定/,
    sent: '已发送给 Claude',
    context: /活跃审查会话/,
    hold: /第 1\/10 轮已完成，还有 2 个未解决问题/,
    deny: /正在进行审查/,
    decisions: /我对争议问题的决定/,
    codex: /Codex 是对的/,
    ownerMarker: /所有者决定：修复/,
  },
};
let languageFixture = 0;
async function languageEngine(options, localeEnv = {}, defaultsResult, bootOptions = {}) {
  const stateHome = path.join(tmp, `language-${++languageFixture}`);
  fs.mkdirSync(stateHome);
  const engine = await boot(compiled, {
    options, defaultsResult, cwd: repo, ...bootOptions,
    env: { HOME: os.homedir(), DIFFTWICE_HOME: stateHome, CODEX_HOME: baseEnv.CODEX_HOME, ...localeEnv },
  });
  const sid = '20991231-123456-abcd';
  const write = (fields = {}, sessionId = sid) => {
    fs.mkdirSync(path.join(stateHome, sessionId), { recursive: true });
    writeLedger(path.join(stateHome, sessionId, 'state.json'), JSON.stringify({
      id: sessionId, kind: 'code', cwd: repo, owner: 'claude-me', subject: { mode: 'diff' },
      round: 1, maxRounds: 10, phase: 'awaiting-author', updatedAt: new Date().toISOString(),
      rounds: [{ n: 1, verdict: 'revise', startedAt: ago(10_000), finishedAt: ago(0), open: 2, parked: 0 }],
      codex: { model: null, effort: null },
      issues: fields.phase === 'escalated' ? { C1: disputedIssue('C1'), C2: disputedIssue('C2', { severity: 'medium' }) }
        : { C1: { ...issue('C1', 'open'), disputes: 1 }, C2: { ...issue('C2', 'open', 'medium'), disputes: 0 } },
      decision: { action: 'continue', reason: 'Open issues remain', issues: [] },
      ...fields,
    }));
  };
  return { engine, sid, write, stateHome };
}

const failedDone = {
  en: { code: 'Review complete · 1 check failed', build: 'Build complete · 1 check failed' },
  ru: { code: 'Ревью окончено · упала 1 проверка', build: 'Сборка окончена · упала 1 проверка' },
  zh: { code: '审查完成 · 1 项检查失败', build: '开发完成 · 1 项检查失败' },
};
const paneText = (tree) => lines(tree).join('\n');

const outcomes = {
  en: {
    counts: '3 issues resolved · 1 withdrawn · 1 left open · 2 fixes sent back',
    checks: '3 checks passed, including npm test', reviewer: 'agy approved', owner: 'Settled by your decisions',
    build: 'Claude approved', ended: 'Ended by your decision', unrechecked: '1 fix not rechecked (C2)',
    missing: 'agy did not report: npm test (exit 1)', called: 'agy marked as skipped: npm test (exit 1) — no time',
    unreviewed: 'Finished without an approval', open: '1 left open', none: 'no issues found',
    noChecks: 'no checks reported in the last round', skipped: 'skipped', pass: 'npm test passed',
    unconfirmed: { 1: '1 check not confirmed', 2: '2 checks not confirmed', 5: '5 checks not confirmed' },
  },
  ru: {
    counts: '3 замечания закрыты · 1 снято · открыто 1 · 2 правки возвращены',
    checks: 'прошли 3 проверки, в том числе npm test', reviewer: 'agy одобрил', owner: 'Закрыто твоими решениями',
    build: 'Claude одобрил', ended: 'Закончено по твоему решению', unrechecked: 'исправлений без проверки: 1 (C2)',
    missing: 'agy не сообщил: npm test (exit 1)', called: 'agy отметил как пропущенную: npm test (exit 1) — no time',
    unreviewed: 'Закончено без одобрения', open: 'открыто 1', none: 'замечаний нет',
    noChecks: 'в последнем раунде проверки не указаны', skipped: 'пропущено', pass: 'npm test прошёл',
    unconfirmed: { 1: 'не подтверждена 1 проверка', 2: 'не подтверждены 2 проверки', 5: 'не подтверждено 5 проверок' },
  },
  zh: {
    counts: '已解决 3 个问题 · 已撤回 1 个 · 1 个未解决 · 退回 2 次修复',
    checks: '3 项检查通过，包括 npm test', reviewer: 'agy 已批准', owner: '已按你的决定处理',
    build: 'Claude 已批准', ended: '已按你的决定结束', unrechecked: '1 项修复尚未复查 (C2)',
    missing: 'agy 未报告：npm test（exit 1）', called: 'agy 标记为已跳过：npm test（exit 1） — no time',
    unreviewed: '未经批准即完成', open: '1 个未解决', none: '没有发现问题',
    noChecks: '最后一轮未报告检查', skipped: '已跳过', pass: 'npm test 已通过',
    unconfirmed: { 1: '1 项检查未确认', 2: '2 项检查未确认', 5: '5 项检查未确认' },
  },
};

for (const [language, words] of Object.entries(outcomes)) {
  for (const rejectRich of [false, 'validation']) {
    await test(`${language}: the pane words the runner's facts at both widths (plain: ${!!rejectRich})`, async () => {
      const { engine, write } = await languageEngine({ language }, {}, undefined, { rejectRich });
      const checks = ['make lint', 'npm test', 'make build', 'npm test'].map(command =>
        ({ command, outcome: 'passed', confirmation: 'confirmed', note: '' }));
      const receipt = { label: 'partial', checks, gaps: ['Browser'] };
      for (const [kind, phase, by] of [['plan', 'done', 'reviewer'], ['file', 'done', 'owner'], ['code', 'done', 'as-is'],
        ['build', 'done', 'reviewer'], ['build', 'finished', 'reviewer'], ['build', 'finished', 'as-is']]) {
        const build = kind === 'build', author = build ? 'codex' : 'claude', reviewer = build ? 'claude' : 'codex';
        const history = [{ by: author, action: 'fixed' }, { by: reviewer, status: 'open' }];
        const issues = Object.fromEntries(['resolved', 'withdrawn', 'open', 'resolved', 'resolved'].map((status, i) =>
          ['C' + i, issue('C' + i, status, 'low', { history: i < 2 ? [...history, { by: reviewer, status }] : [] })]));
        const st = { ...(build ? buildOf('receipt') : { kind }), engine: 'agy', phase, issues, round: 2,
          decision: { action: 'done', issues: ['C2'], reason: 'Done', ...(by === 'as-is' ? { cause: by, unrechecked: ['C2'] } : {}) },
          rounds: [{ n: 1, verification: receipt }, { n: 2, ...(build ? { kind: 'post-approval' } : { verification: receipt }),
            verdict: by === 'reviewer' ? 'approve' : 'revise' }] };
        const result = resultFacts(st, receipt);
        assert.deepEqual(result, { by, resolved: 3, withdrawn: 1, open: 1, sentBack: 2, ran: 4, passed: 3, unconfirmed: 0, test: 'npm test' });
        write({ ...st, result });
        await engine.tick();
        const first = by === 'as-is' ? words.ended : build ? words.build : words[by];
        const prefix = build ? (language === 'zh' ? 'agy：' : 'agy: ') : '';
        const rest = words.counts + ' · ' + prefix + words.checks;
        const whole = first + ' · ' + rest;
        const ending = words.ended + ' · ' + words.unrechecked;
        if (language === 'en' && by === 'reviewer') assert.equal(whole, resultText(result, 'agy', build, receipt));
        for (const bodyColumns of [44, 80]) {
          const pane = await engine.render('Pane', { bodyColumns });
          const line = byKey(pane, 'result');
          assert.equal(paneText(line), by === 'as-is' ? rest : whole);
          assert.equal(line.props.wrap, 'wrap');
          assert.ok(!line.props.dimColor && !line.props.weight);
          assert.match(paneText(pane), /Browser/);
          assert.doesNotMatch(paneText(pane), /partial|executed|static-analysis-only|Confirmed|Подтверждено|已确认/);
          const widget = await engine.render('Pane', { bodyColumns, placement: 'widget' });
          assert.ok(lines(widget).includes(by === 'as-is' ? ending : whole), paneText(widget));
          const band = await engine.render('AbovePrompt', { bodyColumns });
          if (phase === 'finished' && by !== 'as-is') assert.equal(band, BELOW);
          else if (by === 'as-is' && bodyColumns === 80) assert.equal(lines(band)[0], ending);
          else assert.ok(lines(band)[0].startsWith((by === 'as-is' ? '' : '✅ ') + first), paneText(band));
        }
      }
    });
  }

  await test(`${language}: an unreviewed finish takes precedence over any earlier verdict or decision`, async () => {
    const { engine, write } = await languageEngine({ language });
    const receipt = { label: 'unknown', checks: [], gaps: [] };
    for (const verdict of [undefined, 'revise', 'approve', 'as-is']) {
      const st = { ...buildOf('unreviewed'), phase: 'finished', finish: { unreviewed: true },
        issues: verdict === 'revise' ? { C1: issue('C1', 'open') } : {},
        decision: verdict === 'as-is' ? { action: 'done', cause: 'as-is', issues: [] } : null,
        rounds: [{ n: 1, verdict: verdict === 'as-is' ? 'revise' : verdict, verification: receipt }] };
      write({ ...st, result: resultFacts(st, receipt) });
      await engine.tick();
      const line = words.unreviewed + (verdict === 'revise' ? ' · ' + words.open : '');
      for (const bodyColumns of [44, 80]) {
        const pane = await engine.render('Pane', { bodyColumns });
        assert.equal(paneText(byKey(pane, 'result')), line);
        assert.equal(lines(await engine.render('Pane', { bodyColumns, placement: 'widget' })).at(-1), line);
      }
      assert.equal(await engine.render('AbovePrompt'), BELOW);
    }
  });

  await test(`${language}: only reviewer approval can say no issues were found`, async () => {
    const { engine, write } = await languageEngine({ language });
    const receipt = { label: 'unknown', checks: [], gaps: [] };
    for (const cause of ['round-limit', 'as-is']) {
      const st = { kind: 'code', phase: 'done', issues: {}, decision: { action: 'done', cause, issues: [] },
        rounds: [{ n: 1, verdict: 'revise', verification: receipt }] };
      const result = resultFacts(st, receipt);
      assert.ok(!resultText(result, 'Codex', false, receipt).includes('no issues found'));
      write({ ...st, result });
      await engine.tick();
      const pane = await engine.render('Pane');
      assert.ok(!paneText(pane).includes(words.none));
      assert.ok(lines(pane).includes(cause === 'as-is' ? words.ended : words.owner));
    }
  });

  await test(`${language}: the last round's unconfirmed checks follow its pass in the pane, band and widget`, async () => {
    const { engine, write } = await languageEngine({ language });
    for (const build of [false, true]) {
      const first = (build ? words.build : words.reviewer) + ' · ' + words.none;
      const pass = (build ? (language === 'zh' ? 'agy：' : 'agy: ') : '') + words.pass;
      for (const count of [1, 2, 5]) {
        const checks = [{ command: 'npm test', outcome: 'passed', confirmation: 'confirmed', note: '' },
          ...Array.from({ length: count }, (_, n) => ({ command: 'make check-' + n, outcome: 'passed', confirmation: 'unconfirmed', note: '' }))];
        const receipt = { label: 'partial', checks, gaps: [] };
        const st = { ...(build ? buildOf('checks') : { kind: 'code' }), phase: 'done', engine: 'agy', issues: {},
          rounds: [{ n: 1, verdict: 'approve', verification: receipt }] };
        const result = resultFacts(st, receipt);
        const line = [first, pass, words.unconfirmed[count]].join(' · ');
        if (language === 'en') assert.equal(resultText(result, 'agy', build, receipt), line);
        write({ ...st, result });
        await engine.tick();
        const pane = await engine.render('Pane');
        assert.equal(paneText(byKey(pane, 'result')), line);
        assert.equal(lines(await engine.render('Pane', { placement: 'widget' })).at(-1), line);
        assert.ok(lines(await engine.render('AbovePrompt', { bodyColumns: 200 }))[0].includes(line));
      }
    }
  });

  await test(`${language}: a failure listed as skipped leads the result and a later failure removes the earlier pass`, async () => {
    const { engine, write } = await languageEngine({ language });
    const command = 'npm test';
    const first = words.reviewer + ' · ' + words.none;
    const pass = { command: 'npm run test', outcome: 'passed', confirmation: 'confirmed', note: '' };
    const skip = { command, outcome: 'skipped', confirmation: 'skipped', exit_code: 1, note: 'no time' };
    const fail = { command, outcome: 'failed', confirmation: 'confirmed', note: '', event: { command, index: 1, exit_code: 1 } };
    for (const [label, checks] of [['static-analysis-only', [skip]], ['partial', [pass, skip]], ['executed', [pass, fail]]]) {
      const skipped = checks.includes(skip);
      const untested = { command: 'make e2e', outcome: 'skipped', confirmation: 'skipped', note: 'offline' };
      const receipt = { label, checks: [...checks, untested], gaps: [] };
      const st = { kind: 'code', phase: 'done', engine: 'agy', issues: {}, rounds: [{ n: 1, verdict: 'approve', verification: receipt }] };
      const result = resultFacts(st, receipt);
      write({ ...st, result });
      await engine.tick();
      const pane = await engine.render('Pane');
      assert.equal(paneText(byKey(pane, 'result')), first);
      if (language === 'en') assert.equal(resultText(result, 'agy', false, receipt), '1 check failed: npm test' + (skipped ? ' (reported as skipped)' : '') + ' · ' + first);
      const widget = await engine.render('Pane', { placement: 'widget' });
      assert.equal(lines(widget).at(-1), skipped ? words.called : command);
      if (skipped) {
        const row = byKey(pane, 'check-0');
        assert.equal(paneText(row), words.called);
        assert.ok(!row.props.dimColor);
        assert.ok(lines(pane).indexOf(words.called) < lines(pane).indexOf(first), 'the failure comes before the approval');
      }
      for (const text of [paneText(widget), paneText(byKey(pane, 'status')), paneText(await engine.render('AbovePrompt')), engine.toasts.at(-1)]) {
        assert.ok(text.includes(failedDone[language].code), text);
      }
      // A check that never ran stays a dim note, and the failure is not repeated there.
      if (label !== 'executed') {
        const notes = nodes(pane).filter(n => /^verification-\d/.test(n.props.key ?? ''));
        assert.deepEqual(notes.map(n => [paneText(n), !!n.props.dimColor]), [[words.skipped + ': make e2e — offline', true]]);
      }
    }
  });

  await test(`${language}: unreported failures lead the warnings and stay folded while Claude reviews`, async () => {
    const { engine, write } = await languageEngine({ language });
    const receipt = { label: 'static-analysis-only', checks: [], gaps: [], unreported: [{ index: 0, command: 'npm test', exit_code: 1 }] };
    const fields = { engine: 'agy', issues: {}, rounds: [{ n: 1, verdict: 'approve', verification: receipt }] };
    write({ ...buildOf('checks'), ...fields, phase: 'awaiting-review' });
    await engine.tick();
    const folded = await engine.render('Pane');
    assert.ok(byKey(folded, 'fold-build-checks').props.dimColor);
    await engine.press(folded, 'fold-build-checks');
    assert.equal(paneText(byKey(await engine.render('Pane'), 'check-0')), words.missing);
    for (const kind of ['code', 'build']) {
      const st = { ...(kind === 'build' ? buildOf('checks') : { kind }), ...fields, phase: 'done', round: kind === 'code' ? 1 : 2 };
      write({ ...st, result: resultFacts(st, receipt) });
      await engine.tick();
      const pane = await engine.render('Pane');
      assert.equal(paneText(byKey(pane, 'check-0')), words.missing);
      assert.ok(lines(pane).indexOf(words.missing) < lines(pane).indexOf(paneText(byKey(pane, 'result'))));
      const widget = paneText(await engine.render('Pane', { placement: 'widget' }));
      assert.equal(widget.split('\n').at(-1), words.missing);
      for (const text of [widget, paneText(byKey(pane, 'status')), paneText(await engine.render('AbovePrompt')), engine.toasts.at(-1)]) {
        assert.ok(text.includes(failedDone[language][kind]), text);
      }
      if (kind === 'build') {
        write({ ...st, phase: 'finished', result: resultFacts(st, receipt) });
        await engine.tick();
        assert.equal(await engine.render('AbovePrompt'), BELOW);
        const ready = await engine.render('Pane', { placement: 'widget', bodyColumns: 44 });
        assert.equal(lines(ready).at(-1), words.missing);
      }
    }
  });
}

await test('missing or broken result data keeps the short ending and the coverage note', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const saved = { by: 'reviewer', resolved: 1, withdrawn: 0, open: 0, sentBack: 0, ran: 1, passed: 1, test: 'npm test' };
  for (const result of [undefined, 'approved', {}, { ...saved, by: 'unknown' }, { ...saved, open: -1 }, { ...saved, ran: 0 },
    { ...saved, ran: undefined }, { ...saved, passed: undefined }, { ...saved, ran: undefined, passed: undefined },
    { ...saved, test: undefined, ran: undefined }, { ...saved, test: undefined, passed: undefined },
    { ...saved, unconfirmed: 1 }, { ...saved, unconfirmed: -1 }, { ...saved, unconfirmed: null }, { ...saved, unconfirmed: 0.5 },
    { ...saved, passed: '1' }, { ...saved, test: 'npm test\nextra' }, { ...saved, test: 'x'.repeat(41) }]) {
    write({ phase: 'done', issues: {}, result, rounds: [{ n: 1, verdict: 'approve', verification: {
      label: 'partial', checks: [{ command: 'npm test', outcome: 'passed', confirmation: 'confirmed' }], gaps: ['Browser'],
    } }] });
    await engine.tick();
    const pane = await engine.render('Pane');
    assert.equal(byKey(pane, 'result'), undefined);
    assert.match(paneText(pane), /Confirmed 1 of 1 · Codex did not check: Browser/);
    assert.equal(lines(await engine.render('AbovePrompt'))[0], '✅ done · DiffTwice · r1/10');
  }
});

const codexUsage = (input_tokens, cached_input_tokens, output_tokens) => ({
  input_tokens, cached_input_tokens, output_tokens, reasoning_output_tokens: 100, cache_write_input_tokens: 50,
});
const codexRounds = [
  codexUsage(3_077_751, 2_937_010, 24_749),
  codexUsage(8_425_288, 8_080_575, 47_290),
  codexUsage(11_459_078, 11_027_332, 63_005),
];
const agyRounds = [
  [217618, 75430, 3702456], [312247, 108170, 5016048], [419453, 115696, 6694643],
].map(([input_tokens, output_tokens, cache_read_tokens]) => ({
  input_tokens, output_tokens, cache_read_tokens, thinking_tokens: 2000, total_tokens: input_tokens + output_tokens,
}));

await test('rounds count only new input and output since the last usage in that conversation, with reads apart', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const figures = async (delegate, records) => {
    const rounds = records.map(([usage, threadId], i) => ({ n: i + 1, usage, threadId }));
    write({ engine: delegate, round: rounds.length, rounds });
    await engine.tick();
    return engine.atoms.get('difftwice:view').rounds.map(r => [r.tokens, r.cached]);
  };
  const codex = [[165490, 2937010], [226513, 5143565], [102748, 2946757]];
  assert.deepEqual(await figures('codex', codexRounds.map(u => [u, 'one'])), codex);
  assert.deepEqual(await figures('agy', agyRounds.map(u => [u, 'one'])),
    [[293048, 3702456], [127369, 1313592], [114732, 1678595]]);
  assert.deepEqual(await figures(undefined, codexRounds.map(u => [u])), codex);
  const a = codexUsage(800, 700, 150);
  const b = codexUsage(1100, 900, 200);
  assert.deepEqual(await figures('codex', [[a, 'one'], [b, 'two'], [null, 'one'], [b, 'one']]),
    [[250, 700], [400, 900], [null, null], [150, 200]]);
  assert.deepEqual(await figures(undefined, [[a], [], [b], [a], [b, 'first-id']]),
    [[250, 700], [null, null], [150, 200], [250, 700], [150, 200]]);
  // A single decreasing counter is enough, even with matching thread ids.
  for (const id of [undefined, 'one']) {
    for (const [reset, expected] of [
      [codexUsage(780, 720, 180), [240, 720]],
      [codexUsage(900, 650, 200), [450, 650]],
      [codexUsage(900, 750, 120), [270, 750]],
    ]) assert.deepEqual(await figures('codex', [[a, id], [reset, id]]), [[250, 700], expected]);
  }
  assert.deepEqual(await figures(undefined, [[{ input_tokens: 100, output_tokens: 20 }], [{ input_tokens: 120, output_tokens: 21 }]]),
    [[120, null], [21, null]]);
  assert.deepEqual(await figures('codex', [[a], [codexUsage(830, 800, 150)]]), [[250, 700], [0, 100]]);
});

const claudeUsage = { input_tokens: 101, cache_creation_input_tokens: 200, output_tokens: 30, cache_read_input_tokens: 4500 };
const usagePath = (root, id) => path.join(root, id, 'claude-usage.json');
const readUsage = (root, id) => JSON.parse(fs.readFileSync(usagePath(root, id), 'utf8'));
const waitingBuild = { kind: 'build', phase: 'awaiting-review', subject: { repo, branch: 'test' }, rounds: [{ n: 1, verdict: null }] };

await test('an inactive review neither receives Claude turns nor makes an active build ambiguous', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
  const abandoned = 'old-review';
  write({ updatedAt: ago(13 * 3_600_000) }, abandoned);
  await engine.tick();
  for (const turn of [{ turnId: 'alone' }, { turnId: 'alone', agentId: 'helper' }]) {
    await engine.turnStart(turn);
    await engine.turnComplete({ ...turn, usage: claudeUsage });
  }
  await engine.settle();
  assert.ok(!fs.existsSync(usagePath(stateHome, abandoned)));
  write(waitingBuild);
  await engine.turnStart({ turnId: 'review' });
  await engine.turnComplete({ turnId: 'review', usage: claudeUsage });
  await engine.settle();
  assert.deepEqual(readUsage(stateHome, sid).rounds[1], { ...claudeUsage, turns: 1, incomplete: false });
  assert.ok(!fs.existsSync(usagePath(stateHome, abandoned)));
});

await test('Claude usage follows the owner and round at turn start, even between polls, and survives a reload', async () => {
  for (const task of [{}, waitingBuild]) {
    const { engine, sid, stateHome, write } = await languageEngine({ language: 'en' });
    const result = { value: 'unchanged' };
    const through = async (send, event) => {
      let calls = 0;
      assert.equal(await send(event, received => {
        assert.equal(received, event);
        calls++;
        return result;
      }), result);
      assert.equal(calls, 1);
    };
    write({ ...task, phase: 'awaiting-codex' });
    await engine.tick();
    const early = { turnId: 'early' };
    await through(engine.turnStart, early);
    write(task);
    await through(engine.turnComplete, { ...early, usage: claudeUsage });
    const main = { turnId: 'answer' };
    await through(engine.turnStart, main); // no poll since the delegate finished
    write({ ...task, round: 2, rounds: [{ n: 1, verdict: 'revise' }, { n: 2, verdict: 'approve' }], phase: 'done' });
    await engine.tick();
    await through(engine.turnComplete, { ...main, usage: { ...claudeUsage, text: 'private' }, prompt: 'private', path: repo });
    await engine.settle();
    assert.deepEqual(readUsage(stateHome, sid), {
      version: 1, rounds: { 1: { ...claudeUsage, turns: 1, incomplete: false } },
    });
    const reloaded = await boot(compiled, { options: { language: 'en' }, cwd: repo, env: { ...baseEnv, DIFFTWICE_HOME: stateHome } });
    const prefix = task.kind === 'build' ? '≥' : ''; // the second build verdict has no record
    assert.ok(lines(await openDetails(reloaded)).includes(`Tokens: Claude ${prefix}331 + 5k cached`));
    write(task);
    await reloaded.turnStart(main);
    await reloaded.turnComplete({ ...main, usage: claudeUsage });
    await reloaded.settle();
    assert.equal(readUsage(stateHome, sid).rounds[1].turns, 2);
  }
});

await test('Claude skips turns after completion, during delegation, in other sessions and on ownerless tasks', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
  for (const fields of [{ phase: 'done' }, { phase: 'escalated' }, { phase: 'awaiting-codex' },
    { owner: 'other' }, { owner: null }, { kind: 'audit' }]) {
    write(fields);
    const count = engine.writes.length;
    await engine.turnStart({ turnId: 'skip' });
    await engine.turnComplete({ turnId: 'skip', usage: claudeUsage });
    await engine.settle();
    assert.equal(engine.writes.length, count);
    assert.ok(!fs.existsSync(usagePath(stateHome, sid)));
  }
});

await test('subagents take the last snapshot without a poll and close alongside the main turn without losing counters', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  write();
  const main = { turnId: 'same' };
  await engine.turnStart(main);
  write({ phase: 'done' }); // only the next main turn or poll can see this
  const sub = { turnId: 'same', agentId: 'helper' };
  const reads = engine.reads.length;
  await engine.turnStart(sub);
  assert.equal(engine.reads.length, reads);
  await Promise.all([engine.turnComplete({ ...sub, usage: claudeUsage }), engine.turnComplete({ ...main, usage: claudeUsage })]);
  await engine.settle();
  assert.deepEqual(readUsage(stateHome, sid).rounds[1], {
    input_tokens: 202, cache_creation_input_tokens: 400, output_tokens: 60, cache_read_input_tokens: 9000,
    turns: 2, incomplete: false,
  });
});

await test('ambiguous and interrupted turns mark each waiting round incomplete without charging it', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  const other = 'other-task';
  write();
  const answer = async usage => {
    await engine.turnStart({ turnId: 'answer' });
    await engine.turnComplete({ turnId: 'answer', usage });
    await engine.settle();
  };
  await answer(claudeUsage);
  write({ ...waitingBuild, round: 2, rounds: [{ n: 1, verdict: 'revise' }, { n: 2 }] }, other);
  await answer(claudeUsage);
  assert.deepEqual(readUsage(stateHome, sid).rounds[1], { ...claudeUsage, turns: 1, incomplete: true });
  const empty = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, turns: 0, incomplete: true };
  assert.deepEqual(readUsage(stateHome, other).rounds, { 2: empty });
  write({ phase: 'done' }, other);
  write({ round: 2, rounds: [{ n: 1 }, { n: 2 }] });
  await answer(undefined);
  assert.deepEqual(readUsage(stateHome, sid).rounds[2], empty);
  await answer(claudeUsage);
  assert.deepEqual(readUsage(stateHome, sid).rounds[2], { ...claudeUsage, turns: 1, incomplete: true });
});

for (const [language, heading, open, unit, cached] of [
  ['en', 'Tokens: ', '3 open', 'tokens', 'cached'],
  ['ru', 'Токены: ', 'открыто 3', 'ток.', 'из кэша'],
  ['zh', '令牌：', '3 个未解决', '令牌', '缓存读取'],
]) {
  await test(`${language}: Details shows round usage, task totals, incomplete Claude counts, audits and missing data`, async () => {
    const { engine, write, stateHome, sid } = await languageEngine({ language });
    const rounds = codexRounds.slice(0, 2).map((usage, i) => ({
      n: i + 1, usage, verdict: 'revise', open: 3, startedAt: ago(241_000), finishedAt: ago(0),
    }));
    const show = async fields => {
      write(fields);
      await engine.tick();
      const pane = await openDetails(engine);
      const totals = lines(pane).filter(text => text.startsWith(heading));
      const rows = lines(pane).filter(text => /^r\d+ ·/.test(text));
      return { rows, totals };
    };
    const task = { round: 2, rounds };
    const delegate = `${heading}Codex 392k + 8.1M ${cached}`;
    assert.deepEqual(await show(task), {
      rows: [`r1 · 4:01 · revise · ${open} · 165k ${unit} + 2.9M ${cached}`,
        `r2 · 4:01 · revise · ${open} · 227k ${unit} + 5.1M ${cached}`],
      totals: [delegate],
    });
    const record = { ...claudeUsage, turns: 1, incomplete: false };
    const save = rounds => fs.writeFileSync(usagePath(stateHome, sid), JSON.stringify({ version: 1, rounds }));
    save({ 1: record });
    assert.deepEqual((await show(task)).totals, [`${delegate} · Claude 331 + 5k ${cached}`]);
    save({ 1: { ...record, incomplete: true } });
    assert.deepEqual((await show(task)).totals, [`${delegate} · Claude ≥331 + 5k ${cached}`]);
    save({ 2: { ...record, cache_read_input_tokens: 0 } });
    const answered = { ...issue('C1', 'resolved'), history: [{ by: 'claude', action: 'fixed', round: 1 }] };
    assert.deepEqual((await show({ ...task, issues: { C1: answered } })).totals, [`${delegate} · Claude ≥331`]);
    const legacy = { ...issue('C1', 'resolved'), author: { action: 'fixed', round: 1 } };
    assert.deepEqual((await show({ ...task, issues: { C1: legacy } })).totals, [`${delegate} · Claude ≥331`]);
    const ruled = { ...issue('C1', 'withdrawn'), history: [{ by: 'claude', action: 'owner-decided', round: 1 }] };
    assert.deepEqual((await show({ ...task, issues: { C1: ruled } })).totals, [`${delegate} · Claude 331`]);
    save({ 1: record });
    assert.deepEqual(await show({ engine: 'agy', kind: 'audit', phase: 'done', rounds: [{ n: 1, usage: agyRounds[0] }] }), {
      rows: [`r1 · 0:00 · 293k ${unit} + 3.7M ${cached}`], totals: [`${heading}agy 293k + 3.7M ${cached}`],
    });
    fs.unlinkSync(usagePath(stateHome, sid));
    for (const cached_input_tokens of [undefined, 0]) {
      const usage = { input_tokens: 999_000, cached_input_tokens, output_tokens: 600 };
      assert.deepEqual(await show({ rounds: [{ n: 1, usage, open: 3 }] }),
        { rows: [`r1 · 0:00 · ${open} · 1.0M ${unit}`], totals: [`${heading}Codex 1.0M`] });
    }
    assert.deepEqual(await show({ rounds: [{ n: 1, open: 3 }] }), { rows: [`r1 · 0:00 · ${open}`], totals: [] });
  });
}

await test('unreadable or foreign counts and write failures never reach the turn or pane', async () => {
  let failures = 0;
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
    beforeWrite(file) {
      if (file.endsWith('/claude-usage.json')) {
        failures++;
        throw new Error('test write failure');
      }
    },
  });
  write({ rounds: [{ n: 1, usage: codexRounds[0] }] });
  const file = usagePath(stateHome, sid);
  const counts = { 1: { ...claudeUsage, turns: 1, incomplete: false } };
  for (const contents of ['{', { version: 99, rounds: counts }, { version: 1, rounds: { 1: { ...counts[1], text: 'foreign' } } },
    { version: 1, rounds: { 1: { ...counts[1], output_tokens: -1 } } }, null]) {
    if (contents === null) fs.unlinkSync(file);
    else fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
    const event = { turnId: 'disk' };
    const result = { value: 'passed through' };
    assert.equal(await engine.turnStart(event, () => result), result);
    assert.equal(await engine.turnComplete({ ...event, usage: claudeUsage }, () => result), result);
    await engine.settle();
    await engine.tick();
    assert.ok(lines(await openDetails(engine)).includes('Tokens: Codex 165k + 2.9M cached'));
    assert.equal(engine.atoms.get('difftwice:diag').error, '');
  }
  assert.ok(failures > 0);
});

await test('a stalled refresh or write does not hold a turn, and another completion waits for the pending write', async () => {
  let unblock, slowList = false, writes = 0;
  const stalled = new Promise(resolve => { unblock = resolve; });
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    beforeList: () => slowList ? stalled : undefined,
    beforeWrite: file => file.endsWith('/claude-usage.json') && ++writes === 1 ? stalled : undefined,
  });
  const first = { turnId: 'first' }, second = { turnId: 'second', agentId: 'helper' };
  write();
  await engine.turnStart(first);
  await engine.turnStart(second);
  let timer;
  try {
    const interaction = async () => {
      await engine.turnComplete({ ...first, usage: claudeUsage });
      await waitFor(() => writes === 1);
      await engine.turnComplete({ ...second, usage: claudeUsage });
      slowList = true;
      await engine.turnStart({ turnId: 'slow' });
      assert.equal(writes, 1);
    };
    await Promise.race([interaction(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('turn blocked on disk')), 500);
    })]);
  } finally {
    clearTimeout(timer);
    unblock();
  }
  await waitFor(() => writes === 2);
  assert.equal(readUsage(stateHome, sid).rounds[1].turns, 2);
});

await test('a stalled usage lookup cannot hold the shared poll or a prompt waiting on it', async () => {
  let unblock, slowDir, timer;
  const stalled = new Promise(resolve => { unblock = resolve; });
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    beforeList: dir => dir === slowDir ? stalled : undefined,
  });
  write({ rounds: [{ n: 1, usage: codexRounds[0] }] });
  slowDir = path.join(stateHome, sid);
  try {
    await Promise.race([Promise.all([engine.tick(), engine.prompt('Hello')]), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('prompt blocked on usage')), 500);
    })]);
    assert.ok(lines(await openDetails(engine)).includes('Tokens: Codex 165k + 2.9M cached'));
  } finally {
    clearTimeout(timer);
    unblock();
  }
});

await test('Details keeps the last Claude total during slow reads but drops missing and corrupt data', async () => {
  let slowDir, release, gate;
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    beforeList: dir => dir === slowDir ? gate : undefined,
  });
  write();
  const file = usagePath(stateHome, sid);
  const save = extra => fs.writeFileSync(file, JSON.stringify({
    version: 1, rounds: { 1: { ...claudeUsage, output_tokens: 30 + extra, turns: 1, incomplete: false } },
  }));
  const totals = async () => {
    await engine.tick();
    return engine.atoms.get('difftwice:view').claudeTokens;
  };
  const original = { tokens: 331, cached: 4500, incomplete: false };
  save(0);
  assert.deepEqual(await totals(), original);
  slowDir = path.dirname(file);
  save(10);
  gate = new Promise(resolve => { release = resolve; });
  try {
    assert.deepEqual(await totals(), original);
    assert.ok(lines(await openDetails(engine)).includes('Tokens: Claude 331 + 5k cached'));
  } finally {
    release();
  }
  await engine.settle();
  // Even if the next read is slow too, the first one eventually reached the pane's cache.
  gate = new Promise(resolve => { release = resolve; });
  try {
    assert.deepEqual(await totals(), { ...original, tokens: 341 });
  } finally {
    release();
  }
  await engine.settle();
  slowDir = undefined;
  fs.unlinkSync(file);
  assert.equal(await totals(), undefined);
  save(0);
  assert.deepEqual(await totals(), original);
  fs.writeFileSync(file, '{');
  assert.equal(await totals(), undefined);
});

await test('usage writes recheck ownership and reject invalid ids and links below the state root', async () => {
  for (const change of ['owner', 'id', 'directory', 'file', 'dangling']) {
    const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
    const target = path.join(stateHome, '.outside');
    const file = usagePath(stateHome, sid);
    write(change === 'id' ? { id: '../outside' } : {});
    await engine.turnStart({ turnId: 'safe' });
    if (change === 'owner') write({ owner: 'other' });
    if (change === 'directory') {
      fs.renameSync(path.dirname(file), target);
      fs.symlinkSync(target, path.dirname(file), 'dir');
    }
    if (change === 'file' || change === 'dangling') {
      if (change === 'file') fs.writeFileSync(target, '{}');
      fs.symlinkSync(target, file);
    }
    await engine.turnComplete({ turnId: 'safe', usage: claudeUsage });
    await engine.settle();
    assert.ok(!engine.writes.some(p => p.endsWith('/claude-usage.json')), change);
    assert.ok(!engine.reads.includes(file), change);
    if (change === 'dangling') assert.ok(!fs.existsSync(target));
  }
});

await test('turn start passes through immediately and a slow scan still records usage after completion', async () => {
  let release, blocked, scanning = false;
  const gate = new Promise(resolve => { release = resolve; });
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    beforeList(dir) {
      if (dir === blocked) {
        scanning = true;
        return gate;
      }
    },
  });
  write({ phase: 'awaiting-codex' });
  await engine.tick();
  write(); // The background runner finished since the last poll.
  blocked = stateHome;
  const event = { turnId: 'slow-scan' };
  let passed = false, timer;
  try {
    const start = engine.turnStart(event, () => { passed = true; return event; });
    assert.ok(passed, 'turn.start must call next without waiting on the scan');
    assert.equal(await start, event);
    await waitFor(() => scanning);
    await Promise.race([
      engine.turnComplete({ ...event, usage: claudeUsage }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('completion blocked on scan')), 500); }),
    ]);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.ok(!fs.existsSync(usagePath(stateHome, sid)));
  } finally {
    clearTimeout(timer);
    release();
  }
  await waitFor(() => fs.existsSync(usagePath(stateHome, sid)));
  assert.deepEqual(readUsage(stateHome, sid).rounds[1], { ...claudeUsage, turns: 1, incomplete: false });
});

await test('a turn gets a fresh ledger even while a pane poll is still checking the runner', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    onProcess: args => args[0] === 'ps' ? gate : undefined,
  });
  write({ phase: 'awaiting-codex' });
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
  const poll = engine.tick();
  try {
    await waitFor(() => engine.procs.some(command => command.startsWith('ps ')));
    write();
    await engine.turnStart({ turnId: 'independent' });
    await engine.turnComplete({ turnId: 'independent', usage: claudeUsage });
    assert.deepEqual(readUsage(stateHome, sid).rounds[1], { ...claudeUsage, turns: 1, incomplete: false });
  } finally {
    release({ exitCode: 1, stdout: '', stderr: '' });
    await poll;
  }
});

await test('a slow turn snapshot cannot move the charge to a later round or a task that started waiting later', async () => {
  let blocked, release;
  const gate = new Promise(resolve => { release = resolve; });
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    beforeList: dir => dir === blocked ? gate : undefined,
  });
  const other = 'still-running';
  write();
  write({ phase: 'awaiting-codex' }, other);
  await engine.tick();
  blocked = stateHome;
  const turn = { turnId: 'original' };
  await engine.turnStart(turn);
  await engine.settle();
  write({ round: 2, rounds: [{ n: 1 }, { n: 2 }] });
  write(waitingBuild, other);
  blocked = undefined;
  await engine.tick(); // the next poll can finish before the older scan
  release();
  await engine.turnComplete({ ...turn, usage: claudeUsage });
  await engine.settle();
  assert.deepEqual(readUsage(stateHome, sid).rounds, { 1: { ...claudeUsage, turns: 1, incomplete: false } });
  assert.ok(!fs.existsSync(usagePath(stateHome, other)));
});

await test('a failed or stalled snapshot leaves a lower bound for the previously waiting task', async () => {
  for (const fail of ['reject', 'stall']) {
    let blocked, release;
    const gate = new Promise(resolve => { release = resolve; });
    const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
      beforeList(dir) {
        if (dir !== blocked) return;
        if (fail === 'reject') throw new Error('test scan failure');
        return gate;
      },
    });
    write();
    await engine.tick();
    const answer = async turnId => {
      await engine.turnStart({ turnId });
      await engine.turnComplete({ turnId, usage: claudeUsage });
    };
    await answer('known');
    blocked = stateHome;
    try {
      await answer('unknown');
      await waitFor(() => readUsage(stateHome, sid).rounds[1].incomplete, 3500);
      assert.deepEqual(readUsage(stateHome, sid).rounds[1], { ...claudeUsage, turns: 1, incomplete: true });
    } finally {
      release();
    }
    if (fail === 'stall') await waitFor(() => readUsage(stateHome, sid).rounds[1].turns === 2);
  }
});

const escalation = (...issues) => ({ phase: 'escalated', decision: { action: 'escalate', reason: 'Two positions differ', issues } });
const cells = (s) => [...s].reduce((n, ch) => n + (/[\u3000-\u303f\u3400-\u9fff\uff01-\uff60]/u.test(ch) ? 2 : 1), 0);

await test('/difftwice accepts whole lines copied from every README, including the original comments', async () => {
  for (const [language, file] of [['en', 'README.md'], ['ru', 'README.ru.md'], ['zh', 'README.zh-CN.md']]) {
    const { engine } = await languageEngine({ language });
    const run = async args => (await engine.command('difftwice', args)).text;
    const usage = await run('help');
    const readme = fs.readFileSync(path.join(HERE, '..', file), 'utf8');
    const commands = [...readme.matchAll(/^```[^\n]*\n([^]*?)^```/gm)]
      .flatMap(([, block]) => block.split('\n')).map(line => line.trimStart()).filter(line => /^\/difftwice(?:\s|$)/.test(line));
    assert.ok(commands.length >= 2, file);
    for (const line of commands) assert.notEqual(await run(line.slice('/difftwice'.length)), usage, line);

    const opened = await run('');
    assert.equal(await run('demo          # Try a decision without spending tokens'), opened);
    assert.ok(byKey(await engine.render('Pane'), 'demo-pick-codex-C3'));
    assert.equal(await run('#comment demo'), opened);
    assert.ok(byKey(await engine.render('Pane'), 'demo'));
    const calls = engine.procs.length;
    assert.notEqual(await run('doctor        # Check your setup'), usage);
    assert.equal(engine.procs[calls], `node ${TWICE} doctor --json`);
    await run('sound on # text');
    assert.equal(engine.stored.get('prefs').sound, true);
    await run('sound off\t#mute on');
    assert.equal(engine.stored.get('prefs').sound, false);
    for (const args of ['demo#comment', 'demo extra # text', 'doctor extra', 'unknown # text',
      'stop now', 'verify extra', 'sound typo', 'sound on extra', 'band off#typo', 'toasts test']) {
      assert.equal(await run(args), usage, args);
    }
    assert.deepEqual(engine.stored.get('prefs'), { band: true, toasts: true, sound: false });
  }
});

// Draw the top of the inline terminal pane, accounting for the frame, gaps, wrapped
// text and button chrome. A horizontal group wraps whole controls onto the next row.
function demoRows(pane, columns, language) {
  const words = new Intl.Segmenter(language, { granularity: 'word' });
  const space = n => typeof n === 'number' ? n : n ? 1 : 0;
  const draw = (node, width) => {
    const p = node.props;
    if (node.type === 'Button') {
      const label = (p.hotkey ? p.hotkey + ': ' : '') + paneText(node);
      assert.ok(cells(label) <= width, label);
      return [label];
    }
    if (node.type === 'Text') {
      const rows = [''];
      for (const { segment } of words.segment(paneText(node))) {
        if (cells(rows.at(-1) + segment) > width) rows.push(segment.trimStart());
        else rows[rows.length - 1] += segment;
      }
      return rows;
    }
    assert.equal(node.type, 'Box');
    const border = p.borderStyle ? 1 : 0;
    const inner = width - 2 * (border + space(p.paddingX));
    const frame = Array(border + space(p.paddingY)).fill('');
    const vertical = p.flexDirection === 'column';
    const gap = ' '.repeat(space(p.columnGap ?? p.gap));
    const rows = [];
    for (const child of node.children.filter(Boolean)) {
      const part = draw(child, inner);
      if (!vertical && rows.length && part.length === 1 && cells(rows.at(-1) + gap + part[0]) <= inner) {
        rows[rows.length - 1] += gap + part[0];
      } else {
        if (rows.length) rows.push(...Array(space(p.rowGap ?? p.gap)).fill(''));
        rows.push(...part);
      }
      if (child.props.key === 'demo-history') break;
    }
    return [...frame, ...rows, ...frame];
  };
  return draw(pane, columns);
}

await test("the end of a review leaves the line above the prompt with the person's next message", async () => {
  for (const [kind, decision] of [['code', { action: 'done', cause: 'as-is', issues: ['C1'], unrechecked: ['C1'], reason: 'x' }],
    ['plan', { action: 'done', reason: 'x', issues: [] }], ['build', { action: 'done', reason: 'x', issues: [] }]]) {
    const { engine, write } = await languageEngine({ language: 'en' });
    const fields = kind === 'build' ? buildOf('band') : { kind };
    const band = () => engine.render('AbovePrompt');
    const end = (round = 1) => write({ ...fields, phase: 'done', round, decision });
    write(fields);
    await engine.tick();
    // The review ends while the person is typing. That message cannot be about a result nobody has seen.
    end();
    await engine.prompt('How is it going?');
    assert.notEqual(await band(), BELOW, kind);
    for (const origin of ['notification', 'plugin', 'peer']) await engine.prompt('Round finished.', origin);
    assert.notEqual(await band(), BELOW, 'only the person dismisses it');
    await engine.prompt('Next task');
    assert.equal(await band(), BELOW);
    assert.match(paneText(await engine.render('Pane')), /round 1/i, 'the pane still shows the result');
    end(); // A later save of the same end is not news.
    await engine.tick();
    assert.equal(await band(), BELOW);
    write({ ...fields, round: 2 });
    await engine.tick();
    assert.notEqual(await band(), BELOW, 'a running review is always shown');
    await engine.prompt('Go on');
    assert.notEqual(await band(), BELOW);
    end(2);
    await engine.tick();
    assert.notEqual(await band(), BELOW, 'another end is news');
  }
});

await test('the end of a review can be hidden from the line above the prompt, a running one cannot', async () => {
  for (const [language, label] of [['en', 'Hide'], ['ru', 'Скрыть'], ['zh', '隐藏']]) {
    const { engine, write } = await languageEngine({ language });
    const band = () => engine.render('AbovePrompt');
    const draw = async (fields) => { write(fields); await engine.tick(); return band(); };
    const end = (round = 1) => ({ phase: 'done', round, issues: {}, decision: { action: 'done', reason: 'x', issues: [] } });
    for (const fields of [{}, { phase: 'escalated', decision: { action: 'escalate', reason: 'x', issues: ['C1', 'C2'] } }]) {
      const line = await draw(fields);
      assert.ok(byKey(line, 'open-pane'), language);
      assert.equal(byKey(line, 'hide-end'), undefined, 'work in progress and questions stay in view');
    }
    const shown = await draw(end());
    for (const [surface, text] of [['terminal', '✕'], ['desktop', label], ['mobile', label]]) {
      const { props } = byKey(await engine.render('AbovePrompt', { surface }), 'hide-end');
      assert.deepEqual([props.role, props.label], ['dismiss', text], surface);
    }
    await engine.press(shown, 'hide-end');
    assert.equal(await band(), BELOW);
    assert.equal(engine.submitted.length, 0, 'hiding says nothing to Claude');
    assert.match(paneText(await engine.render('Pane')), /1/, 'the pane still shows the result');
    assert.equal(await draw(end()), BELOW, 'a later save of the same end is not news');
    const second = await draw(end(2));
    assert.ok(byKey(second, 'hide-end'), 'another end is news');
    // A press on a line drawn for the earlier end leaves the new one in view.
    await engine.press(shown, 'hide-end');
    assert.notEqual(await band(), BELOW);
  }
});

await test('only the demo scrolls to the start, on open and after a choice, even on a limited host', async () => {
  for (const mode of ['ok', 'missing', 'denied', 'throws', 'rejects']) {
    const seen = [];
    const scroll = mode === 'missing' ? undefined : args => {
      seen.push(args);
      if (mode === 'throws') throw new Error('unavailable');
      if (mode === 'rejects') return Promise.reject(new Error('unsupported'));
      return Promise.resolve(mode === 'denied' ? { drop: 'denied' } : {});
    };
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, { scroll });
    const pane = () => engine.render('Pane');
    await engine.command('difftwice');
    await engine.press(await pane(), 'demo');
    await engine.hotkey(await pane(), '1');
    assert.match(paneText(await pane()), /Your decision.*0123/);
    await engine.command('difftwice', 'demo');
    await engine.press(await pane(), 'demo-pick-claude-C3');
    assert.match(paneText(await pane()), /Your decision.*0456/);
    assert.deepEqual(engine.toasts, []);
    assert.deepEqual(seen, scroll ? Array(4).fill({ in: 'difftwice', to: 'start' }) : []);
    await engine.press(await pane(), 'leave-demo');
    write(escalation('C1'));
    await engine.tick();
    await engine.hotkey(await pane(), '1');
    assert.equal(engine.submitted.length, 1);
    assert.equal(seen.length, scroll ? 4 : 0);
  }
});

const recheckText = {
  en: {
    passed: ['check failed → passed', 'Round 2: the same command passed (exit 0).', 'checks failed → passed'],
    failed: ['check failed → failed again', 'Round 2: the same command failed again (exit 1).',
      'checks failed → 1 of 5 failed again', 'Round 2: repeated 3 of 5 checks, 1 failed again.'],
    partial: ['checks failed → 1 of 3 repeated', 'Repeated 1 of 3 checks, no failures.'],
    other: ['check failed → another one passed', 'The check was not repeated. Another check for this issue passed in round 2.', 'checks failed → another one passed'],
    none: ['check failed → not repeated', 'The check was not repeated after the fix.', 'checks failed → not repeated'],
  },
  ru: {
    passed: ['проверка упала → прошла', 'Раунд 2: та же команда прошла (exit 0).', 'проверки упали → прошли'],
    failed: ['проверка упала → снова упала', 'Раунд 2: та же команда снова упала (exit 1).',
      'проверки упали → снова упала 1 из 5', 'Раунд 2: повторили 3 из 5 проверок, снова упала 1.'],
    partial: ['проверки упали → повторили 1 из 3', 'Повторено проверок: 1 из 3, без ошибок.'],
    other: ['проверка упала → прошла другая', 'Проверку не повторяли. В раунде 2 прошла другая проверка этого замечания.', 'проверки упали → прошла другая'],
    none: ['проверка упала → не повторяли', 'После исправления проверку не повторяли.', 'проверки упали → не повторяли'],
  },
  zh: {
    passed: ['检查失败 → 通过', '第 2 轮：同一命令通过（exit 0）。'],
    failed: ['检查失败 → 再次失败', '第 2 轮：同一命令再次失败（exit 1）。',
      '检查失败 → 1/5 再次失败', '第 2 轮：重复了 5 项检查中的 3 项，其中 1 项再次失败。'],
    partial: ['检查失败 → 重复了 1/3', '重复了 3 项检查中的 1 项，均通过。'],
    other: ['检查失败 → 另一项通过', '未重复该检查。第 2 轮有另一项针对此问题的检查通过。'],
    none: ['检查失败 → 未重复', '修复后未重复该检查。'],
  },
};

for (const [language, chip, engineLabel] of [['en', 'Demo', 'Default engine'], ['ru', 'Демо', 'Движок по умолчанию'], ['zh', '演示', '默认引擎']]) {
  await test(`${language}: demo choices are pane-only, including fallback and widget`, async () => {
    for (const rejectRich of [false, 'validation', true]) {
      const { engine, write, sid } = await languageEngine({ language }, {}, undefined, { rejectRich });
      const draw = (placement = 'dock') => engine.render('Pane', { bodyColumns: 44, placement });
      const effects = () => [engine.procs, engine.writes, engine.toasts, engine.sounds, engine.submitted, engine.statuses].map(a => a.length);
      const before = effects();
      await engine.command('difftwice');
      assert.equal(engine.openArgs.at(-1).focus, undefined);
      assert.match(paneText(await draw()), /\/difftwice doctor/);
      await engine.press(await draw(), 'demo');
      assert.ok(paneText(await draw('widget')).includes(chip));
      for (const [digit, phone] of [['1', '0123'], ['2', '0456']]) {
        await engine.command('difftwice', 'demo');
        assert.equal(engine.opened.at(-1), 'difftwice');
        assert.equal(engine.openArgs.at(-1).focus, true);
        const pane = await draw();
        assert.ok(paneText(pane).includes(chip));
        for (const surface of ['desktop', 'mobile', 'terminal']) for (const bodyColumns of [32, 44, 100]) {
          const first = await engine.render('Pane', { surface, bodyColumns });
          const history = paneText(first);
          assert.match(paneText(byKey(first, 'demo-history')), {
            en: /Codex repeated the failed test, and it passed\./,
            ru: /Codex повторил упавший тест, и тот прошёл\./,
            zh: /Codex 重新运行了失败的测试，已通过。/,
          }[language]);
          const choice = paneText(byKey(first, 'demo-pick-codex-C3'));
          const other = paneText(byKey(first, 'demo-pick-claude-C3'));
          const order = [chip, 'anna@example.com', choice, other, paneText(byKey(first, 'demo-choose')),
            '020 7946 0123', '020 7946 0456', 'acme/contacts-import', paneText(byKey(first, 'demo-notice')),
            paneText(byKey(first, 'demo-hint')), 'C1 · Claude', 'C2 · Codex'];
          let previous = -1;
          for (const item of order) {
            const at = history.indexOf(item);
            assert.ok(at > previous, `${item} out of order in ${history}`);
            previous = at;
          }
          assert.match(history, /3 .*10/);
          const choose = paneText(byKey(first, 'demo-choose'));
          const exit = paneText(byKey(first, 'demo-hint'));
          assert.match(choose, /1.*2.*(click the pane|щёлкни по панели|点击面板)/);
          assert.match(exit, /\/difftwice,? .*(leave the demo|выйти из демо|退出演示)/);
          assert.match(history, /twice|дважды|两次/);
          for (const key of ['round-limit', 'picks-left', 'send-decisions', 'round-receipt']) assert.equal(byKey(first, key), undefined);
          assert.ok(byKey(first, 'demo-pick-codex-C3') && byKey(first, 'demo-pick-claude-C3'));
          assert.doesNotMatch(history, /\/difftwice doctor/);
        }
        assert.equal(await engine.render('AbovePrompt'), BELOW);
        assert.equal(await engine.render('SessionMode'), BELOW);
        if (digit === '1' || !rejectRich) await engine.hotkey(pane, digit);
        else await engine.press(pane, digit === '1' ? 'demo-pick-codex-C3' : 'demo-pick-claude-C3');
        const result = await draw();
        assert.equal(byKey(result, 'demo-pick-codex-C3'), undefined);
        assert.equal(byKey(result, 'demo-pick-claude-C3'), undefined);
        assert.equal(byKey(result, 'send-decisions'), undefined);
        const agent = digit === '1' ? 'Codex' : 'Claude';
        const text = paneText(result);
        assert.equal(lines(byKey(result, 'demo-hint')).length, 1);
        assert.match(text, /C3 · .*020 7946[\s\S]*\/difftwice,? [\s\S]*C1 · Claude[\s\S]*C2 · Codex/);
        assert.match(text, /C1 · .*Claude.*Codex/);
        assert.match(text, /C2 · .*Codex/);
        assert.match(text, new RegExp(`C3 · .*020 7946 ${phone}`));
        // First the setup check, then what a real review sends and costs, and only then the command that does it.
        assert.match(text, /\/difftwice doctor\n.*(?:sends your code|отправляет код|发送给).*(?:quota|лимиты|额度).*\n.*\/difftwice:run code/);
        assert.ok(text.indexOf('/difftwice doctor') < text.indexOf('acme/contacts-import'), text);
        const outcome = {
          en: ['Use the phone from the CSV', 'Keep the saved phone'],
          ru: ['Взять новый из CSV', 'Сохранить старый телефон'],
          zh: ['使用 CSV 中的电话', '保留已保存的电话'],
        }[language][digit - 1];
        const ruling = lines(result).find(line => line.startsWith('C3 ·') && line.includes(`${agent} · ${outcome} · 020 7946 ${phone}`));
        assert.ok(ruling, text);
        assert.match(ruling, /Your decision|Твоё решение|你的决定/);
        assert.match(text, /round 4|раунде 4|第 4 轮/);
        assert.match(text, /2 of 3|2 из 3|2 \/ 3/);
        if (!rejectRich) {
          await engine.press(result, 'fold-:demo::C1');
          await engine.press(result, 'fold-:demo::C3');
        }
        const expanded = await engine.render('Pane', { surface: 'terminal', bodyColumns: 44 });
        const c1 = paneText(byKey(expanded, 'issue-C1'));
        for (const text of recheckText[language].passed.slice(0, 2)) assert.ok(c1.includes(text), c1);
        assert.match(c1, /IndexError[\s\S]*test_empty_csv \(exit 1\)[\s\S]*Claude[\s\S]*exit 0/);
        assert.deepEqual(c1.match(/exit \d+/g), ['exit 1', 'exit 0']);
        const c3 = paneText(byKey(expanded, rejectRich ? 'esc-C3' : 'issue-C3'));
        assert.match(c3, /Codex: .*020 7946 0123/);
        assert.match(c3, /Claude(?: \([^)]+\))?: .*020 7946 0456/);
        assert.ok(c3.includes(ruling), c3);
        await engine.press(expanded, 'details');
        const opened = await engine.render('Pane', { surface: 'terminal', bodyColumns: 44 });
        const details = paneText(opened);
        const labels = lines(opened);
        const [heading] = lines(byKey(opened, 'details'));
        assert.ok(labels.slice(labels.indexOf(heading) + 1).includes(ruling), details);
        assert.match(details, /3 → 1 → 1/);
        if (!rejectRich) assert.match(details, /owner decisions: 1|решений владельца: 1|所有者决定：1/);
        assert.doesNotMatch(details, /escalate|You decide|Решать тебе|请你决定|[?？]|Claude \((?:owner decision|решение владельца|所有者已决定)\)/);
        const other = digit === '1' ? '0456' : '0123';
        const positions = labels.filter(line => line.includes(`020 7946 ${other}`));
        assert.equal(positions.length, 1, details);
        assert.match(positions[0], digit === '1' ? /^Claude(?: \([^)]+\))?: / : /^Codex: /);
      }
      await engine.press(await draw(), 'leave-demo');
      assert.ok(byKey(await draw(), 'demo'));
      await engine.command('difftwice', 'demo');
      await engine.command('difftwice');
      assert.ok(byKey(await draw(), 'demo'));
      assert.equal(engine.openArgs.at(-1).focus, undefined);
      assert.deepEqual(effects(), before);
      assert.equal((await engine.prompt('hello')).context, undefined);
      assert.deepEqual(await engine.stop(), {});
      await engine.command('difftwice', 'demo');
      write(escalation('C1'));
      await engine.tick();
      assert.equal(engine.atoms.get('difftwice:list').length, 1);
      const taskOrder = ['esc-C3', 'demo-hint', `task-${sid}`, 'demo-history'];
      const checkTask = async () => {
        const pane = await engine.render('Pane', { surface: 'terminal', bodyColumns: 81 });
        assert.deepEqual(nodes(pane).map(n => n.props.key).filter(key => taskOrder.includes(key)), taskOrder);
      };
      await checkTask();
      await engine.press(await draw(), 'demo-pick-codex-C3');
      await checkTask();
      if (!rejectRich) {
        assert.match(paneText(await engine.render('AbovePrompt')), /C1/);
        assert.match(paneText(await engine.render('SessionMode')), /DiffTwice/);
        await engine.press(await draw(), `task-${sid}`);
        assert.ok(byKey(await draw(), 'pick-codex-C1'));
        assert.equal(byKey(await draw(), 'demo-chip'), undefined);
        await engine.command('difftwice', 'demo');
        await engine.press(await engine.render('AbovePrompt'), 'open-pane');
        assert.ok(byKey(await draw(), 'pick-codex-C1'));
        assert.equal(engine.openArgs.at(-1).focus, undefined);
      }
    }
  });

  await test(`${language}: doctor renders runner checks, including exit 1 and unreadable output`, async () => {
    let response;
    const calls = [];
    const { engine, stateHome } = await languageEngine({ language }, {}, undefined, {
      onProcess(argv, options) {
        if (argv[0] !== 'node') return;
        calls.push({ argv, options });
        return response;
      },
    });
    response = spawnSync(process.execPath, [TWICE, 'doctor', '--json'], { cwd: repo, encoding: 'utf8',
      env: { ...baseEnv, DIFFTWICE_HOME: stateHome, DIFFTWICE_CODEX_BIN: path.join(tmp, 'missing'),
        DIFFTWICE_AGY_BIN: path.join(HERE, 'fake-agy.mjs'), DIFFTWICE_AGY_HOME: path.join(tmp, 'agy') } });
    response.exitCode = response.status;
    const result = (await engine.command('difftwice', 'doctor')).text;
    assert.equal(result.split('\n').length, 10, result);
    assert.ok(result.includes(engineLabel));
    assert.match(result, /✗ .*--engine agy/);
    assert.deepEqual(calls[0].argv, ['node', TWICE, 'doctor', '--json']);
    assert.equal(calls[0].options.cwd, repo);
    assert.deepEqual(calls[0].options.env, { DIFFTWICE_HOME: stateHome, CLAUDE_CODE_SESSION_ID: 'claude-me' });
    const data = JSON.parse(response.stdout);
    const check = id => data.checks.find(c => c.id === id);
    Object.assign(check('ps'), { status: 'fail', values: { readable: false }, next: { key: 'ps', values: {} } });
    Object.assign(check('directory'), { status: 'warn', next: { key: 'indexOnly', values: {} } });
    Object.assign(check('codex').values, { model: 'test', modelSource: 'DIFFTWICE_MODEL', effort: 'low', effortSource: 'config.toml' });
    check('codex').next = { key: 'effort', values: { efforts: ['high'] } };
    response.stdout = JSON.stringify(data);
    const details = (await engine.command('difftwice', 'doctor')).text;
    assert.match(details, /✗ ps .*PATH/);
    assert.match(details, /test \(DIFFTWICE_MODEL\).*low \(config.toml\).*--effort high/);
    assert.match(details, /⚠ .*HEAD.*git restore --worktree.*--base/);
    assert.ok(details.includes({ en: 'model not checked', ru: 'модель не проверена', zh: '未检查模型' }[language]));
    Object.assign(check('codex').values, { listed: false, model: 'custom', modelSource: 'config.toml' });
    Object.assign(check('codex'), { status: 'warn', next: { key: 'uncachedModel', values: { models: ['other'] } } });
    response.stdout = JSON.stringify(data);
    const warning = (await engine.command('difftwice', 'doctor')).text;
    assert.match(warning, /⚠ Codex .*custom \(config\.toml\)/);
    assert.doesNotMatch(warning, /--model other/);
    assert.ok(warning.includes({ en: 'cannot verify', ru: 'нельзя проверить', zh: '无法验证' }[language]));
    const render = async () => {
      response.stdout = JSON.stringify(data);
      return (await engine.command('difftwice', 'doctor')).text;
    };
    Object.assign(check('codex'), { status: 'fail', next: { key: 'login', values: {} } });
    Object.assign(check('codex').values, { signedIn: false, found: true });
    Object.assign(check('engine'), { status: 'warn', next: { key: 'readOnly', values: {} } });
    Object.assign(check('engine').values, { mode: 'read-only', modeSource: 'config', sandbox: 'inherit' });
    assert.match(await render(), /✗ Codex .*codex login/);
    const advice = await render();
    assert.ok(advice.includes('→ read-only' + (language === 'zh' ? '。审查' : language === 'ru' ? '. Ревьюер' : '. A review')));
    assert.match(advice, /⚠ .*inherit .*→ read-only.*--sandbox workspace-write.*config.toml/);
    check('engine').values.modeSource = 'profile';
    assert.match(await render(), /default_permissions.*--sandbox.*":workspace"/);
    assert.doesNotMatch(await render(), /--sandbox workspace-write/);
    check('engine').values.modeSource = 'none';
    check('engine').next.values.update = true;
    assert.match(await render(), /0\.169\.0/);
    assert.doesNotMatch(await render(), /--sandbox workspace-write/);
    Object.assign(check('agy'), { status: 'info', next: null });
    check('agy').values.found = false;
    Object.assign(check('engine').values, { sandbox: 'bogus', sandboxSource: 'DIFFTWICE_SANDBOX' });
    Object.assign(check('engine'), { status: 'fail', next: { key: 'sandbox', values: { sandboxes: ['inherit', 'read-only'] } } });
    Object.assign(check('timeout').values, { timeoutMin: 'abc', timeoutSource: 'DIFFTWICE_TIMEOUT_MIN' });
    Object.assign(check('timeout'), { status: 'fail', next: { key: 'timeoutMin', values: {} } });
    check('directory').next = { key: 'review', values: { base: 'main' } };
    const settings = await render();
    assert.match(settings, /^– agy .*(not installed, optional|не установлен, необязателен|未安装，可选)/m);
    assert.match(settings, /✗ .*bogus \(DIFFTWICE_SANDBOX\).*inherit.*read-only/);
    assert.doesNotMatch(settings, /BASH_MAX_TIMEOUT_MS/);
    assert.match(settings, /✗ .*abc \(DIFFTWICE_TIMEOUT_MIN\).*0/);
    assert.match(settings, /\/difftwice:run code --base main[.。].*\/difftwice:run file <path>/);
    check('engine').next = { key: 'permissions', values: { permissions: 'default_permissions' } };
    Object.assign(check('agy'), { status: 'fail', next: { key: 'agy', values: {} } });
    const missing = await render();
    assert.match(missing, /✗ .*default_permissions.*--sandbox inherit.*default_permissions/);
    assert.match(missing, /✗ agy .*DIFFTWICE_AGY_BIN/);
    check('codex').values.found = false;
    Object.assign(check('codex'), { status: 'info', next: null });
    Object.assign(check('agy').values, { found: true, effort: 'turbo', effortSource: 'DIFFTWICE_EFFORT' });
    check('agy').next = { key: 'agyEffort', values: { efforts: ['low', 'medium', 'high'] } };
    const levels = await render();
    assert.match(levels, /^– Codex /m);
    assert.match(levels, /✗ agy .*turbo \(DIFFTWICE_EFFORT\).*low.*medium.*high/);
    Object.assign(check('engine'), { status: 'warn', next: { key: 'otherEngine', values: { other: 'agy' } } });
    const hint = await render();
    assert.ok(hint.includes({
      en: 'Codex is not installed, but agy is. Start with /difftwice:run code --engine agy. To use agy every time, set DIFFTWICE_ENGINE=agy.',
      ru: 'Codex не установлен, зато есть agy. Запусти /difftwice:run code --engine agy. Чтобы всегда проверял agy, задай DIFFTWICE_ENGINE=agy.',
      zh: '未安装 Codex，但已安装 agy。请运行 /difftwice:run code --engine agy。如需始终使用 agy，请设置 DIFFTWICE_ENGINE=agy。',
    }[language]), hint);
    assert.equal(hint.match(/--engine agy/g).length, 1);
    Object.assign(check('engine'), { status: 'fail', next: { key: 'noEngine', values: {} } });
    assert.match(await render(), { en: /Install Codex .* or Google’s agy .*One is enough\./, ru: /Установи Codex .* или agy .*Достаточно одного\./,
      zh: /请安装 Codex .* 或 Google 的 agy .*任选其一即可。/ }[language]);
    for (const [exitCode, stdout] of [[0, 'broken'], [127, ''], [0, '{"checks":[{"id":"node","status":"ok","values":{}}]}']]) {
      response = { exitCode, stdout, stderr: 'secret' };
      const failure = (await engine.command('difftwice', 'doctor')).text;
      assert.ok(failure.endsWith(` · node ${RUNNER} doctor`));
      assert.doesNotMatch(failure, /secret/);
    }
  });
}

await test('model details follow the last delegate turn across worktree-only rounds and a failed attempt', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const recorded = { model: 'test-a', effort: 'high', fromConfig: ['model', 'tier'], tier: 'priority' };
  const rounds = [{ n: 1, codexModel: recorded }, { n: 2, kind: 'post-approval' }, { n: 3, kind: 'snapshot-recovery' }];
  const build = { ...buildOf('model'), round: 3, rounds, issues: {} };
  write({ ...build, phase: 'done' });
  await engine.tick();
  assert.match(paneText(await openDetails(engine)), /Model: test-a \(from config\) · high · ⚡ Fast \(from config\)/);
  const pending = { round: 4, error: 'failed', codexModel: { model: 'test-b', effort: 'low', fromConfig: [] } };
  write({ ...build, phase: 'codex-failed', pending });
  await engine.tick();
  assert.match(paneText(await openDetails(engine)), /Model: test-b · low/);
});

// Draw a terminal settings row from its fixed controls and flexible caption. Count display
// cells for the three locales and keep overlong words intact so overflow fails the test.
function terminalSettingLines(row, columns, language) {
  const [slot, description] = row.children;
  const [toggle] = slot.children;
  const [heading, hint] = description.children;
  const [name, preview] = heading.children;
  assert.equal(toggle.type, 'Button');
  assert.equal(name.type, 'Text');
  assert.equal(slot.props.flexShrink, 0);
  assert.equal(description.props.flexDirection, 'column');
  assert.equal(description.props.flexShrink, 1);
  assert.equal(description.props.minWidth, 0);
  assert.equal(hint.props.size, 'caption');
  const label = lines(toggle)[0];
  assert.ok(cells(label) <= slot.props.width, `${label} exceeds the toggle column`);
  const prefix = `│ ${label}${' '.repeat(slot.props.width - cells(label))} `;
  const room = columns - cells(prefix) - 2; // right padding and border
  const title = [name, preview].filter(Boolean).map((part) => lines(part)[0]).join(' ');
  const wrapped = [title, ''];
  for (const { segment } of new Intl.Segmenter(language, { granularity: 'word' }).segment(lines(hint)[0])) {
    const last = wrapped.length - 1;
    if (hint.props.wrap === 'wrap' && wrapped[last] && cells(wrapped[last] + segment) > room) {
      wrapped.push(segment.trimStart());
    } else {
      wrapped[last] += segment;
    }
  }
  return wrapped.map((text, i) => {
    const left = i === 0 ? prefix : '│' + ' '.repeat(cells(prefix) - 1);
    const line = left + text.trimEnd() + ' '.repeat(Math.max(0, room - cells(text.trimEnd()))) + ' │';
    assert.ok(cells(line) <= columns, `${row.props.key} overflows ${columns} columns:\n${line}`);
    return line;
  });
}

await test('escalation, completion and failure are quiet on a fresh install and audible with stored sound on', async () => {
  for (const enabled of [false, true]) {
    const store = enabled ? new Map([['prefs', { sound: true }]]) : new Map();
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, { store });
    for (const filename of APP_SOUNDS) engine.setFile(`${APP_SFX}/${filename}`, false);
    for (const next of [escalation('C1'), { phase: 'done' }, { phase: 'codex-failed', pending: { round: 2, error: 'failed' } }]) {
      write(next);
      await engine.tick();
    }
    assert.equal(engine.toasts.length, 3, 'all three transitions were announced');
    assert.deepEqual(engine.sounds, enabled ? SYNTH_SOUNDS : []);
  }
});

for (const [language, names, details] of [
  ['en', ['Line above the prompt', 'Notifications', 'Sound'], /Details/],
  ['ru', ['Строка над вводом', 'Уведомления', 'Звук'], /Подробност/],
  ['zh', ['输入框上方状态行', '通知', '声音'], /详情/],
]) {
  await test(`${language}: settings controls and names each align in the capture renderer`, async () => {
    const { engine } = await languageEngine({ language });
    await engine.press(await engine.render('Pane'), 'settings');
    for (const [surface, bodyColumns] of [['desktop', 100], ['mobile', 44]]) {
      const pane = await engine.render('Pane', { surface, bodyColumns });
      const bounds = new Map();
      const measure = (box, left) => {
        for (const { node, part, x } of box.placements ?? []) {
          bounds.set(node, { left: left + x, right: left + x + part.w });
          measure(part, left + x);
        }
      };
      measure(captureLayout(pane), 0);
      const controls = ['band', 'toasts', 'sound'].map((key) => bounds.get(byKey(pane, `pref-${key}`)));
      const titles = names.map((name) => bounds.get(nodes(pane).find((n) => n.type === 'Text' && lines(n)[0] === name)));
      for (const [i, control] of controls.entries()) {
        assert.equal(control.left, controls[0].left, `${surface}: ${names[i]} toggle`);
        assert.equal(titles[i].left, titles[0].left, `${surface}: ${names[i]} heading`);
        assert.ok(control.right < titles[i].left, `${surface}: toggle overlaps ${names[i]}`);
      }
    }
  });

  await test(`${language}: settings controls save all three preferences, preview plays all cues and commands use their names`, async () => {
    const { engine } = await languageEngine({ language });
    for (const filename of APP_SOUNDS) engine.setFile(`${APP_SFX}/${filename}`, false);
    await engine.press(await engine.render('Pane'), 'settings');
    const keys = ['band', 'toasts', 'sound'];
    const usage = (await engine.command('difftwice', 'help')).text;
    assert.doesNotMatch(usage, /\bscore\b/);
    for (const [index, key] of keys.entries()) {
      const original = key !== 'sound';
      for (const state of [!original, original]) {
        await engine.press(await engine.render('Pane'), `pref-${key}`);
        assert.equal(engine.stored.get('prefs')[key], state);
      }
      assert.ok(usage.includes(key) && usage.includes(names[index]), usage);
      for (const [value, state] of [['on', true], ['off', false]]) {
        const answer = (await engine.command('difftwice', `${key} ${value}`)).text;
        assert.ok(answer.includes(names[index]), answer);
        assert.equal(engine.stored.get('prefs')[key], state);
      }
    }
    const prefs = { ...engine.stored.get('prefs') };
    for (const value of ['off', 'on']) {
      const answer = (await engine.command('difftwice', `score ${value}`)).text;
      assert.match(answer, details);
      assert.ok(!answer.includes('\n'), answer);
      assert.deepEqual(engine.stored.get('prefs'), prefs);
    }
    const terminal = await engine.render('Pane', { surface: 'terminal', bodyColumns: 80 });
    const card = byKey(terminal, 'settings-card');
    assert.equal(terminal.props.width, 80);
    assert.deepEqual(card.children.map((row) => row.props.key), keys.map((key) => 'row-' + key));
    for (const row of card.children) {
      const drawn = terminalSettingLines(row, terminal.props.width, language);
      if (row.props.key === 'row-toasts' && language === 'ru') assert.ok(drawn.length > 2, 'the full Russian hint wraps under the name');
    }
    await engine.press(await engine.render('Pane'), 'sound-test');
    await waitFor(() => engine.sounds.length === 3);
    assert.deepEqual(engine.sounds, SYNTH_SOUNDS);
    assert.equal(engine.stored.get('prefs').sound, false, 'preview preserves the muted state');
  });
}

for (const language of ['en', 'ru', 'zh']) {
  await test(`${language}: the decision card in the README shows the current demo`, async () => {
    const file = `assets/decision-card${language === 'en' ? '' : `.${language}`}.svg`;
    assert.ok(fs.readFileSync(path.join(HERE, '..', file), 'utf8') === await decisionCard(compiled, tmp, language),
      `${file} is out of date, run node assets/capture/pane.mjs --cards`);
  });
}

await test('an owned escalation stays actionable after 12 hours without extending the commit guard or session note', async () => {
  const { engine, sid, write } = await languageEngine({ language: 'en' });
  const fresh = '20991231-123457-abcd';
  const foreign = '20991231-123458-abcd';
  const old = ago(13 * 3_600_000);
  const dispute = { ...escalation('C1'), updatedAt: old };
  write(dispute);
  write({ ...dispute, owner: 'claude-other' }, foreign);
  write({ kind: 'file', subject: { paths: ['notes.md'] }, updatedAt: ago(60_000) }, fresh);
  await engine.tick();
  let pane = await engine.render('Pane');
  assert.ok(byKey(pane, `task-${sid}`));
  assert.ok(byKey(pane, `task-${fresh}`));
  assert.equal(byKey(pane, `task-${foreign}`), undefined);
  assert.match(paneText(await engine.render('AbovePrompt')), /1 more task/);
  assert.deepEqual(await footer(engine), ['[DiffTwice ×2 🙋]']);
  assert.equal((await engine.bash('git commit')).result, 'core reached');
  const context = (await engine.prompt('Progress?')).context.join('\n');
  assert.ok(context.includes(fresh) && !context.includes(sid) && !context.includes(foreign));
  assert.deepEqual([engine.sounds.length, engine.toasts.length], [0, 0]);

  await engine.press(pane, `task-${sid}`);
  pane = await engine.render('Pane');
  assert.ok(byKey(pane, 'esc-C1'));
  await engine.press(pane, 'pick-claude-C1');
  assert.ok(engine.submitted.at(-1).includes(sid));
  assert.ok(engine.submitted.at(-1).includes('C1: Claude is right'));

  for (const phase of ['done', 'discarded']) {
    write({ phase, updatedAt: old });
    await engine.tick();
    assert.equal(byKey(await engine.render('Pane'), `task-${sid}`), undefined, phase);
    assert.doesNotMatch((await footer(engine)).join(''), /×2|🙋/);
    write(dispute);
    await engine.tick();
    assert.ok(byKey(await engine.render('Pane'), `task-${sid}`));
  }
  // An old decision still occupies the band and footer when it is the only task left.
  write({ phase: 'done', updatedAt: old }, fresh);
  await engine.tick();
  assert.deepEqual(await footer(engine), ['[DiffTwice 🙋 your decision]']);
  assert.match(paneText(await engine.render('AbovePrompt')), /C1/);
});

await test('the status chip names every phase, with the timer or queue place when waiting', async () => {
  const { engine, sid, stateHome, write } = await languageEngine({ language: 'en' });
  const pending = { round: 1, startedAt: ago(65_000), queuedAt: ago(65_000) };
  write();
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
  for (const [phase, tones, words] of [
    ['starting', ['suggestion', 'subtle', 'inactive'], /start/i],
    ['awaiting-codex', ['suggestion'], /running.*1:0\d/i],
    ['queued', ['inactive', 'subtle'], /queue.*#?1\b/i],
    ['awaiting-author', ['suggestion'], /Claude/i],
    ['awaiting-review', ['suggestion'], /Claude/i],
    ['escalated', ['warning'], /decision/i],
    ['codex-failed', ['error'], /fail|did not/i],
    ['done', ['success'], /done|complete/i],
    ['finished', ['success'], /ready|finished|merge/i],
    ['discarded', ['inactive', 'subtle'], /closed/i],
  ]) {
    write({ phase, pending });
    await engine.tick();
    if (phase === 'discarded') await engine.press(await engine.render('Pane'), `task-${sid}`);
    const pane = await engine.render('Pane', { bodyColumns: 44 });
    const status = byKey(pane, 'status');
    assert.equal(status?.type, 'Text', phase);
    assert.equal(status.props.color, 'inverseText', phase);
    assert.ok(tones.includes(status.props.backgroundColor), phase);
    assert.match(status.children.join(''), /^ .+ $/, phase);
    assert.match(status.children.join(''), words, phase);
  }
});

await test('an ordinary author turn suggests continuing, a stop with an owner question does not', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  write({ decision: { action: 'continue', cause: 'stall', question: 'continue', issues: ['C1'] } });
  await engine.tick();
  assert.deepEqual(engine.suggested, []);
  write({ round: 2 });
  await engine.tick();
  assert.deepEqual(engine.suggested, ['continue DiffTwice']);
});

await test('each issue puts the buttons or receipt before the reason and the two positions', async () => {
  for (const rejectRich of [false, true]) {
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
    const ids = ['C1', 'C2'];
    const issues = Object.fromEntries(ids.map(id => [id, disputedIssue(id, { disputes: 2 })]));
    write({ ...escalation(...ids), issues });
    await engine.tick();
    const draw = () => engine.render('Pane', { bodyColumns: 76 });
    for (const sent of [false, true]) {
      const pane = await draw();
      for (const id of ids) {
        const card = paneText(byKey(pane, 'esc-' + id));
        const choice = sent ? 'Sent to Claude' : 'Codex is right[^]*Claude is right';
        assert.match(card, new RegExp(id + ' · High[^]*Disputed 2 times[^]*Issue ' + id + '[^]*' + choice
          + '[^]*disagreed twice[^]*Body of ' + id + '[^]*The caller checks'));
        if (!sent) await engine.press(await draw(), 'pick-codex-' + id);
      }
      if (!sent) await engine.press(await draw(), 'send-decisions');
    }
  }
});

await test('the round limit covers both disputes and precedes the remaining picks and hint', async () => {
  for (const rejectRich of [false, true]) {
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
    write({ phase: 'escalated', maxRounds: 1,
      decision: { action: 'escalate', cause: 'round-limit', issues: ['C1', 'C2'], reason: 'round limit 1 reached' },
      issues: { C1: disputedIssue('C1'), C2: disputedIssue('C2') } });
    await engine.tick();
    const pane = await engine.render('Pane');
    const limit = byKey(pane, 'round-limit');
    assert.equal(nodes(pane).filter(n => n.props.key === 'round-limit').length, 1);
    for (const id of ['C1', 'C2']) assert.equal(byKey(byKey(pane, 'esc-' + id), 'round-limit'), undefined);
    const text = paneText(pane);
    assert.ok(text.indexOf(paneText(byKey(pane, 'esc-C2'))) < text.indexOf(paneText(limit)), text);
    assert.match(text, /Round limit reached.*\nDecisions left: 2\nChanging the work needs one more round/);
  }
});

await test('the continuation card and runner warn about the same uncovered request checks in saved sessions', async () => {
  const narrowed = { status: 'narrowed', notes: 'Still missing JSON.' };
  const matches = { status: 'matches', notes: 'All exports work.' };
  const unclear = { status: 'unclear', notes: 'Which format?' };
  const noBrief = { status: 'no-brief', notes: 'No brief available.' };
  const missing = { notes: '(not reported)' };
  const claudeGap = { status: 'narrowed', notes: 'The date filter is missing.' };
  const ruling = { round: 1, notes: 'CSV is enough.' };
  const review = (...checks) => ({ kind: 'file', subject: { paths: ['a.js'] },
    rounds: checks.map((request_check, i) => ({ n: i + 1, verdict: 'revise', request_check })) });
  const build = { ...buildOf('scope'), rounds: [{ n: 1, verdict: 'revise', author: { request_check: narrowed }, request_check: unclear }] };
  const revisions = (...checks) => ({ ...build,
    rounds: checks.map((request_check, i) => ({ n: i + 1, verdict: 'revise', author: { request_check: matches }, request_check })) });
  for (const [fields, expected] of [
    [review(narrowed), [narrowed]], [review(unclear), [unclear]],
    [review(undefined), [missing]], [{ ...review(unclear), brief: undefined }, []],
    [review(narrowed, noBrief), [narrowed]], [review(narrowed, unclear), [narrowed]],
    [review(narrowed, matches), []], [{ ...review(narrowed), requestRuling: ruling }, []],
    [{ ...review(narrowed, noBrief), requestRuling: ruling }, []],
    [{ ...review(matches, narrowed), requestRuling: ruling, engine: 'agy' }, [narrowed]],
    [build, [narrowed, unclear]], [{ ...build, requestRuling: ruling }, []],
    [revisions(undefined), []], [revisions(claudeGap, undefined), [claudeGap]],
    [revisions(claudeGap, { status: 'unclear', notes: '(not reported)' }), [claudeGap]],
    [revisions(claudeGap, matches), []], [{ ...revisions(claudeGap, undefined), requestRuling: ruling }, []],
    [{ ...build, brief: undefined, rounds: [{ n: 1, verdict: 'revise' }] }, []],
    [{ ...build, rounds: [{ n: 1, verdict: 'revise', request_check: matches }] }, [missing]],
    [{ ...build, requestRuling: ruling, rounds: [...build.rounds, { n: 2, kind: 'post-approval', verdict: 'revise', request_check: unclear }] }, [unclear]],
  ]) {
    const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
    const round = fields.rounds.length;
    write({ phase: 'escalated', round, maxRounds: round, brief: 'brief.md', issues: {}, ...fields,
      decision: { action: 'escalate', question: 'continue', cause: 'revise', reason: 'Changes requested', issues: [] } });
    await engine.tick();
    const run = (...args) => twice(args, '', { DIFFTWICE_HOME: stateHome });
    const status = run('status', '--session', sid);
    assert.equal(status.code, 0, status.err);
    const question = status.out.split('### Continue')[1];
    const pane = await engine.render('Pane');
    const card = paneText(byKey(pane, 'continuation'));
    for (const text of [question, card]) {
      assert.equal(/End as is.*accepts/i.test(text), !!expected.length, text);
      for (const check of [narrowed, unclear, missing, claudeGap]) assert.equal(text.includes(check.notes), expected.includes(check), text);
      for (const check of expected) {
        const claude = fields.kind === 'build' && (check === unclear || check === claudeGap);
        const who = claude ? 'Claude' : fields.engine === 'agy' ? 'agy' : 'Codex';
        const source = fields.rounds.findLast(r => ((fields.kind === 'build' && !claude ? r.author : r)?.request_check ?? missing) === check);
        const line = text.split('\n').find(s => s.includes(check.notes));
        assert.ok(line.includes(who) && line.includes('round ' + source.n), line);
      }
    }
    if (fields.kind !== 'build') {
      const end = run('reply', '--session', sid, '--as-is');
      assert.equal(end.code, 0, end.err);
      const saved = JSON.parse(fs.readFileSync(path.join(stateHome, sid, 'state.json')));
      if (expected.length) assert.equal(saved.requestRuling.status, 'narrowed-accepted');
      else assert.deepEqual(saved.requestRuling, fields.requestRuling);
    }
  }
});

await test('a legacy stall with a new issue asks once and a receipt reaches every decision indicator', async () => {
  const { engine, sid, write } = await languageEngine({ language: 'en' });
  const C1 = issue('C1', 'open', 'high', { openedRound: 1, title: 'Request: Missing dates',
    author: { round: 2, action: 'fixed', note: 'src/report.js:15' } });
  const C3 = issue('C3', 'open', 'medium', { openedRound: 3, title: 'Names are missing' });
  const stalled = {
    phase: 'escalated', round: 3, updatedAt: ago(100),
    decision: { action: 'escalate', reason: 'Custom reason', cause: 'policy', issues: ['C1', 'C3'] },
    rounds: [1, 2, 3].map(n => ({ n, verdict: 'revise', open: 2, parked: 0,
      startedAt: ago((4 - n) * 60_000), finishedAt: ago((4 - n) * 60_000 - 59_999) })),
    issues: { C1, C2: issue('C2', 'resolved', 'low', { closedRound: 3 }), C3 },
  };
  write(stalled);
  await engine.tick();
  const pane = await engine.render('Pane');
  const card = paneText(byKey(pane, 'continuation'));
  assert.match(card, /Continue the review\?[\s\S]*Open now:[\s\S]*High · Missing dates[\s\S]*Medium · Names are missing/);
  assert.match(card, /3 more rounds\]?\nCodex will check[^\n]*\n\[?End as is\]?\nThe review will end[^\n]*\nOr tell Claude in your own words/);
  assert.doesNotMatch(card, /Request:|src\/report|—|is right|minute/);
  assert.ok(engine.toasts.some(t => /Continue the review\?/.test(t)));
  assert.match(paneText(await engine.render('AbovePrompt')), /Continue the review\?/);
  assert.match((await footer(engine)).join(''), /your decision/);
  assert.match((await engine.bash('git commit')).deny, /waiting for the owner/);
  write({ ...stalled, owner: 'other' });
  await engine.press(pane, 'more');
  write({ ...stalled, issues: { ...stalled.issues, C1: { ...C1, plain: 'Dates have changed.' } } });
  await engine.hotkey(pane, '2');
  assert.equal(engine.submitted.length, 0);
  write(stalled);
  await Promise.all([engine.hotkey(pane, '1'), engine.press(pane, 'as-is')]);
  await engine.hotkey(pane, '2');
  assert.equal(engine.submitted.length, 1);
  assert.ok(engine.submitted[0].endsWith(`Answer the open issues first, then run reply --session ${sid} --responses - --max-rounds 6`));
  assert.match(engine.toasts.at(-1), /Sent to Claude · 3 more rounds/);
  assert.match(paneText(await engine.render('AbovePrompt')), /Sent to Claude/);
  assert.match((await footer(engine)).join(''), /Sent to Claude/);
  assert.match((await engine.bash('git commit')).deny, /already sent the decision/);
  write({}, 'second');
  await engine.tick();
  assert.match(byKey(await engine.render('Pane'), `task-${sid}`).props.label, /Sent to Claude/);
});

await test('parked rulings at the limit grant no turn and the same round then offers continuation', async () => {
  const { engine, sid, write } = await languageEngine({ language: 'en' });
  const C1 = issue('C1', 'open', 'high', { parked: true, plain: 'People lose their files.',
    author: { round: 1, action: 'needs-user', plain: 'People asked to delete everything.', note: 'src/delete.js:9' },
    choices: { claude: { round: 1, text: 'Delete everything' } } });
  const C2 = issue('C2', 'open', 'medium', { author: { round: 1, action: 'fixed', note: 'Fixed.' } });
  const limit = { action: 'escalate', cause: 'round-limit', reason: 'round limit 1 reached' };
  write({ phase: 'escalated', maxRounds: 1, decision: { ...limit, question: 'parked', issues: ['C1'] }, issues: { C1, C2 } });
  await engine.tick();
  const pane = await engine.render('Pane');
  const sides = paneText(byKey(pane, 'esc-C1'));
  assert.match(sides, /Claude asks you to decide/);
  assert.match(sides, /People lose their files/);
  assert.match(sides, /People asked to delete everything/);
  assert.match(sides, /Fix the issue/);
  assert.match(sides, /Delete everything/);
  assert.doesNotMatch(sides, /src\/delete|Body of C1/);
  await engine.press(pane, 'pick-claude-C1');
  assert.match(engine.submitted[0], /reply --responses - without another round/);
  assert.doesNotMatch(engine.submitted[0], /--max-rounds/);
  const issues = { C1: { ...C1, status: 'withdrawn', parked: false, plain: '' }, C2 };
  write({ phase: 'escalated', maxRounds: 1, decision: { ...limit, question: 'continue', issues: ['C2'] }, issues });
  await engine.tick();
  const next = await engine.render('Pane');
  assert.match(paneText(byKey(next, 'continuation')), /Used 1 of 1.*Claude fixed everything Codex found/);
  assert.match(engine.toasts.at(-1), /Continue the review/);
  await engine.hotkey(pane, '1');
  await engine.hotkey(next, '2');
  assert.equal(engine.submitted.length, 2);
  assert.ok(engine.submitted[1].endsWith(`Run reply --session ${sid} --as-is`));
  write({ phase: 'done', maxRounds: 1, issues, decision: { action: 'done', cause: 'as-is',
    issues: ['C2'], unrechecked: ['C2'], reason: 'Owner ended the review as is.' } });
  await engine.tick();
  for (const text of [engine.toasts.at(-1), paneText(await engine.render('Pane')), paneText(await engine.render('AbovePrompt'))]) {
    assert.match(text, /Ended by your decision · 1 fix not rechecked \(C2\)/);
    assert.doesNotMatch(text, /still open/);
    assert.doesNotMatch(text, /reviewer approved/i);
  }
});

await test('fixes awaiting a check are introduced as what was wrong, not as problems that are still there', async () => {
  const headings = {
    en: 'Claude fixed these, but Codex has not checked them yet. What was wrong:',
    ru: 'Claude исправил, Codex ещё не проверил. Что было не так:',
    zh: 'Claude 已修复，但 Codex 尚未复查。原来的问题：',
  };
  for (const [language, heading] of Object.entries(headings)) {
    const { engine, write } = await languageEngine({ language });
    const C1 = issue('C1', 'open', 'critical', { plain: 'People can create money.', author: { round: 1, action: 'fixed', note: 'Fixed.' } });
    write({ phase: 'escalated', round: 1, maxRounds: 1, issues: { C1 },
      decision: { action: 'escalate', cause: 'round-limit', question: 'continue', reason: 'round limit 1 reached', issues: ['C1'] } });
    await engine.tick();
    const lines = paneText(byKey(await engine.render('Pane'), 'continuation')).split('\n');
    const at = lines.indexOf(heading);
    assert.ok(at > 0, `${language}: ${lines.join(' | ')}`);
    assert.match(lines[at + 1], /People can create money\./);
  }
});

for (const [language, why, two, three, five] of [
  ['en', 'Some fixes keep failing, and the number of open issues is not going down.',
    '2 fixes did not help', '3 fixes did not help', '5 fixes did not help'],
  ['ru', 'Исправления не помогают, и открытых замечаний не становится меньше.',
    '2 исправления не помогли', '3 исправления не помогли', '5 исправлений не помогли'],
  ['zh', '修复一直没有奏效，未解决的问题也没有减少。',
    '修复 2 次仍未解决', '修复 3 次仍未解决', '修复 5 次仍未解决'],
]) {
  await test(`${language}: a stall explains repeated failures and any continuation names unsuccessful fixes`, async () => {
    const { engine, write } = await languageEngine({ language });
    for (const [cause, mixed] of [['stall', false], ['stall', true], ['round-limit', false]]) {
      const issues = {
        C1: issue('C1', 'open', 'high', { failedFixes: 3 }),
        C2: issue('C2', 'open', 'high', { failedFixes: 2 }),
        C3: mixed ? disputedIssue('C3', { failedFixes: 5 }) : issue('C3', 'open', 'high', { failedFixes: 5 }),
        C4: issue('C4', 'open', 'high', { failedFixes: 1 }),
      };
      write({ round: 7, maxRounds: cause === 'stall' ? 10 : 7, phase: 'escalated', issues,
        decision: { action: 'escalate', question: 'continue', cause, issues: Object.keys(issues),
          stuck: cause === 'stall' ? ['C1', 'C3'] : undefined } });
      await engine.tick();
      const card = lines(byKey(await engine.render('Pane', { bodyColumns: 44 }), 'continuation'));
      assert.equal(card.includes(why), cause === 'stall', card.join('\n'));
      for (const [id, end] of [['C1', three], ['C2', two], ['C3', five], ['C4', 'Issue C4']]) {
        assert.ok(card.find(line => line.includes('Issue ' + id))?.endsWith(end), card.join('\n'));
      }
    }
  });
}

await test('a stall after an owner ruling or under a custom policy does not blame other fixes', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  for (const [stuck, failedFixes] of [[['C1'], 0], [['C1'], 2], [undefined, 3]]) {
    const C1 = issue('C1', 'resolved', 'high', { failedFixes: 0 });
    const C2 = issue('C2', 'open', 'high', { failedFixes });
    write({ phase: 'escalated', round: 5, issues: { C1, C2 },
      decision: { action: 'escalate', question: 'continue', cause: 'stall', issues: ['C2'], stuck } });
    await engine.tick();
    const card = paneText(byKey(await engine.render('Pane'), 'continuation'));
    assert.match(card, /No dispute. Claude keeps agreeing and fixing/);
    assert.doesNotMatch(card, /Some fixes keep failing/);
  }
});

await test('a legacy mixed stall names the disputed outcome and an empty revise asks only for another look', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const C1 = disputedIssue('C1', { plain: 'Names can be lost.',
    author: { round: 2, action: 'disputed', plain: 'People get a warning first.', note: 'src/form.js' } });
  const C2 = issue('C2', 'open', 'high', { plain: 'An export can fail.' });
  const decision = { action: 'escalate', cause: 'stall', reason: 'Custom text', issues: ['C1', 'C2'] };
  write({ phase: 'escalated', round: 3, decision, issues: { C1, C2 } });
  await engine.tick();
  const card = async () => paneText(byKey(await engine.render('Pane'), 'continuation'));
  assert.match(await card(), /two rounds in a row[\s\S]*An export can fail[\s\S]*Claude disagrees:\n[^\n]*Names can be lost. · Claude: People get a warning first/);
  assert.doesNotMatch(await card(), /No dispute|src\/form/);
  write({ phase: 'escalated', round: 3, decision: { ...decision, issues: ['C2'] }, issues: { C2 } });
  await engine.tick();
  assert.match(await card(), /No dispute. Claude keeps agreeing and fixing/);
  write({ phase: 'escalated', issues: {}, decision: { ...decision, cause: 'revise', issues: [] } });
  await engine.tick();
  assert.match(await card(), /Codex did not approve[\s\S]*Codex will take another look/);
  assert.doesNotMatch(await card(), /fixes|—/);
});

await test('a build that runs out of rounds never says that the findings are fixed', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const C1 = issue('C1', 'open', 'high', { plain: 'Reports lose dates.', author: { round: 2, action: 'fixed', note: 'Edited.' } });
  const C2 = issue('C2', 'open', 'medium', { parked: true, plain: 'Two formats differ.',
    author: { round: 1, action: 'needs-user', plain: 'Both formats are in use.', note: 'See the spec.' } });
  const state = { ...buildOf('limit'), phase: 'escalated', round: 2, maxRounds: 2, issues: { C1, C2 },
    rounds: [1, 2].map(n => ({ n, verdict: 'revise', open: 1, parked: 1 })),
    decision: { action: 'escalate', cause: 'round-limit', question: 'continue', reason: 'round limit 2 reached', issues: ['C1', 'C2'] } };
  write(state);
  await engine.tick();
  const card = paneText(byKey(await engine.render('Pane'), 'continuation'));
  assert.match(card, /No rounds left\. Used 2 of 2\.\nThese issues will remain if you finish now:\n[^\n]*Reports lose dates/);
  assert.match(card, /Codex asks you to decide\.\n[^\n]*Two formats differ\. · Codex: Both formats are in use/);
  assert.doesNotMatch(card, /No dispute|fixed everything|disagrees/);
  write({ ...state, round: 3, issues: { C1 }, rounds: [...state.rounds, { n: 3, kind: 'post-approval', verdict: 'revise', open: 1 }],
    decision: { ...state.decision, issues: ['C1'] } });
  await engine.tick();
  const updated = await engine.render('Pane');
  assert.match(paneText(byKey(updated, 'continuation')), /Used 2 of 2/);
  assert.doesNotMatch(paneText(updated), /3 of 2/);
});

await test('a parked decision keeps its receipt while Claude records another one', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const parked = (id) => issue(id, 'open', 'high', { parked: true, plain: `People lose ${id}.`,
    author: { round: 1, action: 'needs-user', plain: 'People asked for it.', note: 'See the spec.' },
    choices: { codex: { round: 1, text: `Fix ${id}` }, claude: { round: 1, text: `Keep ${id}` } } });
  const decision = { action: 'escalate', cause: 'round-limit', question: 'parked', reason: 'round limit 1 reached', issues: ['C1', 'C2'] };
  write({ phase: 'escalated', maxRounds: 1, decision, issues: { C1: parked('C1'), C2: parked('C2') } });
  await engine.tick();
  const pane = await engine.render('Pane');
  await engine.press(pane, 'pick-codex-C1');
  await engine.press(await engine.render('Pane'), 'pick-claude-C2');
  assert.equal(engine.submitted.length, 2);
  const C1 = { ...parked('C1'), parked: false, author: { round: 1, action: 'fixed', note: 'Fixed.' } };
  write({ phase: 'escalated', maxRounds: 1, updatedAt: ago(10), decision: { ...decision, issues: ['C2'] }, issues: { C1, C2: parked('C2') } });
  await engine.tick();
  const later = await engine.render('Pane');
  assert.equal(byKey(later, 'pick-codex-C2'), undefined);
  assert.match(paneText(byKey(later, 'esc-C2')), /Sent to Claude · Claude · Keep C2/);
  await engine.press(pane, 'pick-codex-C2');
  assert.equal(engine.submitted.length, 2);
  write({ phase: 'escalated', maxRounds: 1, updatedAt: ago(5), decision: { ...decision, issues: ['C3'] }, issues: { C1, C3: parked('C3') } });
  await engine.tick();
  assert.match(engine.toasts.at(-1), /your decision.*C3/);
  assert.ok(byKey(await engine.render('Pane'), 'pick-codex-C3'));
});

await test('a review the owner ended speaks of neither approval nor a new failure', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const check = { command: 'node repro.mjs', event: { command: 'node repro.mjs', exit_code: 1 }, outcome: 'failed',
    confirmation: 'confirmed', issue: 'C1', note: 'The total is wrong' };
  write({ phase: 'done', maxRounds: 1, issues: { C1: issue('C1', 'open', 'high', { author: { round: 1, action: 'fixed', note: 'Fixed.' } }) },
    decision: { action: 'done', cause: 'as-is', issues: ['C1'], unrechecked: ['C1'], reason: 'Owner ended the review as is.' },
    rounds: [{ n: 1, verdict: 'revise', open: 1, parked: 0, turnChanges: [{ path: 'a.js', change: 'changed' }],
      verification: { label: 'executed', checks: [check], gaps: [] } }] });
  await engine.tick();
  const texts = [paneText(await engine.render('Pane')), paneText(await engine.render('AbovePrompt')), engine.toasts.at(-1)];
  for (const text of texts) {
    assert.match(text, /Ended by your decision · 1 fix not rechecked/);
    assert.doesNotMatch(text, /[Aa]pprov|check failed|failed check/);
  }
  assert.match(texts[0], /reproduced a bug in 1 check/);
  const widget = await engine.render('Pane', { placement: 'widget', bodyColumns: 44 });
  assert.match(paneText(widget), /Code review/i);
  assert.equal(byKey(widget, 'status').props.backgroundColor, 'inactive');
});

await test('a build deadlock explains both positions before the evidence and keeps a lone outcome', async () => {
  const { engine, sid, write } = await languageEngine({ language: 'en' });
  const C1 = issue('C1', 'open', 'high', {
    plain: 'Changing a name will lose past orders.', body: 'src/orders.ts:7', disputes: 2,
    author: { round: 3, action: 'disputed', plain: 'Your order history follows your account.', note: 'src/account.ts:9' },
    choices: { claude: { round: 3, text: 'Keep both names' } },
  });
  write({ ...buildOf('decision'), phase: 'escalated', round: 3, issues: { C1 },
    rounds: [1, 2, 3].map(n => ({ n, verdict: 'revise', open: 1, parked: 0 })),
    decision: { action: 'escalate', cause: 'deadlock', reason: 'Custom text', issues: ['C1'] } });
  await engine.tick();
  const pane = await engine.render('Pane');
  const card = paneText(byKey(pane, 'esc-C1'));
  assert.match(card, /Claude and Codex have disagreed twice/);
  assert.match(card, /Codex\nYour order history follows your account/);
  assert.match(card, /Claude\nChanging a name will lose past orders/);
  assert.doesNotMatch(card, /src\//);
  assert.match(card, /Leave as is/);
  assert.match(card, /Keep both names/);
  await engine.press(pane, `fold-${sid}:C1`);
  const row = paneText(byKey(await engine.render('Pane'), 'issue-C1'));
  assert.match(row, /Changing a name[\s\S]*Your order history[\s\S]*src\/orders[\s\S]*src\/account/);
});

await test('one disputed issue accepts one ruling per escalation, by button or hotkey', async () => {
  const { engine, sid, write } = await languageEngine({ language: 'en' });
  const c1 = issue('C1', 'open', 'high', { disputes: 2, author: { action: 'disputed', note: 'Guarded by the caller' } });
  write({ ...escalation('C1'), issues: { C1: c1 } });
  await engine.tick();
  const single = byKey(await engine.render('Pane'), 'esc-C1');
  for (const text of ['C1', 'High', 'Issue C1', 'Body of C1', 'Guarded by the caller']) {
    assert.ok(paneText(single).includes(text), text);
  }
  assert.match(paneText(single), /disput.*2/i);
  for (const [name, color] of [['Codex', 'suggestion'], ['Claude', 'claude']]) {
    assert.ok(nodes(single).some((n) => n.type === 'Text' && n.props.color === color && paneText(n).includes(name)), name);
  }
  let round = 0;
  let previousPane;
  for (const [side, name, digit] of [['codex', 'Codex', '1'], ['claude', 'Claude', '2']]) {
    for (const byHotkey of [false, true]) {
      write({ ...escalation('C1'), issues: { C1: c1 }, round: ++round });
      await engine.tick();
      const pane = await engine.render('Pane');
      if (previousPane) {
        const before = engine.submitted.length;
        await engine.hotkey(previousPane, '1');
        assert.equal(engine.submitted.length, before, 'a stale hotkey cannot answer a later escalation');
      }
      previousPane = pane;
      const card = byKey(pane, 'esc-C1');
      assert.equal(card?.props.borderColor, 'warning');
      assert.equal(byKey(card, `pick-${side}-C1`)?.props.hotkey, digit);
      assert.equal(byKey(pane, 'send-decisions'), undefined);
      const before = engine.submitted.length;
      const toasted = engine.toasts.length;
      // Other clicks can arrive before the first prompt.submit finishes, even on a different hotkey.
      const firstPress = byHotkey ? engine.hotkey(pane, digit) : engine.press(pane, `pick-${side}-C1`);
      await Promise.all([firstPress, engine.hotkey(pane, digit === '1' ? '2' : '1')]);
      assert.equal(engine.submitted.length, before + 1);
      assert.ok(engine.submitted.at(-1).startsWith(`difftwice ${sid}: my decisions`));
      assert.ok(engine.submitted.at(-1).includes(`C1: ${name} is right`));
      // The old pane may still have queued click and key events after the submit has completed.
      await engine.press(pane, `pick-${side}-C1`);
      await engine.hotkey(pane, digit === '1' ? '2' : '1');
      assert.equal(engine.submitted.length, before + 1);
      assert.deepEqual(engine.toasts.slice(toasted), ['Decisions sent to Claude']);
      const sent = byKey(await engine.render('Pane'), 'esc-C1');
      assert.ok(lines(sent).includes(`Sent to Claude: ${name} is right`));
      assert.ok(!nodes(sent).some((n) => n.type === 'Button' || n.props.hotkey));
    }
  }
  write({ phase: 'awaiting-author', round });
  await engine.tick();
  await engine.hotkey(previousPane, '2');
  assert.equal(engine.submitted.length, 4, 'leaving escalation retires its callbacks');
  write({ ...escalation('C1'), round });
  await engine.tick();
  assert.ok(byKey(await engine.render('Pane'), 'pick-codex-C1'), 'a fresh escalation after a phase change is actionable in the same round');
});

await test('a batch sends its choices once and shows the ruling on each card', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  write(escalation('C1', 'C2'));
  await engine.tick();
  const before = engine.submitted.length;
  for (const [count, key] of [[0, 'pick-claude-C1'], [1, 'pick-codex-C2']]) {
    const pane = await engine.render('Pane');
    assert.ok(byKey(pane, 'send-decisions').props.label.includes(`${count}/2`));
    assert.equal(byKey(pane, key).props.hotkey, undefined);
    await engine.press(pane, key);
    assert.equal(engine.submitted.length, before);
  }
  let pane = await engine.render('Pane');
  assert.equal(byKey(pane, 'send-decisions').props.variant, 'primary');
  assert.match(byKey(pane, 'send-decisions').props.label, /2\/2/);
  await engine.press(pane, 'send-decisions');
  assert.equal(engine.submitted.length, before + 1);
  assert.match(engine.submitted.at(-1), /C1: Claude is right[\s\S]*C2: Codex is right/);
  await engine.press(pane, 'pick-codex-C1');
  await engine.press(pane, 'send-decisions');
  assert.equal(engine.submitted.length, before + 1);
  pane = await engine.render('Pane');
  assert.equal(byKey(pane, 'send-decisions'), undefined);
  for (const [id, name] of [['C1', 'Claude'], ['C2', 'Codex']]) {
    const card = byKey(pane, `esc-${id}`);
    assert.ok(lines(card).includes(`Sent to Claude: ${name} is right`));
    assert.ok(!nodes(card).some((node) => node.type === 'Button'));
  }
  write({ ...escalation('C1'), owner: 'another-session', round: 2 });
  await engine.tick();
  pane = await engine.render('Pane');
  assert.ok(byKey(pane, 'esc-C1'));
  assert.ok(!nodes(byKey(pane, 'esc-C1')).some((node) => node.type === 'Button'));
});

await test('the band, footer and Claude note follow the outstanding decisions, including partial replies', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const note = async () => (await engine.prompt('Status?')).context.join('');
  const press = async key => engine.press(await engine.render('Pane'), key);
  write(escalation('C1', 'C2'));
  assert.match(await note(), /waiting for the owner’s decision/);
  await press('pick-codex-C1');
  await press('send-decisions');
  const partial = await engine.render('AbovePrompt');
  assert.doesNotMatch(paneText(partial), /C1/);
  assert.ok(nodes(partial).some(n => n.props.color === 'warning' && paneText(n).includes('C2')));
  assert.match((await footer(engine)).join(''), /🙋 your decision/);
  await press('pick-claude-C2');
  await press('send-decisions');
  const sent = await engine.render('AbovePrompt');
  assert.ok(nodes(sent).some(n => n.props.color === 'success' && paneText(n).includes('Sent to Claude · DiffTwice')));
  assert.match((await footer(engine)).join(''), /DiffTwice · Sent to Claude/);
  assert.match(await note(), /the owner has already sent the decision/);
  write({}, 'second');
  await engine.tick();
  const both = (await footer(engine)).join('');
  assert.match(both, /DiffTwice ×2/);
  assert.doesNotMatch(both, /🙋/);
  write(escalation('C1'), 'second');
  const tasks = await note();
  assert.match(tasks, /the owner has already sent the decision/);
  assert.match(tasks, /waiting for the owner’s decision/);
  assert.doesNotMatch(tasks, /your decision/);
  assert.match((await footer(engine)).join(''), /DiffTwice ×2 🙋/);
});

await test('the plain demo lists actual tasks with their decision receipts', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich: true });
  write(escalation('C1'));
  await engine.tick();
  await engine.press(await engine.render('Pane'), 'pick-codex-C1');
  await engine.command('difftwice', 'demo');
  assert.match(byKey(await engine.render('Pane'), `task-${sid}`).props.label, /Sent to Claude/);
});

await test('partial decisions survive switching tasks and reloading the module; only unanswered issues can still be sent', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  const other = '20991231-123457-abcd';
  write(escalation('C1', 'C2'));
  write(escalation('C1'), other);
  await engine.tick();
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  const firstPane = await engine.render('Pane');
  await engine.press(firstPane, 'pick-codex-C1');
  await engine.press(await engine.render('Pane'), 'send-decisions');
  assert.equal(engine.submitted.length, 1);
  assert.match(engine.submitted[0], /C1: Codex is right/);
  assert.doesNotMatch(engine.submitted[0], /C2:/);
  const partialWidget = paneText(await engine.render('Pane', { placement: 'widget' }));
  assert.match(partialWidget, /Needs your decision: C2/);
  assert.doesNotMatch(partialWidget, /C1/);

  await engine.press(await engine.render('Pane'), `task-${other}`);
  const secondPane = await engine.render('Pane');
  assert.ok(byKey(secondPane, 'pick-claude-C1'), 'same round and issue id, different task');
  await engine.press(secondPane, 'pick-claude-C1');
  assert.equal(engine.submitted.length, 2);
  assert.ok(engine.submitted[1].includes(other));
  assert.match(engine.submitted[1], /C1: Claude is right/);
  const sentWidget = await engine.render('Pane', { placement: 'widget' });
  assert.equal(byKey(sentWidget, 'status').props.backgroundColor, 'success');
  assert.match(paneText(sentWidget), /C1.*Claude/);
  assert.doesNotMatch(paneText(sentWidget), /decision needed|needs your decision/i);

  const reloaded = await boot(compiled, { options: { language: 'en' }, cwd: repo, initialState: engine.atoms,
    env: { HOME: os.homedir(), DIFFTWICE_HOME: stateHome, CODEX_HOME: baseEnv.CODEX_HOME } });
  await reloaded.press(await reloaded.render('Pane'), `task-${sid}`);
  let pane = await reloaded.render('Pane');
  const first = byKey(pane, 'esc-C1');
  assert.ok(lines(first).includes('Sent to Claude: Codex is right'));
  assert.equal(byKey(first, 'pick-claude-C1'), undefined);
  await reloaded.press(pane, 'pick-claude-C2');
  pane = await reloaded.render('Pane');
  await reloaded.press(pane, 'send-decisions');
  assert.equal(reloaded.submitted.length, 1);
  assert.match(reloaded.submitted[0], /C2: Claude is right/);
  assert.doesNotMatch(reloaded.submitted[0], /C1:/);
});

await test('rename: an open window keeps its tasks, its picks and what it already sent', async () => {
  const { engine, sid, write, stateHome } = await languageEngine({ language: 'en' });
  write(escalation('C1', 'C2'));
  await engine.tick();
  await engine.reset('after-clear', 'clear'); // the task now belongs to an earlier session of the same window
  await engine.press(await engine.render('Pane'), 'pick-codex-C1');
  // What /reload-plugins finds: the values under the old plugin name, whichever event reaches the new module first.
  const reload = (beforeStart, unread) => {
    const initialState = new Map([...structuredClone(engine.atoms)].map(([key, value]) => [key.replace(/^difftwice:/, 'agent-duet:'), value]));
    if (unread) failAtomOnce(initialState, unread, 'agent-duet');
    return boot(compiled, { options: { language: 'en' }, cwd: repo, sessionId: 'after-clear', beforeStart, initialState,
      env: { HOME: os.homedir(), DIFFTWICE_HOME: stateHome, CODEX_HOME: baseEnv.CODEX_HOME } });
  };
  const early = [undefined, async (api) => { await api.prompt('notice', 'task-notification'); }];
  for (const [beforeStart, unread] of [...early.map((event) => [event]), [undefined, 'escalations']]) {
    const fresh = await reload(beforeStart, unread);
    assert.equal(fresh.atoms.get('difftwice:view')?.isMine, true, 'the task is still this window\'s');
    const pane = await fresh.render('Pane');
    assert.match(lines(byKey(pane, 'send-decisions')).join(''), /1\/2/);
    assert.ok(byKey(pane, 'pick-claude-C2'));
  }
  await engine.press(await engine.render('Pane'), 'send-decisions');
  assert.match(engine.submitted.at(-1), /C1: Codex is right/);
  for (const beforeStart of early) {
    const pane = await (await reload(beforeStart)).render('Pane');
    assert.equal(byKey(pane, 'pick-codex-C1'), undefined, 'a decision already sent is not offered again');
    assert.ok(byKey(pane, 'pick-codex-C2'));
  }
});

await test('under another command name, only our hints change: folders, titles and decisions keep their /difftwice', async () => {
  for (const language of ['en', 'ru', 'zh']) {
    const cwd = path.join(tmp, `Проекты ${language}`, 'difftwice');
    fs.mkdirSync(cwd, { recursive: true });
    const said = [];
    for (const taken of [[], ['difftwice']]) {
      const { engine, write } = await languageEngine({ language }, {}, undefined, { taken });
      write({ ...escalation('C1'), cwd, issues: { C1: disputedIssue('C1', { title: 'Document /difftwice demo' }) } });
      engine.setCwd(cwd);
      await engine.tick();
      const command = engine.commands[0];
      said.push([(await engine.bash('git commit -m x')).deny, (await engine.command(command, 'close')).text, paneText(await engine.render('Pane'))]);
      assert.ok(said.at(-1)[0].includes(`/${command} `) && said.at(-1)[0].includes(cwd), said.at(-1)[0]);
      assert.match(said.at(-1)[2], /Document \/difftwice demo/);
    }
    // Word for word the same, spaces between sentences included, but for the command.
    assert.deepEqual(said[1].map((text) => text.replaceAll('/difftwice-pane', '/difftwice')), said[0], language);
  }
  const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, { taken: ['difftwice'] });
  const choice = 'Keep /difftwice in the text';
  write({ ...escalation('C1'), issues: { C1: disputedIssue('C1', { choices: { codex: { text: 'Print the new name' }, claude: { text: choice } } }) } });
  await engine.tick();
  await engine.press(await engine.render('Pane'), 'pick-claude-C1');
  assert.ok(engine.submitted.at(-1).includes(`“${choice}”`), engine.submitted.at(-1));
});

await test('Details folds the session, policy, score and round history, even with score off in legacy preferences', async () => {
  const { engine, sid, stateHome, write } = await languageEngine({ language: 'en' }, {}, undefined, {
    store: new Map([['prefs', { score: false }]]),
  });
  write({ issues: { C1: issue('C1', 'resolved', 'medium', { history: [{ by: 'claude', action: 'fixed' }] }) } });
  const report = path.join(stateHome, sid, 'report.md');
  fs.writeFileSync(report, '# Round 1');
  await engine.tick();
  let pane = await engine.render('Pane');
  assert.match(byKey(pane, 'details').props.label, /Details.*1 round.*0:10/i);
  assert.ok(!paneText(pane).includes(sid));
  assert.doesNotMatch(paneText(pane), /Open issues remain|Open by round|Claude: fixed|r1 ·/i);
  await engine.press(pane, 'details');
  pane = await engine.render('Pane');
  for (const text of [sid, report, 'Model:', 'Open issues remain', 'Claude: fixed 1', 'Open by round', 'r1 ·']) {
    assert.ok(paneText(pane).includes(text), text);
  }
  await engine.press(pane, 'settings');
  pane = await engine.render('Pane');
  assert.equal(byKey(pane, 'pref-score'), undefined);
  assert.match(paneText(pane), /Claude: fixed 1/);
  assert.match(paneText(pane), /r1 ·.*revise/);
  await engine.press(pane, 'details');
  assert.ok(!paneText(await engine.render('Pane')).includes(sid));
});

for (const hasProgress of [true, false]) {
  await test(`a surface ${hasProgress ? 'with' : 'without'} Progress shows live work and closure without empty blocks`, async () => {
    const { engine, sid, stateHome, write } = await languageEngine({ language: 'en' }, {}, undefined, { hasProgress });
    write({ phase: 'awaiting-codex', round: 0, rounds: [], issues: {}, decision: null, pending: { round: 1, startedAt: ago(5000) } });
    fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
    await engine.tick();
    let pane = await engine.render('Pane');
    const now = byKey(pane, 'now');
    assert.equal(now?.props.borderStyle, 'round');
    const running = nodes(now).find((n) => n.type === 'Progress');
    if (hasProgress) {
      assert.match(running?.props.valueText ?? '', /think/i);
      assert.equal(running.props.value, undefined);
    } else {
      assert.equal(running, undefined);
      assert.match(paneText(now), /think/i);
    }
    await engine.press(pane, 'details');
    pane = await engine.render('Pane');
    assert.doesNotMatch(paneText(pane), /\bIssues\b|\bScore\b|0 open|fixed 0|conceded: 0/i);
    const issues = { C1: issue('C1', 'resolved'), C2: issue('C2', 'open', 'low') };
    write({ issues });
    await engine.tick();
    pane = await engine.render('Pane');
    const board = byKey(pane, 'issues');
    const bar = nodes(board).find((n) => n.type === 'Progress');
    assert.equal(lines(board).filter((line) => line === 'Issues').length, 1);
    assert.doesNotMatch(paneText(board), /\d+ (?:open|closed|deferred)\b/i);
    const lowChip = nodes(byKey(board, 'issue-C2')).find((n) => n.type === 'Text' && paneText(n).trim() === 'Low');
    assert.equal(lowChip?.props.backgroundColor, 'inactive');
    assert.equal(lowChip?.props.color, 'inverseText');
    if (hasProgress) {
      assert.equal(bar.props.value / (bar.props.max ?? 1), 0.5);
      assert.equal(bar.props.label, 'Closed');
      assert.equal(bar.props.valueText, '1 of 2');
    } else {
      assert.equal(bar, undefined);
      assert.match(paneText(board), /▰+▱+ Closed · 1 of 2/);
    }
    write({ issues: { ...issues, C2: { ...issues.C2, parked: true } } });
    await engine.tick();
    assert.ok(lines(byKey(await engine.render('Pane'), 'issues')).includes('1 deferred'));
  });
}

await test('the failure card explains retry and Dismiss; check problems and read-only paths share one warning card', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  write({ phase: 'codex-failed', pending: { round: 1, error: 'Delegate disconnected during review' } });
  await engine.tick();
  const failure = byKey(await engine.render('Pane'), 'failure');
  assert.equal(failure?.props.borderColor, 'error');
  assert.match(paneText(failure), /round did not complete/i);
  assert.match(paneText(failure), /Delegate disconnected during review/);
  assert.match(paneText(failure), /retry/i);
  const statusRow = nodes(failure).find((node) => node.children.includes(byKey(failure, 'status')));
  assert.ok(statusRow?.children.includes(byKey(failure, 'dismiss')), 'Dismiss stays beside the status in the failure card');
  write({ phase: 'done', readOnlyViolations: [{ path: 'unexpected.js', change: 'added', round: 1 }],
    rounds: [{ n: 1, verification: { label: 'partial', checks: [
      { command: 'build', outcome: 'failed', confirmation: 'confirmed' },
      { command: 'unit', outcome: 'passed', confirmation: 'unconfirmed' },
      { command: 'smoke', outcome: 'passed', confirmation: 'contradicted' },
    ], gaps: ['Browser coverage'] } }] });
  await engine.tick();
  const pane = await engine.render('Pane');
  const warning = byKey(pane, 'needs-a-look');
  assert.equal(warning?.props.borderColor, 'warning');
  assert.match(paneText(warning), /unexpected.js/);
  assert.equal(paneText(byKey(warning, 'verification-summary')),
    'The command log does not confirm 1 check · The command log contradicts 1 reported result · 2 checks failed');
  assert.deepEqual(lines(byKey(warning, 'check-0')), ['build', 'failed']);
  assert.deepEqual(lines(byKey(warning, 'check-1')), ['unit', 'unconfirmed']);
  assert.deepEqual(lines(byKey(warning, 'check-2')), ['smoke', 'contradicted']);
  assert.equal(byKey(warning, 'fold-checks'), undefined);
  const note = nodes(pane).find((n) => n.type === 'Text' && paneText(n).includes('Browser coverage'));
  assert.ok(note?.props.dimColor || ['subtle', 'inactive'].includes(note?.props.color));
});

for (const rejectRich of [true, 'validation']) {
  await test(`the plain fallback preserves the decision and failure after ${rejectRich === true ? 'constructor' : 'validation'} rejection`, async () => {
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
    write(escalation('C1'));
    await engine.tick();
    let pane = await engine.render('Pane');
    assert.match(paneText(pane), /Code review/i);
    assert.match(paneText(pane), /decision/i);
    assert.match(paneText(pane), /Issue C1/);
    assert.ok(lines(pane).includes('Or tell Claude in your own words'));
    assert.ok(!nodes(pane).some((n) => n.props.borderStyle || n.props.backgroundColor));
    await engine.press(pane, 'pick-claude-C1');
    assert.match(engine.submitted.at(-1), /C1: Claude is right/);
    await engine.press(pane, 'pick-codex-C1');
    assert.equal(engine.submitted.length, 1);
    pane = await engine.render('Pane');
    assert.ok(lines(pane).includes('Sent to Claude: Claude is right'));
    assert.ok(!lines(pane).includes('Or tell Claude in your own words'));
    assert.equal(byKey(pane, 'pick-codex-C1'), undefined);
    assert.equal(byKey(pane, 'pick-claude-C1'), undefined);
    write({ phase: 'codex-failed', pending: { round: 1, error: 'Network disappeared' } });
    await engine.tick();
    pane = await engine.render('Pane');
    assert.match(paneText(pane), /Network disappeared/);
    write({ phase: 'done', rounds: [{ n: 1, verdict: 'approve', verification: { label: 'executed', gaps: [],
      checks: [{ command: 'npm test', outcome: 'failed', confirmation: 'confirmed', note: '' }] } }] });
    await engine.tick();
    for (const placement of ['dock', 'widget']) {
      const fallback = await engine.render('Pane', { placement });
      assert.ok(nodes(fallback).some((n) => n.props.color === 'warning' && paneText(n) === failedDone.en.code));
    }
  });
}

await test('the minimized desktop pane gives the task and one next step', async () => {
  const { engine, sid, stateHome, write } = await languageEngine({ language: 'en' });
  write();
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
  for (const [state, color, next] of [
    [{ phase: 'awaiting-codex', pending: { round: 1, startedAt: ago(5000) } }, 'suggestion', /think/i],
    [escalation('C2'), 'warning', /decision.*C2/i],
    [{ phase: 'done' }, 'success', /done|complete/i],
  ]) {
    write(state);
    await engine.tick();
    const pane = await engine.render('Pane', { placement: 'widget', bodyColumns: 44 });
    assert.match(paneText(pane), /Code review/i);
    assert.match(paneText(pane), next);
    assert.equal(byKey(pane, 'status')?.props.backgroundColor, color);
    assert.ok(!nodes(pane).some((n) => n.type === 'Button' || n.props.borderStyle));
    assert.ok(lines(pane).length <= 3, 'title and chip share one row, with at most one more line');
  }
});

await test('an empty pane gives example commands, lookup location, settings and a readable ledger error', async () => {
  const { engine, sid, stateHome } = await languageEngine({ language: 'en' });
  fs.mkdirSync(path.join(stateHome, sid));
  fs.writeFileSync(path.join(stateHome, sid, 'state.json'), '{');
  await engine.tick();
  const pane = await engine.render('Pane');
  const examples = nodes(pane).filter((n) => n.type === 'Code' || (n.type === 'Text' && n.props.mono));
  const commands = examples.map((n) => n.props.source ?? paneText(n)).join('\n');
  assert.ok((commands.match(/\/difftwice:run\b/g) ?? []).length >= 2, commands);
  const looking = nodes(pane).find((n) => n.type === 'Text' && paneText(n).includes(stateHome));
  assert.ok(looking?.props.dimColor || ['subtle', 'inactive'].includes(looking?.props.color));
  assert.match(paneText(pane), /Settings/i);
  assert.ok(nodes(pane).some((n) => n.props.color === 'error' && paneText(n).includes(sid)));
});

for (const source of ['clear', 'fork', undefined]) {
  await test(`a ${source ?? 'managed'} reset restores decisions, waiting reviews, settings and the window's ids`, async () => {
    const prefs = { band: true, toasts: false, sound: true };
    const store = new Map([['prefs', prefs]]);
    const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, { store });
    write({}, 'waiting');
    write(escalation('C1'));
    await engine.tick();
    await engine.press(await engine.render('Pane'), `task-${sid}`);
    assert.ok((await engine.stop()).block?.includes('waiting'));
    const sounds = engine.sounds.length;
    await engine.reset('new-id', source);
    await engine.tick();
    const atom = name => engine.atoms.get(`difftwice:${name}`);
    assert.equal(atom('diag').root, stateHome);
    assert.equal(atom('list').length, 2);
    assert.equal(atom('focus'), sid);
    assert.deepEqual(atom('prefs'), prefs);
    assert.ok(byKey(await engine.render('Pane'), 'pick-codex-C1'));
    assert.notEqual(await engine.render('AbovePrompt'), BELOW);
    assert.match(paneText(await engine.render('SessionMode')), /×2/);
    assert.equal(engine.sounds.length, sounds, 'a reset does not replay a decision');
    assert.equal(fs.readFileSync(path.join(stateHome, '.pane-languages', 'new-id'), 'utf8'), 'en');
    await engine.command('difftwice', 'band off');
    assert.deepEqual(store.get('prefs'), { ...prefs, band: false });
    assert.equal((await engine.stop()).block, undefined, 'an earlier conversation cannot pull Claude back');
    assert.ok((await engine.prompt('Continue')).context.join('').includes('waiting'));
    await engine.press(await engine.render('Pane'), 'pick-codex-C1');
    assert.ok(engine.submitted.at(-1).includes(sid));
    await engine.press(await engine.render('Pane'), 'task-waiting');
    const reloaded = await boot(compiled, { options: { language: 'en' }, env: { DIFFTWICE_HOME: stateHome },
      cwd: repo, initialState: engine.atoms, sessionId: 'new-id', store });
    assert.ok(paneText(await openDetails(reloaded)).includes('waiting'));
    assert.ok((await reloaded.prompt('Continue')).context.join('').includes(sid));
    await reloaded.bash(`${RUNNER} reply --session waiting`);
    write({ owner: 'new-id' }, 'waiting');
    assert.ok((await reloaded.stop()).block?.includes('waiting'));
  });
}

await test('a reset without an event restores settings before a toggle and preserves hidden failures', async () => {
  const prefs = { band: false, toasts: false, sound: false };
  const store = new Map([['prefs', prefs]]);
  const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, { store });
  write({ ...buildOf('hidden'), phase: 'codex-failed', pending: { startedAt: ago(5000), error: 'failed' } });
  await engine.tick();
  await engine.reset('next');
  await engine.command('difftwice', 'sound on');
  assert.deepEqual(store.get('prefs'), { ...prefs, sound: true });
  await engine.tick();
  await engine.press(await engine.render('Pane'), 'hide');
  await engine.reset('last', 'clear');
  await engine.tick();
  assert.ok(engine.atoms.get('difftwice:hiddenFailures')[sid]);
  assert.equal(byKey(await engine.render('Pane'), 'hide'), undefined);
  assert.ok((await engine.prompt('Retry')).context.join('').includes(sid));
});

function failAtomOnce(atoms, key, plugin = 'difftwice') {
  const has = atoms.has.bind(atoms);
  atoms.has = name => {
    if (name !== `${plugin}:${key}`) return has(name);
    delete atoms.has;
    throw new Error(`${key} unavailable`);
  };
}

await test('events before and during session.start restore a hot reload before writing any window state', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  write({ ...buildOf('hidden'), phase: 'codex-failed', pending: { error: 'failed' } }, 'hidden');
  await engine.tick();
  await engine.press(await engine.render('Pane'), 'hide');
  write({}, 'waiting');
  write(escalation('C1'));
  await engine.tick();
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  await engine.reset('B', 'clear');
  const snapshot = engine.atoms;
  const events = [
    api => api.turnStart({ turnId: 'early' }), api => api.bash(`${RUNNER} reply --session waiting`),
    api => api.prompt('notice', 'task-notification'), api => api.stop(),
    api => api.prompt('hello'), api => api.command('difftwice', 'sound on'),
  ];
  for (const timing of ['beforeStart', 'duringStart']) {
    for (const event of events) {
      const initialState = structuredClone(snapshot);
      initialState.delete('difftwice:prefs');
      const prefs = { band: false, sound: false, toasts: false };
      const store = new Map([['prefs', prefs]]);
      const fresh = await boot(compiled, { env: { DIFFTWICE_HOME: stateHome }, options: { language: 'en' },
        cwd: repo, sessionId: 'B', initialState, store, [timing]: async api => { await event(api); await api.settle(); } });
      for (const key of ['sessions', 'focus', 'hiddenFailures']) {
        const name = `difftwice:${key}`;
        assert.deepEqual(fresh.atoms.get(name), snapshot.get(name), `${timing} ${event} ${key}`);
      }
      assert.equal(store.get('prefs').band, false);
      assert.equal(store.get('prefs').toasts, false);
      assert.ok(byKey(await fresh.render('Pane'), 'pick-codex-C1'));
      assert.ok(!byKey(await fresh.render('Pane'), 'task-hidden'));
    }
  }
  for (const key of ['focus', 'hiddenFailures']) {
    const initialState = structuredClone(snapshot);
    failAtomOnce(initialState, key);
    const fresh = await boot(compiled, { env: { DIFFTWICE_HOME: stateHome }, options: { language: 'en' },
      cwd: repo, sessionId: 'B', initialState,
      beforeStart: api => assert.rejects(api.prompt('notice', 'task-notification'), /unavailable/),
    });
    assert.equal(fresh.atoms.get('difftwice:focus'), sid);
    assert.deepEqual(fresh.atoms.get('difftwice:hiddenFailures'), snapshot.get('difftwice:hiddenFailures'));
    assert.ok(byKey(await fresh.render('Pane'), 'pick-codex-C1'));
  }
});

await test('a failed atom read cannot turn resume into clear, and late clear or fork events confirm ancestry', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  write();
  await engine.tick();
  failAtomOnce(engine.atoms, 'sessions');
  await engine.reset('Y', 'resume');
  await engine.tick();
  assert.equal((await engine.prompt('Hi')).context, undefined);
  await engine.turnStart({ turnId: 'y' });
  await engine.turnComplete({ turnId: 'y', usage: claudeUsage });
  assert.ok(!fs.existsSync(usagePath(stateHome, sid)));
  const sessions = () => engine.atoms.get('difftwice:sessions');
  for (const source of ['clear', 'fork']) {
    const parent = sessions().current;
    const child = `after-${source}`;
    await engine.reset(child);
    await engine.tick();
    assert.equal(sessions().inferredParent, true);
    await engine.reset(child, source);
    assert.equal(sessions().inferredParent, false);
    assert.equal(sessions().parents[child], parent);
  }
});

await test('a settings toggle uses the value shown in this window even if the shared store changed or is read-only', async () => {
  const store = new Map([['prefs', { band: true, sound: true, toasts: true }]]);
  const open = async () => (await languageEngine({ language: 'en' }, {}, undefined, { store })).engine;
  const first = await open();
  const second = await open();
  const button = async () => byKey(await second.render('Pane'), 'pref-sound').props.label;
  const toggle = async () => second.press(await second.render('Pane'), 'pref-sound');
  await first.command('difftwice', 'sound off');
  await second.press(await second.render('Pane'), 'settings');
  assert.equal(await button(), 'On');
  await toggle();
  assert.equal(await button(), 'Off');
  assert.equal(store.get('prefs').sound, false);
  await first.command('difftwice', 'band off');
  assert.match((await second.command('difftwice', 'band')).text, /off/i);
  assert.equal(store.get('prefs').band, false);
  store.set = () => { throw new Error('read-only store'); };
  await toggle();
  assert.equal(await button(), 'On');
  await toggle();
  assert.equal(await button(), 'Off');
});

await test('a settings toggle reads saved preferences even if only the preferences atom was reset', async () => {
  const prefs = { band: false, sound: false, toasts: false };
  const store = new Map([['prefs', prefs]]);
  const { engine } = await languageEngine({ language: 'en' }, {}, undefined, { store });
  engine.atoms.delete('difftwice:prefs');
  await engine.command('difftwice', 'sound');
  assert.deepEqual(store.get('prefs'), { ...prefs, sound: true });
});

await test('Stop and runner calls observe a prompt immediately, even while its ledger scan is stalled', async () => {
  let gate, scanning;
  const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    beforeList() { if (gate) { scanning = true; return gate; } },
  });
  write();
  await engine.tick();
  for (const [run, changed] of [[false, false], [true, false], [false, true], [true, true]]) {
    if (changed) {
      const owner = run ? 'C' : 'B';
      write({ owner });
      await engine.reset(owner);
    }
    let release;
    scanning = false;
    gate = new Promise(resolve => { release = resolve; });
    const prompt = engine.prompt('Wait');
    let stop;
    try {
      await waitFor(() => scanning);
      if (run) await engine.bash(`${RUNNER} reply --session ${sid}`);
      else {
        stop = engine.stop();
        assert.deepEqual(await Promise.race([stop, engine.settle()]), {}, 'Stop must not wait for the ledger scan');
      }
    } finally { gate = undefined; release(); }
    await prompt;
    if (run) assert.ok((await engine.stop()).block?.includes(sid));
    else assert.equal((await stop).block, undefined);
  }
  await engine.prompt('Wait');
  await engine.prompt('Background task', 'task-notification');
  assert.ok((await engine.stop()).block?.includes(sid));
});

await test('an unreadable session id leaves the current owner intact', async () => {
  let fail = false;
  const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    beforeId() { if (fail) throw new Error('id unavailable'); },
  });
  write();
  fail = true;
  await engine.tick();
  assert.ok((await engine.stop()).block.includes(sid));
  assert.ok((await engine.prompt('Hi')).context.join('').includes(sid));
});

for (const reply of [false, true]) {
  await test(`usage counts the first turn after /clear ${reply ? 'with a reply' : 'without a command'} before any poll`, async () => {
    let gate, release;
    const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
      beforeId: () => gate,
    });
    write();
    await engine.tick();
    await engine.reset('next');
    const turn = { turnId: 'first' };
    gate = new Promise(resolve => { release = resolve; });
    const reads = engine.reads.length;
    write({ round: 2, rounds: [{ n: 1 }, { n: 2, startedAt: ago(1000) }] });
    await engine.turnStart(turn);
    try {
      await waitFor(() => engine.reads.slice(reads).some(file => file.endsWith('/state.json')));
      if (reply) write({ owner: 'next', phase: 'awaiting-codex', round: 2, pending: { startedAt: ago(0), round: 3 } });
    } finally { release(); }
    await engine.turnComplete({ ...turn, usage: claudeUsage });
    assert.deepEqual(readUsage(stateHome, sid).rounds, { 2: { ...claudeUsage, turns: 1, incomplete: false } });
    assert.ok((await engine.prompt('Continue')).context.join('').includes(sid));
  });
}

await test('the current conversation gets its own usage and a stranger taking over gets none', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  write();
  await engine.reset('next', 'clear');
  write({ owner: 'next' }, 'current');
  await engine.turnStart({ turnId: 'mine' });
  await engine.turnComplete({ turnId: 'mine', usage: claudeUsage });
  assert.equal(readUsage(stateHome, 'current').rounds[1].turns, 1);
  assert.ok(!fs.existsSync(usagePath(stateHome, sid)));
  await engine.turnStart({ turnId: 'taken' });
  write({ owner: 'stranger' }, 'current');
  await engine.turnComplete({ turnId: 'taken', usage: claudeUsage });
  assert.equal(readUsage(stateHome, 'current').rounds[1].turns, 1);
});

await test('/resume keeps earlier decisions in the window but starts a separate conversation for notes, Stop and usage', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  write({}, 'waiting');
  write(escalation('C1'));
  await engine.tick();
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  await engine.reset('Y', 'resume');
  assert.ok(byKey(await engine.render('Pane'), 'pick-codex-C1'));
  assert.equal((await engine.stop()).block, undefined);
  assert.equal((await engine.prompt('Hi')).context, undefined);
  write({ owner: 'Y' }, 'task-Y');
  await engine.reset('Z', 'fork');
  const note = (await engine.prompt('Continue')).context.join('');
  assert.ok(note.includes('task-Y') && !note.includes('waiting') && !note.includes(sid), note);
  await engine.turnStart({ turnId: 'y' });
  await engine.turnComplete({ turnId: 'y', usage: claudeUsage });
  assert.equal(readUsage(stateHome, 'task-Y').rounds[1].turns, 1);
  assert.ok(!fs.existsSync(usagePath(stateHome, 'waiting')));
  await engine.press(await engine.render('Pane'), 'pick-claude-C1');
  assert.ok(engine.submitted.at(-1).includes(sid));
});

await test('returning to X restores its /clear ancestry for notes and usage without adopting Y', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  write();
  await engine.reset('X', 'clear');
  await engine.reset('Y', 'resume');
  write({ owner: 'Y' }, 'from-Y');
  await engine.reset('X', 'resume');
  const note = (await engine.prompt('Continue')).context.join('');
  assert.ok(note.includes(sid) && !note.includes('from-Y'), note);
  await engine.turnStart({ turnId: 'resumed' });
  await engine.turnComplete({ turnId: 'resumed', usage: claudeUsage });
  assert.equal(readUsage(stateHome, sid).rounds[1].turns, 1);
  assert.ok(!fs.existsSync(usagePath(stateHome, 'from-Y')));
  assert.equal((await engine.stop()).block, undefined);
});

await test('a late resume event corrects an inferred parent without erasing a known conversation history', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
  write();
  await engine.reset('X', 'clear');
  await engine.reset('Y');
  await engine.tick(); // the poll noticed the new id first
  await engine.reset('Y', 'resume');
  assert.equal((await engine.prompt('Hi')).context, undefined);
  await engine.turnStart({ turnId: 'separate' });
  await engine.turnComplete({ turnId: 'separate', usage: claudeUsage });
  assert.ok(!fs.existsSync(usagePath(stateHome, sid)));
  await engine.reset('X');
  await engine.tick();
  await engine.reset('X', 'resume');
  assert.ok((await engine.prompt('Hi')).context.join('').includes(sid));
});

await test('returning to an old conversation does not announce a decision made while another window drove it', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  await engine.command('difftwice', 'sound on');
  write();
  await engine.tick();
  await engine.reset('Y', 'resume');
  const ownedAt = ago(-1000);
  write({ ...escalation('C1'), updatedAt: ago(3600_000), ownedAt });
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:view').isMine, false);
  const notices = engine.toasts.length;
  await engine.reset('claude-me', 'resume');
  assert.ok(byKey(await engine.render('Pane'), 'pick-codex-C1'));
  assert.equal(engine.toasts.length, notices);
  assert.deepEqual(engine.sounds, []);
});

for (const scenario of ['queued round', 'automatic follow-up', 'retry from a terminal']) {
  await test(`ownedAt preserves ownership after /clear until another window takes over (${scenario})`, async () => {
    const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
    const ownedAt = ago(20000);
    const task = { ownedAt, kind: 'plan', subject: { paths: ['/project/plan.md'] } };
    const queued = scenario === 'queued round';
    const retry = scenario === 'retry from a terminal';
    const pending = { round: 1, ...(queued ? { queuedAt: ago(10000) } : { startedAt: ago(10000) }) };
    write({ ...task, round: 0, rounds: [], pending, phase: queued ? 'queued' : retry ? 'codex-failed' : 'awaiting-codex' });
    if (!retry) fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
    await engine.tick();
    await engine.reset('B', 'clear');
    const startedAt = ago(-1000);
    const round = scenario === 'automatic follow-up' ? 2 : 1;
    const first = round === 2 ? [{ n: 1, startedAt: ago(10000), verdict: 'revise' }] : [];
    write({ ...task, round: round - 1, rounds: first, phase: 'awaiting-codex', pending: { round, startedAt, stopRequests: true } });
    fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
    await engine.tick();
    assert.ok(byKey(await engine.render('Pane'), 'stop'));
    fs.unlinkSync(path.join(stateHome, sid, 'lock'));
    const rounds = [...first, { n: round, startedAt }];
    write({ ...task, round, rounds, ...escalation('C1') });
    await engine.tick();
    assert.ok(byKey(await engine.render('Pane'), 'pick-codex-C1'));
    assert.notEqual(await engine.render('AbovePrompt'), BELOW);
    assert.notEqual(await engine.render('SessionMode'), BELOW);
    write({ ...task, round, rounds });
    assert.ok((await engine.prompt('Continue')).context.join('').includes(sid));
    await engine.turnStart({ turnId: 'reply' });
    await engine.turnComplete({ turnId: 'reply', usage: claudeUsage });
    assert.equal(readUsage(stateHome, sid).rounds[round].turns, 1);
    // A reply from the reopened conversation claims the ledger before the next turn starts.
    write({ ...task, ownedAt: startedAt, rounds: [{ n: 1, startedAt: ago(10000) }] });
    assert.equal((await engine.prompt('Hi')).context, undefined);
    assert.equal(engine.atoms.get('difftwice:view').isMine, false);
    await engine.turnStart({ turnId: 'stranger' });
    await engine.turnComplete({ turnId: 'stranger', usage: claudeUsage });
    assert.equal(readUsage(stateHome, sid).rounds[round].turns, 1);
  });
}

await test('a second window reopening an earlier id cannot hand this window a new review', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  await engine.reset('B', 'clear');
  const other = await boot(compiled, { options: { language: 'en' }, env: { DIFFTWICE_HOME: stateHome }, cwd: repo });
  const start = ago(0);
  const rounds = [{ n: 1, startedAt: start }];
  for (const fields of [
    { phase: 'queued', pending: { round: 1, queuedAt: start, stopRequests: true } },
    { phase: 'awaiting-codex', pending: { round: 1, startedAt: start, stopRequests: true } },
    { ...escalation('C1'), rounds }, { rounds },
  ]) {
    write(fields);
    await engine.tick();
    assert.equal(engine.atoms.get('difftwice:view').isMine, false);
    assert.equal(await engine.render('AbovePrompt'), BELOW);
    assert.equal(await engine.render('SessionMode'), BELOW);
    const pane = await engine.render('Pane');
    assert.match(paneText(pane), /Another Claude session/);
    assert.ok(!byKey(pane, 'stop') && !byKey(pane, 'pick-codex-C1'));
  }
  assert.equal(engine.toasts.length, 0);
  assert.equal((await engine.stop()).block, undefined);
  assert.equal((await engine.prompt('Hello')).context, undefined);
  await engine.turnStart({ turnId: 'foreign' });
  await engine.turnComplete({ turnId: 'foreign', usage: claudeUsage });
  assert.ok(!fs.existsSync(usagePath(stateHome, sid)));
  assert.ok((await other.prompt('Continue')).context.join('').includes(sid));
  write({ phase: 'awaiting-codex', pending: { round: 1, queuedAt: ago(10000), startedAt: start, stopRequests: true } });
  await engine.tick();
  assert.ok(byKey(await engine.render('Pane'), 'stop'), 'a turn queued before the window left still belongs here');
});

await test('an in-flight turn cannot be charged to a new turn from a reopened owner id', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
  write();
  await engine.tick();
  await engine.turnStart({ turnId: 'earlier' });
  await engine.reset('B', 'clear');
  await engine.settle();
  write({ phase: 'awaiting-codex', pending: { startedAt: ago(0), round: 2 } });
  await engine.turnComplete({ turnId: 'earlier', usage: claudeUsage });
  assert.ok(!fs.existsSync(usagePath(stateHome, sid)));
});

await test('a waiting review redraws even after a silent reset, including diagnostics and new cues', async () => {
  const { engine, sid, stateHome, write } = await languageEngine({ language: 'en' });
  await engine.command('difftwice', 'sound on');
  write();
  await engine.tick();
  const original = paneText(await engine.render('Pane'));
  await engine.reset('B');
  await engine.tick();
  assert.equal(paneText(await engine.render('Pane')), original);
  assert.match(paneText(await engine.render('AbovePrompt')), /Claude’s turn/);
  assert.match(paneText(await engine.render('SessionMode')), /DiffTwice r1/);
  assert.equal(engine.atoms.get('difftwice:diag').root, stateHome);
  assert.equal((await engine.stop()).block, undefined);
  const notices = engine.toasts.length;
  write(escalation('C1'));
  await engine.tick();
  assert.equal(engine.toasts.length, notices + 1);
  assert.equal(engine.sounds.length, 1);
  await engine.reset('B'); // Atom reset before any visible id change.
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:view').id, sid);
  assert.ok(byKey(await engine.render('Pane'), 'pick-codex-C1'));
  assert.equal(engine.atoms.get('difftwice:prefs').sound, true);
});

await test('a round that releases its lock while Git is checking it can now be waiting for Claude', async () => {
  let finish;
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
    onProcess(argv) {
      if (argv[0] !== 'ps' || !finish) return;
      finish();
      return { exitCode: 1, stdout: '', stderr: '' };
    },
  });
  const lock = path.join(stateHome, sid, 'lock');
  write({ phase: 'awaiting-codex', round: 0, pending: { round: 1, startedAt: ago(1000) } });
  fs.writeFileSync(lock, '42424242');
  await engine.tick();
  finish = () => {
    write();
    fs.unlinkSync(lock);
    finish = undefined;
  };
  assert.match((await engine.bash('git commit')).deny, /Claude’s answer.*\/difftwice close/);
});

for (const language of ['en', 'ru', 'zh']) {
  await test(`${language}: a fresh retry clears the change warning only when every attempt was resubmitted`, async () => {
    const { engine, write } = await languageEngine({ language });
    const turnChanges = [{ path: 'a.js', change: 'changed' }];
    for (const [turnAttempts, warn] of [
      [[{ submitted: true }, { submitted: true }], false],
      [[{ submitted: true }, { submitted: false }], true],
      [undefined, true], // Older runners did not record attempts.
    ]) {
      write({ phase: 'done', rounds: [{ n: 1, verdict: 'approve', turnAttempts, turnChanges, turnChangesTotal: 4 }] });
      await engine.tick();
      const view = engine.atoms.get('difftwice:view');
      assert.deepEqual(view.turnChanges, warn ? turnChanges : undefined);
      assert.equal(view.turnChangesTotal, warn ? 4 : undefined);
      const pane = await engine.render('Pane');
      assert.equal(!!byKey(pane, 'turn-file-0'), warn);
      assert.equal(!!byKey(pane, 'turn-approval'), warn);
    }
  });

  await test(`${language}: the plain pane limits approval to files unchanged during the reviewer turn`, async () => {
    const { engine, write } = await languageEngine({ language }, {}, undefined, { rejectRich: true });
    const expected = {
      en: 'Approval does not cover files that changed while Codex was working.',
      ru: 'Одобрение не распространяется на файлы, которые изменились, пока Codex работал.',
      zh: '批准范围不包括 Codex 工作期间改动的文件。',
    }[language];
    for (const phase of ['awaiting-author', 'done']) {
      write({ phase, rounds: [{ n: 1, turnChanges: [{ path: 'src/a.js', change: 'changed' }] }] });
      await engine.tick();
      const card = byKey(await engine.render('Pane', { bodyColumns: 32 }), 'needs-a-look');
      assert.match(paneText(card), /src\/a\.js/);
      assert.equal(paneText(card).includes(expected), phase === 'done', paneText(card));
    }
  });

  await test(`${language}: review warnings fit a narrow card, even with an unbroken path`, async () => {
    const { engine, write } = await languageEngine({ language });
    const path = 'src/internationalization/目录/a-very-long-module-name-without-spaces.ts';
    const turnChanges = [{ path, change: 'removed' }];
    write({ phase: 'done', rounds: [{ n: 1, turnChanges }] });
    await engine.tick();
    const card = byKey(await engine.render('Pane', { bodyColumns: 32 }), 'needs-a-look');
    const width = captureLayout({ type: 'Text', props: {}, children: ['x'.repeat(32)] }).w;
    const rendered = captureLayout(card, width);
    for (const { part, x } of rendered.placements) assert.ok(x + part.w <= rendered.w, part.svg);
    assert.ok(paneText(card).replaceAll('\n', '').includes(path));
    write({ engine: 'agy', phase: 'codex-failed', pending: { error: 'Test failure', errorKind: 'signed-out' } });
    await engine.tick();
    const hint = paneText(byKey(await engine.render('Pane'), 'failure'));
    assert.doesNotMatch(hint, /codex login/);
    write({ engine: 'agy', phase: 'codex-failed', pending: { error: 'Test failure' } });
    await engine.tick();
    assert.equal(paneText(byKey(await engine.render('Pane'), 'failure')), hint);
  });
}

await test('a read-only violation covers its parent directory and precedes the approval warning', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const readOnlyViolations = [{ path: 'coverage/index.html', change: 'added' }];
  const folder = { path: 'coverage/', change: 'added' };
  const show = async turnChanges => {
    write({ engine: 'agy', phase: 'done', readOnlyViolations, rounds: [{ n: 1, turnChanges }] });
    await engine.tick();
    return byKey(await engine.render('Pane'), 'needs-a-look');
  };
  const card = await show([folder]);
  assert.equal(byKey(card, 'turn-changes'), undefined);
  assert.match(paneText(card), /coverage\/index\.html[\s\S]*Approval does not cover files that changed while agy was working/);
  const mixed = await show([folder, { path: 'coverage-old/', change: 'removed' }]);
  assert.match(paneText(byKey(mixed, 'turn-file-0')), /coverage-old\//);
  assert.equal(byKey(mixed, 'turn-file-1'), undefined);
});

await test('the Git guard checks checkout boundaries for working folders and explicit Git directories', async () => {
  const { engine, write, stateHome } = await languageEngine({ language: 'en' });
  const root = path.join(stateHome, '.project');
  const sub = path.join(root, 'sub');
  const worktree = path.join(root, '.claude/worktrees/x');
  const nested = path.join(sub, 'nested');
  for (const dir of [worktree, path.join(sub, '.git'), path.join(nested, '.git'), path.join(root, '.git/worktrees/x')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${root}/.git/worktrees/x\n`);
  fs.writeFileSync(path.join(nested, '.git/HEAD'), 'ref: refs/heads/main\n');
  engine.setCwd(root);
  write({ cwd: root });
  for (const command of ['git commit', 'git -C sub commit', 'git -C sub/new commit',
    'git --git-dir=.git push', 'GIT_DIR=.git/refs git stash',
    `GIT_DIR="${root}/.git/worktrees/x" git stash`, 'git --git-dir=.git/worktrees/x stash pop',
    'git --work-tree=.claude/worktrees/x commit -am m', 'GIT_WORK_TREE=.claude/worktrees/x git push',
    'git --work-tree=sub --git-dir=.git/worktrees/x commit']) {
    assert.ok((await engine.bash(command)).deny, command);
  }
  for (const command of [`git -C "${worktree}" commit`, `GIT_DIR="${root}/.git/worktrees/x" git commit`,
    'git --git-dir=.git/modules/submodule push', 'git -C .claude/worktrees/x/new commit',
    'git -C .claude/worktrees/x --work-tree=. commit',
    'GIT_DIR=.git/worktrees/x git push', 'git --git-dir=.git/worktrees/x --work-tree=.claude/worktrees/x stash',
    'git -C sub/nested stash', 'git -C sub/nested/new commit', 'git --git-dir=sub/nested/.git commit']) {
    assert.equal((await engine.bash(command)).result, 'core reached', command);
  }
});

await test('only a missing runner releases a pending review, and every matching review is checked', async () => {
  let ps, unreadable = false;
  const { engine, stateHome, sid, write } = await languageEngine({ language: 'en' }, {}, undefined, {
    onProcess(argv) { if (argv[0] === 'ps') return ps(); },
    beforeRead(file) { if (unreadable && file.endsWith('/lock')) throw new Error('EACCES'); },
  });
  const lock = path.join(stateHome, sid, 'lock');
  const commit = () => engine.bash('git commit');
  const pending = { round: 1, startedAt: ago(5000), queuedAt: ago(6000) };
  for (const phase of ['queued', 'awaiting-codex']) {
    write({ phase, pending });
    fs.writeFileSync(lock, '42424242');
    for (const result of [
      undefined, { exitCode: 1, stdout: '', stderr: 'ps failed' },
      { exitCode: 0, stdout: 'Mon Jan  1 00:00:00 2024 node /old/scripts/difftwice.mjs start', stderr: '' },
      { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: true },
    ]) {
      ps = () => result;
      assert.ok((await commit()).deny?.includes(sid));
    }
    ps = () => { throw new Error('ps unavailable'); };
    assert.ok((await commit()).deny);
    ps = () => ({ exitCode: 1, stdout: '', stderr: '' });
    unreadable = true;
    assert.ok((await commit()).deny);
    unreadable = false;
    assert.equal((await commit()).result, 'core reached', 'ps finds no process, even if the cached PID was live');
    fs.writeFileSync(lock, 'invalid');
    assert.ok((await commit()).deny);
    fs.writeFileSync(lock, '');
    assert.equal((await commit()).result, 'core reached');
    fs.unlinkSync(lock);
    assert.equal((await commit()).result, 'core reached');
  }
  write({}, 'waiting');
  write({ phase: 'awaiting-codex', pending });
  assert.ok((await commit()).deny?.includes('waiting'));
  write({ updatedAt: ago(13 * 3600_000) }, 'waiting');
  assert.equal((await commit()).result, 'core reached');
  write({ phase: 'codex-failed', pending: { ...pending, errorKind: 'stopped' } });
  assert.equal((await commit()).result, 'core reached');
  write({ ...buildOf('failed'), phase: 'codex-failed', pending });
  const denial = (await engine.bash(`git -C "${buildOf('failed').cwd}" commit`)).deny;
  assert.match(denial, /last round did not finish.*retry.*discard the build/);
  assert.doesNotMatch(denial, /\/difftwice close|finish command/);
});

for (const kind of ['plan', 'file', 'code']) {
  await test(`a fresh ${kind} review supersedes only a failed first attempt on the same subject`, async () => {
    const { engine, sid, write } = await languageEngine({ language: 'en' });
    const subject = id => kind === 'plan' ? { listedPaths: ['-'], paths: [`/${id}/plan.md`] }
      : kind === 'file' ? { paths: ['src/a', 'src/b'] } : { base: 'HEAD' };
    const failure = { kind, createdAt: ago(20000), round: 0, rounds: [], subject: subject(sid),
      phase: 'codex-failed', pending: { error: 'First attempt failed' } };
    write(failure);
    await engine.tick();
    assert.ok(byKey(await engine.render('Pane'), 'dismiss'));
    assert.equal((await engine.bash('git commit')).result, 'core reached');
    const fresh = { kind, subject: subject('next'), createdAt: ago(10000) };
    write(fresh, 'next');
    write(failure); // The earlier attempt can have a later mtime.
    const note = (await engine.prompt('Continue')).context.join('');
    assert.ok(note.includes('next') && !note.includes(sid), note);
    assert.doesNotMatch(paneText(await engine.render('SessionMode')), /×|failed/);
    write({ ...fresh, phase: 'done' }, 'next');
    assert.equal((await engine.bash('git commit')).result, 'core reached');
    assert.equal(engine.atoms.get('difftwice:view').id, 'next');
    assert.equal(await engine.render('SessionMode'), BELOW);
    assert.match(paneText(await engine.render('AbovePrompt')), /done/i);
    assert.equal((await engine.prompt('Hi')).context, undefined);
    assert.match(byKey(await engine.render('Pane'), `task-${sid}`).props.label, /round 1\/10/);
    await engine.press(await engine.render('Pane'), `task-${sid}`);
    assert.ok(byKey(await engine.render('Pane'), 'dismiss'));
    write({ ...failure, round: 1, rounds: [{ n: 1 }] });
    await engine.tick();
    assert.equal(engine.atoms.get('difftwice:view').id, sid, 'a completed round cannot be replaced');
  });
}

await test('a new review follows a failure across a commit, a changed --base or a different starting directory', async () => {
  const checkout = path.join(tmp, 'replacement-repo');
  const sub = path.join(checkout, 'sub');
  fs.mkdirSync(sub, { recursive: true });
  const file = path.join(checkout, 'plan.md');
  const setup = (...args) => git(['-C', checkout, ...args]);
  const commit = () => setup('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'fixture');
  setup('init', '-q');
  fs.writeFileSync(file, 'Initial\n');
  setup('add', 'plan.md');
  commit();
  fs.appendFileSync(file, 'Review this\n');
  for (const change of ['commit', '--base', 'plan', 'file']) {
    const { engine, stateHome } = await languageEngine({ language: 'en' });
    engine.setCwd(checkout);
    const env = { DIFFTWICE_HOME: stateHome, FIXTURE_DECISIONS: '{"1":"done"}' };
    const doc = change === 'plan' || change === 'file';
    const args = ['start', '--kind', doc ? change : 'code'];
    scriptCodex([{ fail: 'network error' }, turn('approve', [])]);
    const first = twice(doc ? [...args, '--subject', 'plan.md'] : args, '', env, checkout);
    assert.equal(first.code, 1, first.err);
    assert.equal((await engine.bash('git commit')).result, 'core reached');
    const failed = engine.atoms.get('difftwice:view');
    assert.equal(failed.phase, 'codex-failed');
    if (change === 'commit') {
      commit();
      fs.appendFileSync(file, 'Another change\n');
    }
    const extra = doc ? ['--subject', '../plan.md'] : change === '--base' ? ['--base', 'HEAD~1'] : [];
    const second = twice([...args, ...extra], '', env, doc ? sub : checkout);
    assert.equal(second.code, 0, second.err);
    assert.equal((await engine.bash('git commit')).result, 'core reached');
    const view = engine.atoms.get('difftwice:view');
    assert.equal(view.id, sessionId(second.out), change);
    assert.equal(view.phase, 'done');
    assert.match(paneText(await engine.render('AbovePrompt')), /✅ Codex approved · no issues found/);
    assert.equal(await engine.render('SessionMode'), BELOW);
    assert.equal((await engine.prompt('Hi')).context, undefined);
    assert.ok(byKey(await engine.render('Pane'), `task-${failed.id}`));
  }
});

const firstAttempt = () => ({ createdAt: ago(1800000), round: 0, rounds: [], phase: 'codex-failed',
  pending: { round: 1, error: 'First attempt failed' } });

await test('retrying a failure after another review finished takes the pane back without a manual selection', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  const failure = firstAttempt();
  write(failure);
  write({ createdAt: ago(100000), updatedAt: ago(50000), phase: 'done' }, 'next');
  await engine.tick();
  const current = () => engine.atoms.get('difftwice:view').id;
  assert.equal(current(), 'next');
  const lock = path.join(stateHome, sid, 'lock');
  for (const queuedAt of [undefined, ago(30000)]) {
    const pending = { round: 1, startedAt: ago(20000), queuedAt };
    write({ ...failure, phase: 'awaiting-codex', pending });
    fs.writeFileSync(lock, '42424242');
    await engine.tick();
    assert.equal(current(), sid);
    fs.unlinkSync(lock);
    write({ ...failure, pending: { ...pending, error: 'Retry failed' } });
    await engine.tick();
    assert.equal(current(), sid);
    assert.match(paneText(await engine.render('AbovePrompt')), /Retry failed/);
    assert.match(paneText(await engine.render('SessionMode')), /failed/i);
    assert.ok((await engine.prompt('Status?')).context.join('').includes(sid));
  }
  write({ ...failure, pending: { ...failure.pending, queuedAt: ago(60000), startedAt: ago(20000) } });
  await engine.tick();
  assert.equal(current(), 'next', 'an attempt already queued before DONE does not take over');
});

await test('an interrupted start cannot supersede a failure until the new review actually starts', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  write(firstAttempt());
  const createdAt = ago(10000);
  write({ createdAt, phase: 'starting', round: 0, rounds: [] }, 'next');
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:view').id, sid);
  assert.match(paneText(await engine.render('AbovePrompt')), /First attempt failed/);
  assert.ok((await engine.prompt('Status?')).context.join('').includes(sid));
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  assert.equal(engine.atoms.get('difftwice:focus'), sid);
  write({ createdAt }, 'next');
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:focus'), '');
  assert.equal(engine.atoms.get('difftwice:view').id, 'next');
});

await test('a late failure and a failed retry still announce, and the selected retry stays in the pane', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  await engine.command('difftwice', 'sound on');
  const failure = firstAttempt();
  const running = { ...failure, phase: 'awaiting-codex', pending: { round: 1, startedAt: ago(20000) } };
  const newer = { createdAt: ago(10000) };
  write(running);
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
  write({ ...running, ...newer, pending: { round: 1, startedAt: ago(9000) } }, 'next');
  fs.writeFileSync(path.join(stateHome, 'next', 'lock'), '42424242');
  await engine.tick();
  fs.unlinkSync(path.join(stateHome, sid, 'lock'));
  write({ ...failure, updatedAt: ago(3000) });
  await engine.tick();
  assert.match(engine.toasts.at(-1), /First attempt failed/);
  assert.equal(engine.sounds.at(-1), 'sounds/error.wav');
  assert.match(paneText(await engine.render('AbovePrompt')), /1 more task/);
  assert.match(paneText(await engine.render('SessionMode')), /×2/);
  const note = (await engine.prompt('Continue')).context.join('');
  assert.ok(note.includes('next') && !note.includes(sid), note);
  write({ ...newer, phase: 'awaiting-codex', pending: { round: 2, startedAt: ago(1000) } }, 'next');
  await engine.tick();
  assert.doesNotMatch(paneText(await engine.render('AbovePrompt')), /more task/);
  assert.match(paneText(await engine.render('SessionMode')), /DiffTwice r2/);
  assert.doesNotMatch(paneText(await engine.render('SessionMode')), /×2|🙋/);
  fs.unlinkSync(path.join(stateHome, 'next', 'lock'));
  write({ ...newer, phase: 'done' }, 'next');
  await engine.tick();
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
  write(running);
  await engine.tick();
  fs.unlinkSync(path.join(stateHome, sid, 'lock'));
  for (const error of ['Retry failed', 'Failed again between polls']) {
    const count = engine.sounds.length;
    write({ ...failure, pending: { round: 1, error } });
    await engine.tick();
    assert.equal(engine.sounds.length, count + 1);
    assert.ok(engine.toasts.at(-1).includes(error));
    assert.equal(engine.atoms.get('difftwice:focus'), sid);
    assert.ok(paneText(byKey(await engine.render('Pane'), 'failure')).includes(error));
  }
});

for (const order of ['before', 'after']) {
  await test(`a first attempt that fails ${order} closing the newer review remains visible`, async () => {
    const { engine, write, sid } = await languageEngine({ language: 'en' });
    const newer = { createdAt: ago(10000) };
    write(newer, 'next');
    await engine.tick();
    if (order === 'before') {
      write(firstAttempt());
      await engine.tick();
    }
    write({ ...newer, phase: 'discarded' }, 'next');
    await engine.tick();
    if (order === 'after') write(firstAttempt());
    const note = (await engine.prompt('Help')).context?.join('');
    assert.ok(note?.includes(sid));
    assert.equal(engine.atoms.get('difftwice:view').id, sid);
    assert.ok(byKey(await engine.render('Pane'), 'dismiss'));
    assert.notEqual(await engine.render('AbovePrompt'), BELOW);
    assert.notEqual(await engine.render('SessionMode'), BELOW);
    assert.ok(engine.toasts.some(t => t.includes('First attempt failed')));
  });
}

await test('the only list entry stays selectable when the displayed replacement leaves recent tasks', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  write(firstAttempt());
  const done = { createdAt: ago(15 * 60000), phase: 'done' };
  write(done, 'next');
  await engine.tick();
  write({ ...done, updatedAt: ago(11 * 60000) }, 'next');
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:view').id, 'next');
  assert.deepEqual(engine.atoms.get('difftwice:list').map(v => v.id), [sid]);
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  await engine.tick();
  assert.ok(byKey(await engine.render('Pane'), 'dismiss'));
  write({ ...firstAttempt(), phase: 'awaiting-codex', pending: { round: 1, startedAt: ago(1000) } });
  await engine.tick();
  write(firstAttempt());
  await engine.tick();
  assert.ok(byKey(await engine.render('Pane'), 'dismiss'), 'an old replacement is not a new task after a retry');
  write({ createdAt: ago(0) }, 'latest');
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:focus'), '', 'a genuinely new review takes over');
});

for (const [language, working, queued, answer, decide, foreign, plain, stop, terminal] of [
  ['en', 'Codex is working', 'round is queued for Codex', 'finish the review first', 'owner must decide', 'Another Claude window', 'plain path', 'press Stop', 'terminal'],
  ['ru', 'Codex работает', 'Раунд ждёт в очереди к Codex', 'закончить ревью', 'владелец должен принять решение', 'другое окно Claude', 'явным путём', '«Стоп»', 'терминале'],
  ['zh', 'Codex 正在工作', '本轮正在排队等待 Codex', '先完成审查', '所有者必须先在 /difftwice', '另一个 Claude 窗口', '明确的路径', '“停止”', '终端'],
]) {
  await test(`${language}: Git refusal names the owner, state, target and applicable way out`, async () => {
    const { engine, stateHome, sid, write } = await languageEngine({ language });
    const denial = async (command = 'git commit') => {
      const text = (await engine.bash(command)).deny;
      for (const part of [repo, sid]) assert.ok(text.includes(part), text);
      if (language === 'zh') assert.doesNotMatch(text, /。 /);
      assert.doesNotMatch(text, /awaiting-|escalated|codex-failed/);
      return text;
    };
    for (const [phase, expected] of [['queued', queued], ['awaiting-codex', working]]) {
      write({ phase, pending: { round: 2, startedAt: ago(1000), queuedAt: ago(2000) } });
      fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
      const running = await denial();
      assert.ok(running.includes(expected) && running.includes(stop) && running.includes(terminal), running);
      assert.doesNotMatch(running, /\/difftwice close/);
    }
    for (const [state, expected] of [[{}, answer], [escalation('C1'), decide], [{ owner: 'other' }, foreign]]) {
      write(state);
      const waiting = await denial();
      assert.ok(waiting.includes(expected) && waiting.includes(`/difftwice close ${sid}`) && waiting.includes(terminal), waiting);
      assert.equal(waiting.includes(answer), expected === answer, waiting);
      const unknown = await denial('git -C "$PROJECT" commit');
      assert.ok(unknown.includes(plain), unknown);
      for (const part of [expected, '/difftwice close', stop, terminal]) assert.ok(!unknown.includes(part), unknown);
    }
    assert.ok((await engine.command('difftwice', 'help')).text.includes('/difftwice close'));
  });
}

await test('build refusals distinguish the driving window, a failed turn and an unknown target', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  const task = buildOf('guard');
  const deny = async fields => {
    write({ ...task, ...fields });
    const text = (await engine.bash(`git -C "${task.cwd}" commit`)).deny;
    assert.ok(text.includes(sid) && text.includes(task.cwd));
    assert.doesNotMatch(text, /\/difftwice close/);
    return text;
  };
  const waiting = { phase: 'awaiting-review' };
  const failed = { phase: 'codex-failed', pending: { round: 2, error: 'failed' } };
  const mine = await deny(waiting);
  assert.match(mine, /build is waiting for Claude’s review.*finish command/);
  assert.doesNotMatch(mine, /Another Claude window/);
  assert.match(await deny({ ...waiting, owner: 'other' }), /Another Claude window runs this build.*That window must finish it/);
  assert.match(await deny(failed), /Claude can retry it.*discard the build/);
  const foreign = await deny({ ...failed, owner: 'other' });
  assert.match(foreign, /round did not finish.*Another Claude window/);
  assert.doesNotMatch(foreign, /retry|discard|After approval/);
  assert.equal((await engine.bash('git commit')).result, 'core reached');
  const unknown = (await engine.bash('git -C "$DIR" commit')).deny;
  assert.match(unknown, /a build is open.*plain path.*only in folders with an open review or build/);
  assert.doesNotMatch(unknown, /must finish|cannot commit|\/difftwice close/);
  write({ owner: 'other', cwd: elsewhere });
  const review = (await engine.bash('git -C "$DIR" commit')).deny;
  assert.match(review, /a review is open.*plain path.*only in folders with an open review or build/);
  assert.doesNotMatch(review, /must finish|cannot commit|\/difftwice close/);
  assert.equal((await engine.bash('git commit')).result, 'core reached');
});

for (const [language, review, failed, foreign, ended, blocked] of [
  ['en', 'waiting for Claude’s review', 'retry it', 'Another Claude window', 'already discarded', 'Build ongoing is open'],
  ['ru', 'ждёт ревью Claude', 'повторить его', 'другое окно Claude', 'уже отменена', 'сборка ongoing'],
  ['zh', '等待 Claude 审查', '可以重试', '另一个 Claude 窗口', '已放弃', '构建 ongoing'],
]) {
  await test(`${language}: build refusals and a remaining build after /difftwice close name the right task`, async () => {
    const { engine, write, sid } = await languageEngine({ language }, {}, undefined, {
      onProcess(argv) {
        if (argv[2] !== 'discard') return;
        write({ phase: 'discarded' });
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    });
    const build = { ...buildOf('ongoing'), cwd: repo };
    const refusal = async fields => {
      write({ ...build, ...fields }, 'ongoing');
      const text = (await engine.bash('git commit')).deny;
      assert.doesNotMatch(text, /。 |\/difftwice close/);
      return text;
    };
    assert.ok((await refusal({ phase: 'awaiting-review' })).includes(review));
    assert.ok((await refusal({ phase: 'codex-failed' })).includes(failed));
    const other = await refusal({ phase: 'codex-failed', owner: 'other' });
    assert.ok(other.includes(foreign) && !other.includes(failed), other);
    write();
    const text = (await engine.command('difftwice', `close ${sid}`)).text;
    assert.ok(text.includes(blocked) && text.includes(repo), text);
    write({ ...build, phase: 'discarded' }, 'ongoing');
    const closed = (await engine.command('difftwice', 'close ongoing')).text;
    assert.ok(closed.includes(ended) && closed.endsWith('report.md'), closed);
    assert.ok((await engine.command('difftwice', `close ${sid}`)).text.endsWith('report.md'));
  });
}

await test('a build stays guarded after losing its runner and only the driving window gets recovery steps', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    onProcess(argv) {
      if (argv[0] === 'ps') return { exitCode: 0, stdout: 'Mon Jan  1 00:00:00 2024 unrelated-process', stderr: '' };
    },
  });
  const lock = path.join(stateHome, sid, 'lock');
  for (const phase of ['queued', 'awaiting-codex']) {
    for (const owner of ['claude-me', 'other']) {
      write({ ...buildOf('lost'), cwd: repo, phase, owner, pending: { round: 2, queuedAt: ago(5000) } });
      for (const pid of ['', '12345']) {
        fs.writeFileSync(lock, pid);
        const text = (await engine.bash('git commit')).deny;
        assert.match(text, pid ? /cannot confirm/ : /round did not finish/);
        assert.doesNotMatch(text, /Codex is working|is queued|finish command|\/difftwice close/);
        if (owner === 'claude-me') assert.match(text, /Claude can retry it.*discard the build/);
        else {
          assert.match(text, /Another Claude window runs this build/);
          assert.doesNotMatch(text, /retry|discard/);
        }
      }
    }
  }
});

await test('a reused PID holds the guard but sends the owner to close instead of Stop', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
    onProcess(argv) {
      if (argv[0] === 'ps') return { exitCode: 0, stdout: 'Mon Jan  1 00:00:00 2024 unrelated-process', stderr: '' };
    },
  });
  write({ phase: 'awaiting-codex', pending: { round: 1, startedAt: ago(5000) } });
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '12345');
  const text = (await engine.bash('git commit')).deny;
  assert.match(text, /cannot confirm that this round is still running/);
  assert.ok(text.includes(`/difftwice close ${sid}`));
  assert.doesNotMatch(text, /press Stop|Codex is working/);
  assert.match((await engine.command('difftwice', 'close')).text, /cannot confirm the round is running.*\/difftwice close/);
});

await test('the Git guard skips a copied ledger whose directory does not match the recorded id', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  write();
  write({ id: sid }, 'copy');
  const text = (await engine.bash('git commit')).deny;
  assert.ok(text.includes(`/difftwice close ${sid}`));
  write({ phase: 'discarded' });
  assert.equal((await engine.bash('git commit')).result, 'core reached');
  assert.match((await engine.command('difftwice', 'close')).text, /No open reviews/);
});

await test('an escalated review asks for a decision only in the driving window and only until it is sent', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  const deny = async () => (await engine.bash('git commit')).deny;
  write({ ...escalation('C1'), owner: 'other' });
  assert.match(await deny(), /Another Claude window.*\/difftwice pane of that window/);
  write(escalation('C1'));
  assert.match(await deny(), /waiting for the owner’s decision/);
  await engine.press(await engine.render('Pane'), 'pick-codex-C1');
  const sent = await deny();
  assert.match(sent, /owner has already sent the decision\. Claude must finish the review first/);
  assert.doesNotMatch(sent, /must decide|waiting for the owner/);
  const list = (await engine.command('difftwice', 'close')).text;
  assert.ok(list.includes(`Sent to Claude · ${repo} · /difftwice close ${sid}`), list);
  write({ ...escalation('C1', 'C2') });
  assert.match(await deny(), /waiting for the owner’s decision/);
  write({ ...escalation(), issues: {}, rounds: [{ n: 1, verdict: 'approve' }] });
  const empty = await deny();
  assert.match(empty, /owner must first tell Claude whether to accept the result or what to change/);
  assert.doesNotMatch(empty, /pane/);
  write({ ...buildOf('decision'), cwd: repo, ...escalation('C1'), round: 2 });
  await engine.tick();
  await engine.press(await engine.render('Pane'), 'pick-claude-C1');
  assert.match(await deny(), /sent the decision\. Claude must finish the review first\. After approval, the finish command/);
});

await test('the pane keeps its own last review unless another window runs a task in this project', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  write({ cwd: elsewhere, phase: 'done' });
  write({ ...buildOf('parallel'), owner: 'other', phase: 'awaiting-review' }, 'build');
  for (const [cwd, expected] of [[elsewhere, sid], [repo, 'build'], [path.join(repo, 'sub'), 'build'], [repo + '-other', sid]]) {
    engine.setCwd(cwd);
    await engine.tick();
    assert.equal(engine.atoms.get('difftwice:view').id, expected, cwd);
  }
});

await test('the pane separates a folder of projects from the repositories it contains in both directions', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
  const work = path.join(stateHome, '.work');
  const shop = path.join(work, 'shop');
  const notes = path.join(work, 'notes');
  fs.mkdirSync(path.join(shop, '.git'), { recursive: true });
  fs.mkdirSync(notes);
  write({ cwd: shop, phase: 'done' });
  for (const [task, window, expected] of [
    [work, shop, sid], [shop, work, sid], [work, notes, 'other'], [notes, work, 'other'],
  ]) {
    write({ owner: 'other', cwd: task }, 'other');
    engine.setCwd(window);
    await engine.tick();
    assert.equal(engine.atoms.get('difftwice:view').id, expected, `${task} in ${window}`);
  }
});

await test('the pane groups sibling folders and linked worktrees, excluding submodules and nested repositories', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
  const root = path.join(stateHome, '.shop');
  const src = path.join(root, 'src');
  const docs = path.join(root, 'docs');
  const inside = path.join(root, '.claude/worktrees/inside');
  const beside = path.join(stateHome, '.beside');
  const nested = path.join(root, 'nested');
  const sub = path.join(root, 'sub');
  for (const dir of [src, docs, inside, beside, sub, path.join(nested, '.git'),
    path.join(root, '.git/worktrees/inside'), path.join(root, '.git/worktrees/beside'), path.join(root, '.git/modules/sub')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(path.join(inside, '.git'), `gitdir: ${root}/.git/worktrees/inside\n`);
  fs.writeFileSync(path.join(beside, '.git'), 'gitdir: ../.shop/.git/worktrees/beside\n');
  fs.writeFileSync(path.join(sub, '.git'), 'gitdir: ../.git/modules/sub\n');
  const alias = path.join(stateHome, '.alias');
  fs.symlinkSync(beside, alias);
  write({ owner: 'other', cwd: src });
  for (const cwd of [root, docs, inside, beside, alias]) {
    engine.setCwd(cwd);
    await engine.tick();
    assert.equal(engine.atoms.get('difftwice:view')?.id, sid, cwd);
  }
  write({ owner: 'other', cwd: root });
  for (const cwd of [nested, sub]) {
    engine.setCwd(cwd);
    await engine.tick();
    assert.match(paneText(await engine.render('Pane')), LANGUAGE_TEXT.en.empty);
  }
  // A submodule has its own Git directory and can have linked worktrees of its own.
  const subWorktree = path.join(stateHome, '.sub-topic');
  fs.mkdirSync(subWorktree);
  fs.mkdirSync(path.join(root, '.git/modules/sub/worktrees/topic'), { recursive: true });
  fs.writeFileSync(path.join(subWorktree, '.git'), `gitdir: ${root}/.git/modules/sub/worktrees/topic\n`);
  write({ owner: 'other', cwd: sub });
  engine.setCwd(subWorktree);
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:view')?.id, sid);
});

await test('an ownerless review follows the worktrees of one bare repository as the window changes folders', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
  const bare = path.join(stateHome, '.store.git');
  const main = path.join(stateHome, '.main');
  const topic = path.join(stateHome, '.topic');
  for (const dir of [main, topic, path.join(bare, 'worktrees/main'), path.join(bare, 'worktrees/topic')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(path.join(main, '.git'), `gitdir: ${bare}/worktrees/main\n`);
  fs.writeFileSync(path.join(topic, '.git'), 'gitdir: ../.store.git/worktrees/topic\n');
  write({ owner: null, cwd: topic });
  for (const cwd of [main, repo, topic]) {
    engine.setCwd(cwd);
    await engine.tick();
    assert.equal(engine.atoms.get('difftwice:view')?.id, cwd === repo ? undefined : sid, cwd);
    assert.deepEqual(engine.atoms.get('difftwice:list').map(v => v.id), cwd === repo ? [] : [sid]);
  }
});

await test('a window without tasks falls back to the last review in this project only', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  write({ owner: 'other', phase: 'done' });
  write({ owner: 'other', cwd: elsewhere }, 'foreign');
  write({ owner: 'other', cwd: undefined }, 'unknown');
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:view').id, sid);
  engine.setCwd(elsewhere);
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:view').id, 'foreign');
});

await test('ownerless reviews follow the project through symlinks and leave the task list when the window moves', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  const alias = stateHome + '-alias';
  fs.symlinkSync(path.join(repo, 'sub'), alias);
  write({ owner: null, cwd: alias });
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:view').id, sid);
  assert.equal(engine.atoms.get('difftwice:list')[0].id, sid);
  engine.setCwd(elsewhere);
  await engine.tick();
  assert.match(paneText(await engine.render('Pane')), LANGUAGE_TEXT.en.empty);
  assert.deepEqual(engine.atoms.get('difftwice:list'), []);
  assert.equal(await engine.render('AbovePrompt'), BELOW);
});

await test('the Git guard and queue still count other projects hidden from the pane', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  write({ owner: 'other', cwd: elsewhere }, 'foreign');
  write({ owner: 'other', cwd: elsewhere, phase: 'queued', pending: { round: 2, queuedAt: ago(20_000) } }, 'first');
  write({ phase: 'queued', pending: { round: 2, queuedAt: ago(10_000) } });
  await engine.tick();
  const view = engine.atoms.get('difftwice:view');
  assert.equal(view.id, sid);
  assert.equal(view.queuedAhead, 1);
  assert.match((await engine.bash(`git -C "${elsewhere}" commit`)).deny, /foreign/);
});

await test('/difftwice close lists reviews by window and checkout, never by pane selection', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  const close = async () => (await engine.command('difftwice', 'close')).text;
  const nested = path.join(stateHome, '.nested');
  fs.mkdirSync(path.join(nested, '.git'), { recursive: true });
  fs.writeFileSync(path.join(nested, '.git/HEAD'), 'ref: refs/heads/test');
  write({ cwd: elsewhere, owner: 'other' }, 'foreign');
  await engine.tick();
  assert.match(paneText(await engine.render('Pane')), LANGUAGE_TEXT.en.empty);
  assert.match(await close(), /No open reviews/);
  write({ cwd: elsewhere });
  write({ owner: 'other', ...escalation('C1') }, 'here');
  write({ owner: 'other', cwd: stateHome }, 'parent');
  write({ phase: 'done' }, 'finished');
  write(buildOf('build'), 'build');
  await engine.command('difftwice', 'demo');
  const list = await close();
  assert.ok(list.includes(`Claude’s turn · ${elsewhere} · /difftwice close ${sid}`), list);
  assert.ok(list.includes(`your decision needed · ${repo} · /difftwice close here`), list);
  assert.doesNotMatch(list, /\/difftwice close (?:foreign|parent|finished|build)/);
  engine.setCwd(nested);
  assert.doesNotMatch(await close(), /\/difftwice close (?:here|parent)/);
  assert.ok(!engine.procs.some(c => c.includes(' discard ')));
});

for (const caller of ['claude-me', 'other']) {
  await test(`/difftwice close from ${caller} preserves the original review owner, files and report`, async () => {
    const stateHome = path.join(tmp, `close-${caller}`);
    const env = { ...baseEnv, DIFFTWICE_HOME: stateHome };
    scriptCodex([turn('revise', [issue('C1', 'open')])]);
    const start = twice(['start', '--kind', 'code'], '', env);
    assert.equal(start.code, 0, start.err);
    const id = sessionId(start.out);
    const file = path.join(stateHome, id, 'state.json');
    const before = fs.readFileSync(path.join(repo, 'a.js'));
    const options = { options: { language: 'en' }, env, cwd: repo };
    const owner = await boot(compiled, options);
    const engine = caller === 'claude-me' ? owner : await boot(compiled, { ...options, sessionId: caller });
    assert.ok((await engine.bash('git commit')).deny?.includes(id));
    await engine.command('difftwice', 'demo');
    const text = (await engine.command('difftwice', `close ${id}`)).text;
    assert.ok(text.includes(`Closed review ${id}`) && text.includes('Claude can now use Git'), text);
    const report = path.join(stateHome, id, 'report.md');
    assert.ok(text.includes(report) && fs.existsSync(report));
    assert.deepEqual(fs.readFileSync(path.join(repo, 'a.js')), before);
    assert.equal(JSON.parse(fs.readFileSync(file)).owner, 'claude-me');
    assert.equal(JSON.parse(fs.readFileSync(file)).phase, 'discarded');
    await owner.tick();
    assert.ok(owner.atoms.get('difftwice:list').some(v => v.id === id && v.phase === 'discarded'));
    assert.equal((await owner.bash('git commit')).result, 'core reached');
    assert.match((await engine.command('difftwice', `close ${id}`)).text, /already closed/);
    assert.equal(engine.procs.filter(cmd => cmd.includes(' discard ')).length, 1);
  });
}

await test('/difftwice close reports the remaining guard and never promises Git access for a file review', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  const close = async id => (await engine.command('difftwice', `close ${id}`)).text;
  scriptCodex([turn('revise', [issue('C1', 'open')])]);
  const start = twice(['start', '--kind', 'code'], '', { DIFFTWICE_HOME: stateHome });
  assert.equal(start.code, 0, start.err);
  write({ ...escalation('C1'), owner: 'other' });
  engine.setCwd(elsewhere);
  const text = await close(sessionId(start.out));
  assert.ok(text.includes('Closed review') && text.includes(`Review ${sid} is also open there`), text);
  assert.ok(text.includes(`run /difftwice close ${sid}`), text);
  assert.match((await engine.command('difftwice', 'close')).text, /No open reviews/);
  assert.doesNotMatch(text, /can now use Git|the owner/i);
  assert.ok((await engine.bash(`git -C "${repo}" commit`)).deny?.includes(sid));
  scriptCodex([turn('revise', [issue('C1', 'open')])]);
  const file = twice(['start', '--kind', 'file', '--subject', 'a.js'], '', { DIFFTWICE_HOME: stateHome });
  assert.equal(file.code, 0, file.err);
  const closed = await close(sessionId(file.out));
  assert.match(closed, /Closed review.*report.md/);
  assert.doesNotMatch(closed, /Git/);
});

await test('/difftwice close validates IDs and kinds, delegates busy checks and preserves other runner refusals', async () => {
  let response;
  const calls = [];
  const root = path.join(tmp, 'installed !plugin');
  const script = path.join(root, 'scripts', 'difftwice.mjs');
  const { engine, sid, write, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
    root,
    onProcess(argv, options) {
      if (argv[2] !== 'discard') return;
      calls.push({ argv, options });
      if (!response) throw new Error('node missing');
      return { exitCode: 2, stderr: response, stdout: '' };
    },
  });
  const close = async id => (await engine.command('difftwice', `close ${id}`)).text;
  const counts = () => [engine.reads.length, engine.procs.length];
  const before = counts();
  for (const id of ['../test', '--all', 'id;', 'foo/bar', 'x'.repeat(129)]) assert.match(await close(id), /Invalid/);
  assert.deepEqual(counts(), before);
  assert.match(await close('unknown'), /not found.*\/difftwice close/);
  write(buildOf('keep'));
  assert.match(await close(sid), /build.*finish.*discard.*deletes.*branch/);
  write({ phase: 'done' });
  assert.match(await close(sid), /already finished.*report.md/);
  write({ id: 'mismatch' });
  assert.match(await close(sid), /not found/);
  assert.deepEqual(calls, []);
  write({ phase: 'awaiting-codex' });
  response = `difftwice: session ${sid} is busy: another call is running`;
  assert.match(await close(sid), /running.*\/difftwice pane.*window.*press Stop/);
  assert.deepEqual(calls[0].argv, ['node', script, 'discard', '--session', sid]);
  assert.deepEqual(calls[0].options.env, { DIFFTWICE_HOME: stateHome, CLAUDE_CODE_SESSION_ID: '' });
  response = 'cannot safely stop process group\n  123 node';
  assert.equal(await close(sid), 'cannot safely stop process group 123 node');
  response = undefined;
  const manual = await close(sid);
  assert.ok(manual.endsWith(`CLAUDE_CODE_SESSION_ID='' node "${script}" discard --session ${sid}`), manual);
  assert.equal(JSON.parse(fs.readFileSync(path.join(stateHome, sid, 'state.json'))).phase, 'awaiting-codex');
});

await test('/difftwice close distinguishes unreadable sessions, ended builds and an abandoned start', async () => {
  const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' });
  const close = async () => (await engine.command('difftwice', `close ${sid}`)).text;
  write({ phase: 'starting', round: 0, rounds: [] });
  assert.match((await engine.command('difftwice', 'close')).text, /review did not start.*\/difftwice close/);
  fs.writeFileSync(path.join(stateHome, sid, 'state.json'), '{');
  const message = await close();
  assert.ok(message.includes(`Could not read review ${sid}. It was not closed`), message);
  for (const phase of ['finished', 'discarded']) {
    write({ ...buildOf('ended'), phase });
    const text = await close();
    assert.ok(text.includes(`Build ${sid} is already ${phase}`) && text.includes('report.md'), text);
    assert.doesNotMatch(text, /Ask Claude|deletes/);
  }
  await engine.tick();
  const pane = await engine.render('Pane');
  assert.match(byKey(pane, `task-${sid}`).props.label, /discarded/);
  await engine.press(pane, `task-${sid}`);
  assert.match(paneText(byKey(await engine.render('Pane'), 'status')), /Discarded/);
  assert.ok(!engine.procs.some(c => c.includes(' discard ')));
});

for (const failure of ['list', 'ledger']) {
  await test(`/difftwice close never uses a stale guard or suggests closing twice after a failed ${failure} read`, async () => {
    let closed = false;
    const { engine, sid, write } = await languageEngine({ language: 'en' }, {}, undefined, {
      onProcess(argv) {
        if (argv[2] !== 'discard') return;
        write({ phase: 'discarded' });
        closed = true;
        return { exitCode: 0, stdout: '', stderr: '' };
      },
      beforeList() { if (closed && failure === 'list') throw new Error('EACCES'); },
      beforeRead(file) { if (closed && failure === 'ledger' && file.endsWith('/state.json')) throw new Error('EACCES'); },
    });
    write();
    assert.ok((await engine.bash('git commit')).deny);
    const text = (await engine.command('difftwice', `close ${sid}`)).text;
    assert.ok(text.includes(`Closed review ${sid}`) && text.includes(`Could not check whether another review still blocks Git in ${repo}`), text);
    assert.match(text, /run \/difftwice close in that folder to see open reviews/);
    assert.doesNotMatch(text, /try again|can now use Git|is also open there/);
  });
}

await test('/difftwice close keeps its completed scan while another poll starts during a lock check', async () => {
  let closed = false, overlapping, release;
  const gate = new Promise(resolve => { release = resolve; });
  const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
    onProcess(argv) {
      if (argv[2] !== 'discard') return;
      write({ phase: 'discarded' });
      closed = true;
      return { exitCode: 0, stdout: '', stderr: '' };
    },
    beforeRead(file) {
      if (closed && !overlapping && file.endsWith('/other/lock')) overlapping = engine.tick();
    },
    beforeList() { if (overlapping) return gate; },
  });
  write({ phase: 'awaiting-codex', pending: { round: 1, startedAt: ago(1000) } }, 'other');
  write();
  await engine.tick();
  try {
    const text = (await engine.command('difftwice', `close ${sid}`)).text;
    assert.ok(overlapping);
    assert.match(text, /Claude can now use Git/);
  } finally { release(); await overlapping; }
});

await test('discard releases a code review from pane focus, commit guard, Stop hold and context', async () => {
  const { engine, sid, write, stateHome } = await languageEngine({ language: 'en' });
  const rerun = '20991231-123457-abcd';
  const state = (id) => path.join(stateHome, id, 'state.json');
  write({ issues: { C1: { ...issue('C1', 'open'), openedRound: 1, history: [] } } });
  fs.mkdirSync(path.dirname(state(rerun)));
  fs.writeFileSync(state(rerun), JSON.stringify({
    ...JSON.parse(fs.readFileSync(state(sid), 'utf8')), id: rerun, kind: 'audit', phase: 'done',
    subject: { title: 'Successful rerun' }, findings: [], audit: { summary: 'Complete' },
  }));
  await engine.tick();
  const detail = async (id) => lines(await openDetails(engine)).some((line) => line.includes(id));
  assert.ok(await detail(sid), 'the active review gets default focus');
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  await engine.bash(`${RUNNER} status --session ${sid}`);
  assert.ok((await engine.bash('git commit')).deny?.includes(sid));
  assert.ok((await engine.stop()).block?.includes(sid));
  assert.ok((await engine.prompt('Progress?')).context?.join('').includes(sid));
  await engine.bash(`${RUNNER} status --session ${sid}`); // mark the person's prompt answered

  const closed = twice(['discard', '--session', sid], '', { DIFFTWICE_HOME: stateHome });
  assert.equal(closed.code, 0, closed.err);
  await engine.tick();
  assert.equal(engine.atoms.get('difftwice:focus'), '');
  assert.ok(await detail(rerun), 'the completed task takes focus');
  assert.equal((await engine.bash('git commit')).result, 'core reached');
  assert.equal((await engine.stop()).block, undefined);
  assert.equal((await engine.prompt('Progress?')).context, undefined);
  const pane = await engine.render('Pane');
  const closedRow = nodes(pane).find((n) => n.props.key === `task-${sid}`);
  assert.match(closedRow?.props.label ?? '', /closed/);
  await engine.press(pane, `task-${sid}`);
  await engine.tick();
  assert.ok(await detail(sid), 'the closed task can still be inspected');
  assert.match(lines(byKey(await engine.render('Pane'), 'status')).join(''), /closed/i);
});

await test('Dismiss needs an idle, owned or ownerless failure, and toasts the runner result', async () => {
  const stateHome = path.join(tmp, 'dismiss-runners');
  const pluginRoot = path.join(tmp, 'installed Dismiss plugin');
  fs.symlinkSync(path.dirname(path.dirname(TWICE)), pluginRoot);
  const env = { ...baseEnv, DIFFTWICE_HOME: stateHome };
  scriptCodex([{ fail: 'delegate interrupted' }]);
  const start = twice(['start', '--kind', 'audit', '--subject', '-'], '# Failed audit\n', env);
  assert.equal(start.code, 1, start.err);
  const sid = /retry --session (\S+)/.exec(start.err)?.[1];
  const ledger = path.join(stateHome, sid, 'state.json');
  const failed = JSON.parse(fs.readFileSync(ledger, 'utf8'));
  const lock = path.join(stateHome, sid, 'lock');
  const write = (fields) => writeLedger(ledger, JSON.stringify({ ...failed, ...fields }));
  const command = ['node', `${pluginRoot}/scripts/difftwice.mjs`, 'discard', '--session', sid];
  const refusal = `difftwice: session ${sid} is busy: another difftwice call is running; wait for it to finish`;
  let calls = 0;
  const engine = await boot(compiled, { env, cwd: repo, root: pluginRoot, options: { language: 'en' }, onProcess: (argv) => {
    if (argv[2] !== 'discard') return;
    assert.deepEqual(argv, command);
    if (++calls === 1) return { exitCode: 2, stdout: '', stderr: `${refusal}\n` };
  } });
  const dismiss = async () => nodes(await engine.render('Pane')).find((n) => n.props.key === 'dismiss');
  assert.equal((await dismiss())?.props.label, 'Dismiss');
  fs.writeFileSync(lock, '42424242');
  await engine.tick();
  assert.equal(await dismiss(), undefined, 'the runner is still alive with a recorded failure');
  fs.rmSync(lock);
  await engine.tick();
  assert.ok(await dismiss(), 'the button appears once the lock is released without a ledger write');
  const stalePane = await engine.render('Pane');
  await engine.reset('new-window-id', 'clear');
  assert.ok(await dismiss(), 'a previous owner in this window keeps Dismiss');
  write({ owner: 'another-claude' });
  await engine.press(stalePane, 'dismiss');
  assert.equal(engine.toasts.at(-1), 'This task belongs to another Claude session.');
  assert.equal(calls, 0);
  await engine.tick();
  assert.equal(await dismiss(), undefined);
  write({ owner: null, phase: 'done' });
  const toastCount = engine.toasts.length;
  await engine.press(stalePane, 'dismiss');
  assert.equal(calls, 0, 'a stale Dismiss cannot close a task that has left the failed phase');
  assert.ok(engine.toasts.length > toastCount, 'the stale phase is explained');
  await engine.tick();
  assert.equal(await dismiss(), undefined);
  write({ kind: 'build', subject: { repo, branch: 'test-build', worktree: '/unused' } });
  await engine.press(stalePane, 'dismiss');
  assert.equal(calls, 0, 'even a stale audit button cannot discard a build');
  write({ owner: null });
  await engine.tick();
  assert.ok(await dismiss());
  await engine.press(await engine.render('Pane'), 'dismiss');
  assert.equal(engine.toasts.at(-1), refusal);
  assert.equal(JSON.parse(fs.readFileSync(ledger, 'utf8')).phase, 'codex-failed');
  await engine.press(await engine.render('Pane'), 'dismiss');
  await waitFor(() => engine.toasts.at(-1)?.includes('discarded (from codex-failed)'));
  assert.equal(engine.toasts.at(-1), `difftwice ${sid}: audit discarded (from codex-failed).`);
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(ledger, 'utf8')).discard.by, { claudeSession: 'new-window-id' });
  await engine.tick();
  assert.equal(await dismiss(), undefined);
  const pane = await engine.render('Pane');
  assert.ok(!byKey(pane, 'status'), 'the discarded task is not focused by default');
  await engine.press(pane, `task-${sid}`);
  assert.match(lines(byKey(await engine.render('Pane'), 'status')).join(''), /closed/i);
  assert.doesNotMatch(lines(await engine.render('Pane')).join('\n'), /delegate interrupted/);
});

await test('Hide preserves the failed build and its files, and expires when that build retries', async () => {
  const stateHome = path.join(tmp, 'hidden-build');
  const env = { ...baseEnv, DIFFTWICE_HOME: stateHome };
  // The fake implements part of the task but returns an unreadable reply. A retry in the
  // same round will fail with exactly the same error before the pane polls again.
  scriptCodex([
    { reply: { summary: 'Earlier audit complete', findings: [] } },
    { write: { 'partial.txt': 'keep these edits\n' }, reply: null },
    { reply: null },
    { reply: { summary: 'Ready for review', responses: [], questions: [] } },
  ]);
  const audit = twice(['start', '--kind', 'audit', '--subject', '-'], '# Earlier audit\n', env);
  assert.equal(audit.code, 0, audit.err);
  const spec = "# Partial build\n\n## Owner's request\n\nWrite partial.txt.\n";
  const start = twice(['start', '--kind', 'build', '--subject', '-'], spec, env);
  assert.equal(start.code, 1, start.err);
  const sid = /retry --session (\S+)/.exec(start.err)?.[1];
  assert.ok(sid, start.err);
  const sessionDir = path.join(stateHome, sid);
  const ledger = path.join(sessionDir, 'state.json');
  const bytes = fs.readFileSync(ledger);
  const files = fs.readdirSync(sessionDir).sort();
  const failed = JSON.parse(bytes);
  assert.equal(failed.phase, 'codex-failed');
  const { worktree, branch } = failed.subject;
  const partial = path.join(worktree, 'partial.txt');
  const engineOptions = { env, cwd: repo, options: { language: 'en' } };
  const engine = await boot(compiled, engineOptions);
  const pane = await engine.render('Pane');
  assert.equal(byKey(pane, 'hide')?.props.label, 'Hide');
  assert.equal(byKey(pane, 'dismiss'), undefined);
  assert.notEqual(await engine.render('AbovePrompt'), BELOW);
  assert.notEqual(await engine.render('SessionMode'), BELOW);
  await engine.press(pane, `task-${sid}`);
  assert.equal(engine.atoms.get('difftwice:focus'), sid);
  await engine.press(await engine.render('Pane'), 'hide');
  const toast = engine.toasts.at(-1);
  assert.ok(toast.includes(branch), toast);
  for (const word of [/branch/i, /worktree/i, /kept|keep|preserv/i, /Claude/, /retry/i, /discard/i]) assert.match(toast, word);
  assert.ok(!engine.procs.some((cmd) => cmd.includes('/scripts/difftwice.mjs ')));
  assert.deepEqual(fs.readFileSync(ledger), bytes);
  assert.deepEqual(fs.readdirSync(sessionDir).sort(), files);
  assert.equal(fs.readFileSync(partial, 'utf8'), 'keep these edits\n');
  git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
  assert.equal(engine.atoms.get('difftwice:focus'), '');
  const assertHidden = async (e) => {
    const pane = await openDetails(e);
    assert.ok(paneText(pane).includes(sessionId(audit.out)), 'focus falls back to the earlier audit');
    assert.equal(byKey(pane, `task-${sid}`), undefined);
    assert.equal(byKey(pane, 'hide'), undefined);
    assert.equal(await e.render('AbovePrompt'), BELOW);
    assert.equal(await e.render('SessionMode'), BELOW);
  };
  await assertHidden(engine);
  const reload = await boot(compiled, { ...engineOptions, initialState: engine.atoms });
  await assertHidden(reload);
  assert.ok((await reload.prompt('Retry the build.')).context?.join('').includes(sid),
    'Claude still receives the hidden session ID when the owner asks to retry it');

  const retry = twice(['retry', '--session', sid], '', env);
  assert.equal(retry.code, 1, retry.err);
  assert.equal(JSON.parse(fs.readFileSync(ledger)).pending.error, failed.pending.error);
  await reload.tick();
  const again = await reload.render('Pane');
  assert.equal(byKey(again, 'hide')?.props.label, 'Hide');
  assert.notEqual(await reload.render('AbovePrompt'), BELOW);
  assert.notEqual(await reload.render('SessionMode'), BELOW);
  await reload.press(again, 'hide');
  await assertHidden(reload);

  const success = twice(['retry', '--session', sid], '', env);
  assert.equal(success.code, 0, success.err);
  await reload.tick();
  const reviewed = await reload.render('Pane');
  assert.ok(byKey(reviewed, `task-${sid}`), 'the successful retry is listed again');
  assert.equal(byKey(reviewed, 'hide'), undefined);
  assert.deepEqual(await footer(reload), ['[DiffTwice r1 🔍]']);
  assert.ok(!reload.procs.some((cmd) => cmd.includes('/scripts/difftwice.mjs ')));
});

await test('old active build survives hundreds of newer ledgers in guard, Stop and context', async () => {
  const { engine, sid, write, stateHome } = await languageEngine({ language: 'en' });
  const build = buildOf('long-running');
  write({ ...build, phase: 'awaiting-review', updatedAt: ago(6 * 3600_000) });
  const file = path.join(stateHome, sid, 'state.json');
  fs.utimesSync(file, new Date(ago(6 * 3600_000)), new Date(ago(6 * 3600_000)));
  for (let i = 0; i < 200; i++) {
    const id = `20991231-235959-${i.toString(16).padStart(4, '0')}`;
    fs.mkdirSync(path.join(stateHome, id));
    fs.writeFileSync(path.join(stateHome, id, 'state.json'), JSON.stringify({
      id, cwd: repo, kind: 'audit', phase: 'done', updatedAt: ago(20 * 60_000),
    }));
  }
  assert.ok((await engine.bash(`git -C "${build.cwd}" push`)).deny?.includes(sid));
  assert.ok((await engine.stop()).block?.includes(sid));
  assert.ok((await engine.prompt('Progress?')).context?.join('').includes(sid));
  const before = engine.reads.length;
  await engine.tick();
  assert.equal(engine.reads.slice(before).filter((f) => f.endsWith('/state.json')).length, 0);
  write({ ...build, phase: 'awaiting-review', updatedAt: ago(13 * 3600_000) });
  await engine.tick();
  assert.equal((await engine.bash(`git -C "${build.cwd}" push`)).result, 'core reached');
  assert.equal((await engine.prompt('Progress?')).context, undefined);
});

await test('migrated build and ownerless review recognize both symlink spellings', async () => {
  const { engine, sid, write, stateHome } = await languageEngine({ language: 'en' });
  const alias = stateHome + '-legacy';
  fs.symlinkSync(stateHome, alias);
  const physical = path.join(stateHome, sid, 'worktree');
  const legacy = path.join(alias, sid, 'worktree');
  fs.mkdirSync(path.join(physical, 'sub'), { recursive: true });
  for (const [root, target] of [[legacy, physical], [physical, legacy]]) {
    write({ kind: 'build', cwd: root, subject: { repo, branch: 'codex-duet/old', worktree: root }, phase: 'awaiting-review' });
    engine.setCwd(path.join(target, 'sub'));
    await engine.tick();
    assert.ok((await engine.bash('git commit')).deny?.includes(sid));
    assert.ok((await engine.bash(`git -C "${target}" stash`)).deny?.includes(sid));
    assert.ok((await engine.bash(`mkdir -p "${target}/new"; git -C "${target}/new" push`)).deny?.includes(sid));
    assert.equal((await engine.bash(`git -C "${elsewhere}" push`)).result, 'core reached');
  }
  const link = path.join(stateHome, 'via-subdir');
  fs.symlinkSync(path.join(physical, 'sub'), link);
  assert.ok((await engine.bash(`git -C "${link}/.." push`)).deny?.includes(sid));
  write({ owner: null, cwd: legacy });
  await engine.tick();
  engine.setCwd(physical);
  await engine.bash(`${RUNNER} status --session ${sid}`);
  assert.ok((await engine.stop()).block?.includes(sid));
  assert.ok((await engine.prompt('Progress?')).context?.join('').includes(sid));
});

await test('each live Claude session imports its own pane choices once across a shared store', async () => {
  const env = { DIFFTWICE_HOME: path.join(tmp, 'two-panes') };
  const store = new Map();
  for (const sessionId of ['claude-a', 'claude-b']) {
    const choices = { [sessionId + ':C1']: 'claude' };
    const initialState = new Map([['agent-duet:focus', sessionId], ['agent-duet:choices', choices],
      ['agent-duet:expanded', { [sessionId]: true }]]);
    const args = { env, cwd: repo, initialState, sessionId, store };
    if (sessionId === 'claude-b') initialState.set('agent-duet:prefs', { sound: false });
    const engine = await boot(compiled, args);
    assert.equal(engine.atoms.get('difftwice:focus'), sessionId);
    assert.deepEqual(engine.atoms.get('difftwice:choices'), choices);
    assert.deepEqual(engine.atoms.get('difftwice:expanded'), { [sessionId]: true });
    if (sessionId === 'claude-b') assert.equal(engine.atoms.get('difftwice:prefs').sound, false);
    initialState.set('difftwice:focus', '');
    initialState.set('difftwice:choices', {});
    const reload = await boot(compiled, args);
    assert.equal(reload.atoms.get('difftwice:focus'), '');
    assert.deepEqual(reload.atoms.get('difftwice:choices'), {});
  }
});

await test('Stop refuses a live unrelated PID and a stale button without sending TERM', async () => {
  const { engine, sid, write, stateHome } = await languageEngine({ language: 'en' });
  const lock = path.join(stateHome, sid, 'lock');
  write({ phase: 'awaiting-codex', pending: { round: 2, startedAt: ago(1000), stopRequests: true } });
  fs.writeFileSync(lock, String(process.pid)); // the test process is alive but owns no runner lock
  await engine.tick();
  const pane = await engine.render('Pane');
  const result = await engine.command('difftwice', 'stop');
  assert.doesNotMatch(result.text, /Stopping/);
  assert.match(result.text, /verify|belongs|ownership/i);
  assert.ok(result.text.endsWith(`\nnode ${RUNNER} stop --session ${sid}`));
  fs.writeFileSync(lock, '0');
  if (nodes(pane).some((n) => n.props.key === 'stop')) await engine.press(pane, 'stop');
  assert.ok(!engine.procs.some((cmd) => cmd.startsWith('kill') || cmd.includes(' stop --session ')));
});

await test('Stop with an empty lock verifies the attempt and shows the CLI refusal and manual command', async () => {
  for (const language of ['en', 'ru', 'zh']) {
    let exitCode = 2;
    const calls = [];
    const reason = 'cannot safely stop process group 456: its leader is gone\n  789 node';
    const { engine, sid, write, stateHome } = await languageEngine({ language }, {}, undefined, {
      onProcess(argv, options) {
        if (argv[2] !== 'stop') return;
        calls.push(options.env.DIFFTWICE_STOP_ATTEMPT);
        return { exitCode, stdout: '', stderr: reason };
      },
    });
    const pending = { round: 2, startedAt: ago(1000), stopRequests: true };
    write({ phase: 'awaiting-codex', pending });
    fs.writeFileSync(path.join(stateHome, sid, 'lock'), '');
    await engine.tick();
    const stop = async () => (await engine.command('difftwice', 'stop')).text;
    const refusal = await stop();
    assert.match(refusal, /remaining processes|оставшиеся процессы|剩余进程/);
    assert.ok(refusal.endsWith(`${reason}\nnode ${RUNNER} stop --session ${sid}`), refusal);
    assert.deepEqual(calls, [JSON.stringify(['claude-me', 2, 'startedAt', pending.startedAt])]);
    exitCode = 4;
    assert.match(await stop(), /in time|отведённое время|未及时/);
    for (const change of [{ owner: 'other' }, { phase: 'queued' }, { pending: { ...pending, round: 3 } },
      { pending: { ...pending, startedAt: ago(100) } }, { pending: { ...pending, stopRequests: false } }]) {
      write({ phase: 'awaiting-codex', pending, ...change });
      assert.ok((await stop()).includes(`stop --session ${sid}`));
    }
    assert.equal(calls.length, 2);
    assert.ok(!engine.procs.some(cmd => cmd.startsWith('kill')));
  }
});

for (const action of ['stop', 'close']) await test(`/difftwice ${action} after SIGKILL verifies the surviving group`, async () => {
  const stateHome = path.join(tmp, `crashed-runner-${action}`);
  const script = path.join(tmp, 'crash-script.json');
  const calls = path.join(tmp, 'crash-calls.json');
  fs.rmSync(calls, { force: true });
  const env = { ...baseEnv, DIFFTWICE_HOME: stateHome, FAKE_CODEX_SCRIPT: script,
    FAKE_CODEX_STATE: calls, DIFFTWICE_KILL_GRACE_MS: '150', DIFFTWICE_TIMEOUT_MS: '15000' };
  fs.writeFileSync(script, JSON.stringify([{ hang: true, started: true, probePid: true }, turn('approve', [])]));
  const runner = spawn(process.execPath, [TWICE, 'start', '--kind', 'code'], { cwd: repo, env, stdio: 'ignore' });
  const active = pid => {
    try { process.kill(pid, 0); return true; } catch { return false; }
  };
  let delegate, leader;
  try {
    await waitFor(() => fs.existsSync(calls) && fs.statSync(calls).size > 0, 5000);
    const id = fs.readdirSync(stateHome).find(entry => fs.existsSync(path.join(stateHome, entry, 'state.json')));
    const state = () => JSON.parse(fs.readFileSync(path.join(stateHome, id, 'state.json'), 'utf8'));
    await waitFor(() => state().pending?.promptDelivered);
    delegate = JSON.parse(fs.readFileSync(calls, 'utf8')).calls[0].pid;
    const { pending } = state();
    leader = pending.delegate.pid;
    runner.kill('SIGKILL');
    await waitFor(() => runner.signalCode === 'SIGKILL');
    assert.ok(active(delegate));
    let expected;
    const engine = await boot(compiled, { env, cwd: repo, options: { language: 'en' },
      onProcess(argv, options) { if (argv[2] === 'stop') expected = options.env.DIFFTWICE_STOP_ATTEMPT; },
    });
    assert.ok(byKey(await engine.render('Pane'), 'stop'));
    assert.equal((await engine.bash('git commit')).result, 'core reached');
    if (action === 'close') {
      const other = await boot(compiled, { env, cwd: repo, sessionId: 'other', options: { language: 'en' } });
      assert.match((await other.command('difftwice', `close ${id}`)).text, /Closed review.*report.md/);
      assert.equal(state().phase, 'discarded');
      assert.equal(state().owner, 'claude-me');
      assert.equal((await engine.bash('git commit')).result, 'core reached');
      assert.ok(!active(delegate) && !active(-leader));
      return;
    }
    const stopped = await engine.command('difftwice', 'stop');
    assert.match(stopped.text, /Stopped round 1/);
    assert.equal(expected, JSON.stringify(['claude-me', 1, 'startedAt', pending.startedAt]));
    assert.ok(!engine.procs.some(cmd => cmd.startsWith('kill')));
    assert.ok(!active(delegate) && !active(-leader));
    assert.equal(state().phase, 'codex-failed');
    assert.equal(state().pending.round, 1);
    assert.equal(state().pending.threadId, pending.threadId);
    const retry = twice(['retry', '--session', id], '', env);
    assert.equal(retry.code, 0, retry.err);
    assert.equal(state().round, 1);
    assert.equal(state().rounds.length, 1);
  } finally {
    if (runner.exitCode === null && runner.signalCode === null) runner.kill();
    await waitFor(() => runner.exitCode !== null || runner.signalCode !== null, 5000);
    for (const pid of [delegate, leader]) if (pid && active(pid)) process.kill(pid, 'SIGKILL');
  }
});

await test('Stop selects the focused queued runner and revalidates the running pane button', async () => {
  const stateHome = path.join(tmp, 'stop-runners');
  const children = [];
  const pluginAlias = path.join(tmp, 'installed plugin');
  fs.symlinkSync(path.dirname(path.dirname(TWICE)), pluginAlias);
  const env = { ...baseEnv, DIFFTWICE_HOME: stateHome, DIFFTWICE_MAX_PARALLEL: '1',
    DIFFTWICE_QUEUE_POLL_MS: '25', DIFFTWICE_KILL_GRACE_MS: '100', DIFFTWICE_TIMEOUT_MS: '15000',
    FAKE_CODEX_SCRIPT: path.join(tmp, 'stop-script.json'), FAKE_CODEX_STATE: path.join(tmp, 'stop-calls.json') };
  fs.writeFileSync(env.FAKE_CODEX_SCRIPT, JSON.stringify([{ hang: true, started: true }]));
  const records = () => fs.existsSync(stateHome) ? fs.readdirSync(stateHome).flatMap((id) => {
    try { return [JSON.parse(fs.readFileSync(path.join(stateHome, id, 'state.json'), 'utf8'))]; } catch { return []; }
  }) : [];
  const start = async (phase) => {
    const child = spawn(process.execPath, [path.join(pluginAlias, 'scripts', 'difftwice.mjs'), 'start', '--kind', 'code'], { cwd: repo, env, stdio: 'ignore' });
    children.push(child);
    await waitFor(() => records().some((s) => s.phase === phase), 4000);
    return records().find((s) => s.phase === phase).id;
  };
  try {
    const running = await start('awaiting-codex');
    const queued = await start('queued');
    const ledger = path.join(stateHome, running, 'state.json');
    const newest = new Date(Date.now() + 1000);
    fs.utimesSync(ledger, newest, newest);
    let duringStop;
    let alreadyEnded = true;
    const engine = await boot(compiled, { env, cwd: repo, options: { language: 'en' }, stopChildren: children,
      onProcess: ([program, , command]) => {
        if (program === 'node' && command === 'stop' && alreadyEnded) return { exitCode: 3, stdout: '', stderr: 'already ended' };
        if (program === 'ps' && duringStop) {
          duringStop();
          duringStop = undefined;
        }
      },
    });
    assert.equal(engine.atoms.get('difftwice:view').id, running, 'the default differs from the row to cancel');
    assert.match((await engine.command('difftwice', `close ${running}`)).text, /running.*press Stop/);
    assert.ok(records().some(s => s.id === running && s.phase === 'awaiting-codex'));
    await engine.reset('after-clear', 'clear');
    const select = async (id) => engine.press(await engine.render('Pane'), `task-${id}`);
    await select(running);
    const runningPane = await engine.render('Pane');
    const previous = fs.readFileSync(ledger, 'utf8');
    const changed = JSON.parse(previous);
    changed.pending.startedAt = ago(60_000); // same PID and round number, different attempt
    writeLedger(ledger, JSON.stringify(changed));
    await engine.press(runningPane, 'stop');
    assert.match(engine.toasts.at(-1), /verify/);
    writeLedger(ledger, previous);
    // Even a real runner from the same project cannot be stopped using another session's lock.
    const queuedLock = path.join(stateHome, queued, 'lock');
    fs.writeFileSync(queuedLock, String(children[0].pid));
    const mixed = await boot(compiled, { env, cwd: repo, options: { language: 'en' }, stopChildren: children });
    await mixed.press(await mixed.render('Pane'), `task-${queued}`);
    assert.match((await mixed.command('difftwice', 'stop')).text, /verify/);
    fs.writeFileSync(queuedLock, String(children[1].pid));
    await select(queued);
    assert.match((await engine.command('difftwice', 'stop')).text, /There is no Codex round to stop/);
    alreadyEnded = false;
    const stopped = await engine.command('difftwice', 'stop');
    assert.match(stopped.text, /Stopped round 1/);
    assert.ok(engine.procs.some(cmd => cmd.endsWith(`stop --session ${queued}`)));
    await waitFor(() => records().some((s) => s.id === queued && s.phase === 'codex-failed'));
    assert.ok(records().some((s) => s.id === running && s.phase === 'awaiting-codex'));
    const signals = () => engine.procs.filter((cmd) => cmd.startsWith('kill -TERM'));
    assert.deepEqual(signals(), []);
    await waitFor(() => children[1].exitCode !== null);
    fs.rmSync(path.join(stateHome, queued), { recursive: true });

    const lock = path.join(stateHome, running, 'lock');
    const pid = fs.readFileSync(lock, 'utf8');
    const times = fs.statSync(lock);
    fs.utimesSync(lock, times.atime, new Date(ago(60_000))); // a new process using an old lock's PID
    await engine.press(runningPane, 'stop');
    assert.match(engine.toasts.at(-1), /verify/);
    fs.utimesSync(lock, times.atime, times.mtime);

    const otherScripts = path.join(tmp, 'different plugin', 'scripts');
    fs.mkdirSync(otherScripts, { recursive: true });
    const otherRunner = path.join(otherScripts, 'difftwice.mjs');
    fs.writeFileSync(otherRunner, `import { openSync } from 'node:fs';
      openSync(process.argv[3], 'r+'); process.send('ready'); setInterval(() => {}, 1000);`);
    const other = spawn(process.execPath, [otherRunner, 'start', lock, TWICE, 'retry', '--session', running],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    children.push(other);
    let ready = false;
    other.once('message', () => { ready = true; });
    await waitFor(() => ready); // holds a read/write FD on the same inode, without owning its lock
    fs.writeFileSync(lock, String(other.pid)); // stale pane, then a fresh view with an unrelated live PID
    await engine.press(runningPane, 'stop');
    assert.match(engine.toasts.at(-1), /verify/);
    const fresh = await boot(compiled, { env, cwd: repo, options: { language: 'en' }, stopChildren: children });
    assert.match((await fresh.command('difftwice', 'stop')).text, /verify/);
    assert.equal(other.signalCode, null);
    fs.writeFileSync(lock, pid);
    const foreign = await boot(compiled, { env, cwd: repo, options: { language: 'en' }, sessionId: 'claude-other', stopChildren: children });
    assert.match((await foreign.command('difftwice', 'stop')).text, /another Claude session/);
    assert.ok(!nodes(await foreign.render('Pane')).some((n) => n.props.key === 'stop'));
    duringStop = () => fs.writeFileSync(lock, String(other.pid));
    await engine.press(runningPane, 'stop');
    assert.match(engine.toasts.at(-1), /verify/);
    fs.writeFileSync(lock, pid);
    duringStop = () => writeLedger(ledger, JSON.stringify(changed));
    await engine.press(runningPane, 'stop');
    assert.match(engine.toasts.at(-1), /verify/);
    writeLedger(ledger, previous);
    duringStop = () => {
      // A running turn observes a model and rewrites its ledger while Stop checks its process.
      const state = JSON.parse(fs.readFileSync(ledger, 'utf8'));
      delete state.pending.stopRequests; // simulate an older runner
      state.pending.codexModel = { model: 'observed-during-the-turn' };
      writeLedger(ledger, JSON.stringify(state));
    };
    await engine.press(runningPane, 'stop');
    assert.match(engine.toasts.at(-1), /Stopping round 1/);
    assert.equal(duringStop, undefined, 'the model update ran during the process check');
    assert.deepEqual(signals(), [`kill -TERM ${pid}`]);
    await waitFor(() => records().some((s) => s.id === running && s.phase === 'codex-failed'));
  } finally {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
    await waitFor(() => children.every((c) => c.exitCode !== null || c.signalCode !== null), 5000);
  }
});

await test('a round of another cached version is shown as running and can be stopped', async () => {
  const cache = path.join(tmp, 'plugin cache', 'agent-duet'), stateHome = path.join(tmp, 'older-round');
  const older = olderPlugin(path.join(cache, 'agent-duet', '0.24.1')), root = path.join(cache, 'difftwice', '0.25.0');
  for (const name of ['scripts', 'prompts', 'schemas']) fs.cpSync(path.join(HERE, '..', name), path.join(root, name), { recursive: true });
  const env = { ...baseEnv, DIFFTWICE_HOME: stateHome, DIFFTWICE_KILL_GRACE_MS: '100', DIFFTWICE_TIMEOUT_MS: '15000',
    FAKE_CODEX_SCRIPT: path.join(tmp, 'older-script.json'), FAKE_CODEX_STATE: path.join(tmp, 'older-calls.json') };
  fs.writeFileSync(env.FAKE_CODEX_SCRIPT, JSON.stringify([{ hang: true, started: true }]));
  const child = spawn(process.execPath, [older, 'start', '--kind', 'code'], { cwd: repo, env, stdio: 'ignore' });
  try {
    const state = () => {
      const id = fs.existsSync(stateHome) && fs.readdirSync(stateHome).find((name) => /^\d{8}-/.test(name));
      try { return JSON.parse(fs.readFileSync(path.join(stateHome, id, 'state.json'), 'utf8')); } catch { return {}; }
    };
    await waitFor(() => state().phase === 'awaiting-codex' && fs.existsSync(env.FAKE_CODEX_STATE), 4000);
    // The folder that holds the cache can be a link, and one of the versions installed through it.
    const link = path.join(tmp, 'linked cache');
    fs.symlinkSync(path.dirname(cache), link);
    let engine;
    for (const plugin of [root.replace(path.dirname(cache), link), root]) {
      engine = await boot(compiled, { env, cwd: repo, root: plugin, options: { language: 'en' }, stopChildren: [child] });
      const view = engine.atoms.get('difftwice:view');
      assert.deepEqual([view.runningRound, view.isProcessGone], [1, false], plugin);
    }
    assert.match((await engine.command('difftwice', 'stop')).text, /^Stopped round 1/);
    assert.equal(state().pending.errorKind, 'stopped');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await waitFor(() => child.exitCode !== null || child.signalCode !== null, 5000);
  }
});

const requestEscalation = {
  phase: 'escalated', round: 2, issues: { C1: issue('C1', 'open', 'low', { title: 'Name capitalization' }) },
  decision: { action: 'escalate', cause: 'request-check', issues: [], reason: 'Export is missing',
    requestCheckRounds: { reviewer: 1 } },
  rounds: [
    { n: 1, verdict: 'revise', request_check: { status: 'narrowed', notes: 'JSON export is required' } },
    { n: 2, verdict: 'approve', request_check: { status: 'unclear', notes: 'More details needed' } },
  ],
};

await test('the guard and /difftwice close distinguish pending and sent request decisions with no issue ids', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  write(requestEscalation);
  assert.match((await engine.bash('git commit')).deny, /owner must decide/);
  await engine.press(await engine.render('Pane'), 'request-accept');
  assert.match((await engine.bash('git commit')).deny, /already sent the decision/);
  assert.match((await engine.command('difftwice', 'close')).text, /Sent to Claude ·/);
});

const sideLabels = {
  en: ['Codex is right', 'Claude is right'],
  ru: ['Прав Codex', 'Прав Claude'],
  zh: ['Codex 是对的', 'Claude 是对的'],
};
const wideOutcome = '**保留原始名称**'.repeat(5);
const choice = (text) => ({ text, round: 1 });
const quoted = (language, text) => language === 'ru' ? `«${text}»` : `“${text}”`;

await test('the demo ignores pending picks, sends and request hotkeys from earlier cards', async () => {
  for (const rejectRich of [false, true]) {
    const { engine, sid, write } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
    const draw = () => engine.render('Pane', { surface: 'terminal' });
    const snapshot = () => structuredClone([engine.atoms.get('difftwice:escalations'), engine.submitted, engine.toasts]);
    write(escalation('C1', 'C2'));
    await engine.tick();
    await engine.press(await draw(), 'pick-codex-C1');
    const old = await draw();
    const pending = snapshot();
    await engine.command('difftwice', 'demo');
    await engine.press(old, 'pick-claude-C2');
    assert.deepEqual(snapshot(), pending);
    await engine.press(old, 'send-decisions');
    assert.deepEqual(snapshot(), pending);
    const demo = await draw();
    await Promise.all([engine.press(old, 'pick-claude-C2'), engine.press(demo, `task-${sid}`)]);
    assert.deepEqual(snapshot(), pending, 'leaving the demo during a late press cannot revive it');
    await engine.press(await draw(), 'pick-claude-C2');
    await engine.press(await draw(), 'send-decisions');
    assert.equal(engine.submitted.length, 1);
    assert.deepEqual(engine.atoms.get('difftwice:escalations')[sid].sent, { C1: 'codex', C2: 'claude' });

    write(requestEscalation);
    await engine.tick();
    const card = await draw();
    const request = snapshot();
    await engine.command('difftwice', 'demo');
    if (rejectRich) await engine.press(card, 'request-require');
    else await engine.hotkey(card, '1');
    assert.deepEqual(snapshot(), request);
    await engine.press(await draw(), 'leave-demo');
    await engine.press(await draw(), 'request-require');
    assert.equal(engine.submitted.length, 2);
  }
});

await test('a same-round review without an outcome drops a pending pick even if the outcome returns', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'en' });
  const pair = { codex: choice('Keep data'), claude: choice('Export data') };
  const history = [
    { by: 'codex', round: 1, action: 'disputed', choice: pair.codex.text },
    { by: 'claude', round: 1, status: 'open', choice: pair.claude.text },
  ];
  const show = async () => {
    write({ ...buildOf('case'), ...escalation('C1', 'C2'), issues: {
      C1: disputedIssue('C1', { choices: pair, history }), C2: disputedIssue('C2'),
    } });
    await engine.tick();
    return engine.render('Pane');
  };
  await engine.press(await show(), 'pick-claude-C1');
  const selected = await engine.render('Pane');
  assert.match(byKey(selected, 'send-decisions').props.label, /1\/2/);
  history.push({ by: 'claude', round: 1, status: 'open', reply: 'Still checking the export.' });
  const updated = await show();
  assert.deepEqual(engine.atoms.get('difftwice:escalations')[sid].picked, {});
  assert.doesNotMatch(paneText(updated), /Export data/);
  assert.match(paneText(updated), /Keep data/);
  await engine.press(selected, 'send-decisions');
  history.push({ by: 'claude', round: 1, status: 'open', choice: pair.claude.text });
  const restored = await show();
  assert.match(byKey(restored, 'pick-claude-C1').props.label, /Export data/);
  assert.match(byKey(restored, 'send-decisions').props.label, /0\/2/);
  await engine.press(restored, 'send-decisions');
  assert.deepEqual(engine.submitted, []);
});

await test('a revised outcome in the same round needs a fresh pick and cannot rewrite a receipt', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const item = (id, text) => disputedIssue(id, { choices: { codex: choice('Keep data'), claude: choice(text) } });
  const show = async (text) => {
    write({ ...buildOf('case'), ...escalation('C1', 'C2'), issues: { C1: item('C1', text), C2: item('C2', text) } });
    await engine.tick();
    return engine.render('Pane');
  };
  await engine.press(await show('Export data'), 'pick-claude-C1');
  await engine.press(await engine.render('Pane'), 'send-decisions');
  await engine.press(await engine.render('Pane'), 'pick-claude-C2');
  const updated = await show('Delete data');
  assert.match(paneText(byKey(updated, 'esc-C1')), /Sent to Claude.*Export data/);
  assert.match(byKey(updated, 'send-decisions').props.label, /0\/1/);
  await engine.press(updated, 'send-decisions');
  assert.equal(engine.submitted.length, 1);
  await engine.press(updated, 'pick-claude-C2');
  await engine.press(await engine.render('Pane'), 'send-decisions');
  assert.equal(engine.submitted.length, 2);
  assert.match(engine.submitted[1], /C2:.*“Delete data”/);
});

await test('long request labels with the same prefix remain distinct and send the full choice', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const [first, last] = requestEscalation.rounds;
  const require = 'Export all customer records with emails';
  const accept = 'Export all customer records without IDs';
  write({ ...requestEscalation, rounds: [{ ...first, request_check: { ...first.request_check, require, accept } }, last] });
  await engine.tick();
  for (const bodyColumns of [44, 80]) {
    const pane = await engine.render('Pane', { surface: 'terminal', bodyColumns });
    const a = byKey(pane, 'request-require').props.label;
    const b = byKey(pane, 'request-accept').props.label;
    assert.notEqual(a, b);
    for (const [label, full] of [[a, require], [b, accept]]) {
      assert.ok(cells(label) + 9 <= bodyColumns);
      assert.ok(paneText(pane).includes(full));
      if (label !== full) assert.ok(label.includes('…'));
    }
  }
  await engine.hotkey(await engine.render('Pane'), '2');
  assert.ok(engine.submitted[0].includes(quoted('en', accept)));
});

for (const [language, requireLabel, acceptLabel, sent, hint] of [
  ['en', 'Require the request', 'Accept as is', 'Sent to Claude', 'Or tell Claude in your own words'],
  ['ru', 'Выполнить требование', 'Принять как есть', 'Отправлено Claude', 'Или ответь Claude своими словами'],
  ['zh', '落实需求', '接受现状', '已发送给 Claude', '也可以用自己的话告诉 Claude'],
]) {
  await test(`the request question appears in the band, footer, widget and toast (${language})`, async () => {
    const { engine, write } = await languageEngine({ language });
    const request = { en: /request/i, ru: /запрос/i, zh: /需求|请求/ }[language];
    write(requestEscalation);
    await engine.tick();
    assert.match(engine.toasts.at(-1), request);
    assert.doesNotMatch(engine.toasts.at(-1), /C1/);
    for (const surface of ['terminal', 'desktop', 'mobile']) {
      for (const [component, placement] of [['AbovePrompt', 'dock'], ['SessionMode', 'dock'], ['Pane', 'widget']]) {
        const label = paneText(await engine.render(component, { surface, placement }));
        assert.match(label, request, `${surface} ${component}: ${label}`);
        assert.doesNotMatch(label, /C1/);
      }
    }
  });

  for (const surface of ['terminal', 'desktop', 'mobile']) {
    const bodyColumns = surface === 'mobile' ? 44 : 80;
    for (const build of [false, true]) {
      await test(`the last ${build ? 'build' : 'review'} round needs every decision and explicit consent (${language}, ${surface})`, async () => {
        const close = build ? 'codex' : 'claude';
        const change = build ? 'claude' : 'codex';
        for (const allow of [false, true]) {
          const { engine, write, sid } = await languageEngine({ language });
          write({ ...(build ? buildOf('limit') : {}), phase: 'escalated', maxRounds: 1,
            decision: { action: 'escalate', cause: 'round-limit', issues: ['C1', 'C2'], reason: 'round limit 1 reached' },
            issues: { C1: disputedIssue('C1'), C2: disputedIssue('C2') },
          });
          await engine.tick();
          const draw = () => engine.render('Pane', { surface, bodyColumns });
          await engine.press(await draw(), `pick-${close}-C1`);
          const partial = await draw();
          assert.equal(byKey(partial, 'send-decisions'), undefined);
          assert.match(paneText(byKey(partial, 'picks-left')), /1/);
          await engine.press(partial, `pick-${close}-C2`);
          let ready = await draw();
          const final = byKey(ready, 'send-decisions').props.label;
          if (allow) {
            await engine.press(ready, `pick-${change}-C1`);
            // A queued click on the previous final button cannot authorize another round.
            await engine.press(ready, 'send-decisions');
            ready = await draw();
            const label = byKey(ready, 'send-decisions').props.label;
            assert.notEqual(label, final);
            assert.match(label, /2/);
          }
          assert.equal(byKey(ready, 'picks-left'), undefined);
          const roundHint = { en: /reply in your own words/, ru: /ответь своими словами/, zh: /用自己的话回复/ }[language];
          assert.ok(nodes(ready).some((n) => n.type === 'Text' && n.props.dimColor && roundHint.test(paneText(n))));
          assert.deepEqual(engine.submitted, []);
          await engine.press(ready, 'send-decisions');
          await engine.press(ready, 'send-decisions');
          assert.equal(engine.submitted.length, 1);
          const [message] = engine.submitted;
          assert.ok(message.startsWith(`difftwice ${sid}:`));
          assert.match(message, build ? /C2:.*status withdrawn, owner: true/ : /C2:.*owner-decided/);
          if (allow) {
            assert.match(message, /--max-rounds 2\b/);
            assert.match(message, build ? /C1:.*Claude.*owner: true/ : /C1:.*fixed/);
            if (build) assert.match(message, LANGUAGE_TEXT[language].ownerMarker);
          } else {
            assert.doesNotMatch(message, /--max-rounds/);
            assert.match(message, build ? /C1:.*status withdrawn, owner: true/ : /C1:.*owner-decided/);
          }
          const sentPane = await draw();
          assert.equal(byKey(sentPane, 'send-decisions'), undefined);
          assert.ok(byKey(sentPane, 'round-receipt'));
          assert.equal(engine.atoms.get('difftwice:view').maxRounds, 1);
        }
      });
    }

    await test(`the remaining budget controls single and partial decisions (${language}, ${surface})`, async () => {
      const { engine, write } = await languageEngine({ language });
      const draw = () => engine.render('Pane', { surface, bodyColumns });
      const state = { kind: 'plan', maxRounds: 1, phase: 'escalated', issues: { C1: disputedIssue('C1') } };
      write({ ...state, decision: { action: 'escalate', cause: 'round-limit', issues: ['C1'], reason: 'round limit 1 reached' } });
      await engine.tick();
      await engine.press(await draw(), 'pick-codex-C1');
      assert.deepEqual(engine.submitted, []);
      await engine.press(await draw(), 'send-decisions');
      assert.match(engine.submitted[0], /--max-rounds 2\b/);
      write({ ...state, ...escalation('C1'), maxRounds: 2 });
      await engine.tick();
      await engine.press(await draw(), 'pick-codex-C1');
      assert.equal(engine.submitted.length, 2);
      assert.doesNotMatch(engine.submitted[1], /--max-rounds/);
      write({ ...escalation('C1', 'C2'), round: 2, maxRounds: 3 });
      await engine.tick();
      await engine.press(await draw(), 'pick-claude-C1');
      await engine.press(await draw(), 'send-decisions');
      assert.equal(engine.submitted.length, 3);
      assert.match(engine.submitted[2], /C1:.*owner-decided/);
      assert.doesNotMatch(engine.submitted[2], /C2:|--max-rounds/);
    });

    await test(`requiring the request at the limit grants one round and accepting it grants none (${language}, ${surface})`, async () => {
      for (const [digit, label] of [['1', requireLabel], ['2', acceptLabel]]) {
        const { engine, write } = await languageEngine({ language });
        write({ ...requestEscalation, maxRounds: 2 });
        await engine.tick();
        const draw = () => engine.render('Pane', { surface, bodyColumns });
        const pane = await draw();
        assert.match(paneText(byKey(pane, 'request-check')), /3/);
        await engine.hotkey(pane, digit);
        assert.equal(engine.submitted.length, 1);
        const [message] = engine.submitted;
        assert.ok(message.includes(label));
        if (digit === '1') assert.match(message, /--max-rounds 3\b/);
        else {
          assert.doesNotMatch(message, /--max-rounds|C1/);
          assert.match(message, /request_ruling.*(?:Omit issue sections|без разделов с замечаниями|不要添加问题小节)/);
          assert.doesNotMatch(message, /"responses"/);
        }
        assert.equal(byKey(await draw(), 'request-require'), undefined);
      }
    });

    await test(`one press sends the full plain-text outcome once, even from a clipped button (${language}, ${surface})`, async () => {
      const { engine, write, sid } = await languageEngine({ language });
      const choices = { codex: choice(wideOutcome), claude: choice('Lowercase all') };
      write({ ...escalation('C1'), issues: { C1: issue('C1', 'open', 'high', {
        choices, disputes: 2, author: { action: 'disputed', note: 'Names are identifiers' },
      }) } });
      await engine.tick();
      const pane = await engine.render('Pane', { surface, bodyColumns });
      const card = byKey(pane, 'esc-C1');
      const first = byKey(card, 'pick-codex-C1');
      const second = byKey(card, 'pick-claude-C1');
      assert.equal(first.props.hotkey, '1');
      assert.equal(second.props.hotkey, '2');
      assert.match(paneText(first), /Codex/);
      assert.match(paneText(first), /\*\*保留.*…/);
      assert.match(paneText(second), /Claude/);
      assert.match(paneText(second), /Lowercase all/);
      assert.ok(!lines(card).includes(hint));
      assert.equal(byKey(pane, 'send-decisions'), undefined);
      // Include the card's padding and border, button delimiters and the hotkey.
      for (const button of [first, second]) {
        const row = `│ ${button.props.hotkey}: ${paneText(button)} │`;
        assert.doesNotMatch(row, /[\r\n]/);
        assert.ok(cells(row) <= bodyColumns, row);
      }
      assert.ok(lines(card).join('').includes(wideOutcome));
      assert.ok(!nodes(card).some((n) => n.type === 'Markdown'));
      await Promise.all([engine.hotkey(pane, '1'), engine.press(pane, 'pick-claude-C1')]);
      await engine.hotkey(pane, '2');
      assert.equal(engine.submitted.length, 1);
      const [message] = engine.submitted;
      assert.ok(message.startsWith(`difftwice ${sid}:`));
      assert.match(message, LANGUAGE_TEXT[language].codex);
      assert.ok(message.includes(quoted(language, wideOutcome)), message);
      assert.doesNotMatch(message, /Lowercase all/);
      assert.ok(engine.toasts.at(-1).includes(wideOutcome));
      const receipt = byKey(await engine.render('Pane', { surface, bodyColumns }), 'esc-C1');
      assert.ok(lines(receipt).join('').split(sent)[1]?.includes(wideOutcome));
      assert.ok(!nodes(receipt).some((n) => n.type === 'Button'));
    });

    await test(`a build batch pairs each side with its outcome and falls back per issue (${language}, ${surface})`, async () => {
      const { engine, write } = await languageEngine({ language });
      const choices = { codex: choice('Keep names'), claude: choice('Fold case') };
      write({ ...buildOf('case'), ...escalation('C1', 'C2'), issues: {
        C1: disputedIssue('C1', { choices }),
        C2: disputedIssue('C2', { choices: { codex: choice('Skip validation') } }),
      } });
      await engine.tick();
      const draw = () => engine.render('Pane', { surface, bodyColumns });
      const pane = await draw();
      assert.ok(!lines(byKey(pane, 'esc-C1')).includes(hint));
      assert.ok(!lines(byKey(pane, 'esc-C2')).includes(hint));
      for (const [index, side] of ['codex', 'claude'].entries()) {
        const button = byKey(pane, `pick-${side}-C1`);
        assert.ok(paneText(button).includes(choices[side].text));
        assert.ok(paneText(button).includes(index ? 'Claude' : 'Codex'));
        assert.equal(button.props.hotkey, undefined);
        assert.match(byKey(pane, `pick-${side}-C2`).props.label, index ? /Fix the issue|Исправить|修复问题/ : /Skip validation/);
      }
      await engine.press(pane, 'pick-claude-C1');
      await engine.press(await draw(), 'pick-codex-C2');
      assert.equal(engine.submitted.length, 0);
      const picked = await draw();
      await engine.press(picked, 'send-decisions');
      await engine.press(picked, 'send-decisions');
      assert.equal(engine.submitted.length, 1);
      const [message] = engine.submitted;
      assert.match(message, /C1:.*Claude.*owner: true/);
      assert.ok(message.includes(quoted(language, choices.claude.text)), message);
      assert.match(message, /C2:.*Codex.*status withdrawn, owner: true/);
      assert.doesNotMatch(message, /Keep names/);
      assert.match(message, /Skip validation/);
      const updated = await draw();
      assert.ok(lines(byKey(updated, 'esc-C1')).some((line) => line.includes(sent) && line.includes(choices.claude.text)));
      assert.ok(!lines(updated).includes(hint));
      assert.equal(byKey(updated, 'send-decisions'), undefined);
    });

    await test(`hotkeys and buttons send exactly one request decision, separate from C1 (${language}, ${surface})`, async () => {
      const outcomes = { require: 'Add JSON export', accept: 'Ship CSV only' };
      for (const [digit, label, other, options] of [
        ['1', requireLabel, 'request-accept', {}],
        ['2', acceptLabel, 'request-require', { accept: outcomes.accept }],
        ['1', requireLabel, 'request-accept', outcomes],
        ['2', acceptLabel, 'request-require', outcomes],
      ]) {
        const { engine, write, sid } = await languageEngine({ language });
        const [first, last] = requestEscalation.rounds;
        const current = { ...requestEscalation, updatedAt: new Date().toISOString(),
          rounds: [{ ...first, request_check: { ...first.request_check, ...options } }, last] };
        const named = options === outcomes;
        const chosen = named ? outcomes[digit === '1' ? 'require' : 'accept'] : label;
        write(current);
        await engine.tick();
        const pane = await engine.render('Pane', { surface, bodyColumns });
        const card = byKey(pane, 'request-check');
        assert.equal(byKey(card, 'request-require').props.label, named ? outcomes.require : requireLabel);
        assert.equal(byKey(card, 'request-accept').props.label, named ? outcomes.accept : acceptLabel);
        assert.equal(byKey(card, 'request-require').props.hotkey, '1');
        assert.equal(byKey(card, 'request-accept').props.hotkey, '2');
        assert.equal(lines(card).includes(hint), !named);
        if (!named) assert.equal(lines(card).at(-1), hint);
        assert.equal(byKey(pane, 'pick-claude-C1'), undefined);
        assert.equal(byKey(pane, 'pick-codex-C1'), undefined);
        assert.match(paneText(byKey(pane, 'issue-C1')), /Name capitalization/);
        write({ ...current, ...escalation('C1') });
        await engine.hotkey(pane, digit);
        assert.deepEqual(engine.submitted, []);
        write(current);
        await Promise.all([engine.hotkey(pane, digit), engine.press(pane, other)]);
        await engine.press(pane, other);
        assert.equal(engine.submitted.length, 1);
        const [message] = engine.submitted;
        assert.ok(message.startsWith(`difftwice ${sid}:`), message);
        assert.ok(message.includes(label), message);
        if (named) assert.ok(message.includes(quoted(language, chosen)), message);
        else assert.doesNotMatch(message, /Ship CSV only/);
        assert.match(message, /JSON export is required/);
        assert.doesNotMatch(message, /More details needed|C1|Name capitalization/);
        const updated = await engine.render('Pane', { surface });
        const receipt = byKey(updated, 'request-check');
        assert.ok(lines(receipt).some((line) => line.includes(sent) && line.includes(chosen)), paneText(receipt));
        assert.ok(!lines(receipt).includes(hint));
        assert.ok(!nodes(receipt).some((node) => node.type === 'Button' || node.props.hotkey));
        assert.match(paneText(byKey(updated, 'issue-C1')), /Name capitalization/);
        assert.ok(engine.toasts.at(-1).includes(chosen));
        for (const [component, placement] of [['AbovePrompt', 'dock'], ['SessionMode', 'dock'], ['Pane', 'widget']]) {
          const text = paneText(await engine.render(component, { surface, placement }));
          assert.ok(text.includes(sent) && !text.includes('C1'), text);
        }
      }
    });
  }

  await test(`the plain fallback keeps both request decision buttons (${language})`, async () => {
    for (const [rejectRich, key, label] of [[true, 'request-require', requireLabel], ['validation', 'request-accept', acceptLabel]]) {
      const { engine, write } = await languageEngine({ language }, {}, undefined, { rejectRich });
      write(requestEscalation);
      await engine.tick();
      const pane = await engine.render('Pane');
      assert.equal(byKey(pane, 'request-require').props.label, requireLabel);
      assert.equal(byKey(pane, 'request-accept').props.label, acceptLabel);
      assert.ok(lines(pane).includes(hint));
      assert.match(paneText(pane), /JSON export is required[\s\S]*Name capitalization/);
      await engine.press(pane, key);
      assert.ok(engine.submitted[0].includes(label));
      assert.doesNotMatch(engine.submitted[0], /C1|Name capitalization/);
      const updated = await engine.render('Pane');
      assert.ok(paneText(updated).includes(label));
      assert.ok(!lines(updated).includes(hint));
      assert.equal(byKey(updated, 'request-accept'), undefined);
      assert.equal(byKey(updated, 'request-require'), undefined);
    }
  });

  await test(`${language}: an issue-free escalation gives its reason and both request checks`, async () => {
    const { engine, write, sid, stateHome } = await languageEngine({ language });
    const reason = 'The reviewers disagree on the requested scope';
    const check = (status, notes) => ({ status, notes });
    write({ ...buildOf('scope'), phase: 'escalated', issues: {}, decision: { action: 'escalate', issues: [], reason },
      rounds: [{ n: 1, verdict: 'approve', author: { request_check: check('narrowed', 'CSV export is missing') },
        request_check: check('matches', 'CSV export is optional') }] });
    const second = '20991231-000001-abcd';
    fs.mkdirSync(path.join(stateHome, second));
    fs.writeFileSync(path.join(stateHome, second, 'state.json'), JSON.stringify({
      id: second, kind: 'code', cwd: repo, phase: 'awaiting-author', updatedAt: ago(1000),
    }));
    const newest = new Date(Date.now() + 1000);
    fs.utimesSync(path.join(stateHome, sid, 'state.json'), newest, newest);
    await engine.tick();
    assert.ok(engine.toasts.some((line) => line.includes(reason)));
    assert.ok(lines(await engine.render('AbovePrompt')).join('').includes(reason));
    const pane = await engine.render('Pane');
    assert.ok(!lines(pane).some((line) => line.includes(reason)));
    assert.ok(lines(await openDetails(engine)).some((line) => line.includes(reason)));
    for (const note of ['CSV export is missing', 'CSV export is optional']) assert.ok(lines(pane).join('\n').includes(note));
    assert.ok(!nodes(pane).some((n) => n.props.key === 'send-decisions'));
    assert.equal(byKey(pane, 'request-accept'), undefined);
    assert.equal(byKey(pane, 'request-require'), undefined);
  });
}

await test('a stale request card rechecks the session and assessment before sending', async () => {
  const { engine, write } = await languageEngine({ language: 'ru' });
  const current = { ...requestEscalation, updatedAt: new Date().toISOString() };
  write(current);
  await engine.tick();
  const pane = await engine.render('Pane');
  for (const change of [
    { id: '20991231-123457-abcd' }, { phase: 'done' }, { round: 3 }, { updatedAt: ago(1000) },
    { decision: { ...current.decision, requestCheckRounds: { reviewer: 2 } } },
    { rounds: [{ n: 1, request_check: { status: 'narrowed', notes: 'CSV export is missing.' } }] },
    { rounds: [{ n: 1, request_check: { ...current.rounds[0].request_check, require: 'Add JSON', accept: 'Keep CSV' } }] },
    { owner: 'claude-other' },
  ]) {
    write({ ...current, ...change });
    await engine.press(pane, 'request-accept');
    assert.deepEqual(engine.submitted, [], JSON.stringify(change));
  }
  await engine.tick();
  const foreign = await engine.render('Pane');
  assert.match(paneText(foreign), /JSON export is required/);
  assert.equal(byKey(foreign, 'request-require'), undefined);
  assert.equal(byKey(foreign, 'request-accept'), undefined);
});

await test('accepting CSV only at 1/1 leaves Low C1 open and grants no turn', async () => {
  for (const maxRounds of [1, 2]) {
    const { engine, write } = await languageEngine({ language: 'en' });
    write({ ...requestEscalation, round: 1, maxRounds, rounds: [{ n: 1, verdict: 'approve', request_check: {
      status: 'narrowed', notes: 'Missing JSON export.', require: 'Add JSON', accept: 'CSV only',
    } }] });
    await engine.tick();
    await engine.press(await engine.render('Pane'), 'request-accept');
    const [message] = engine.submitted;
    assert.match(message, /CSV only/);
    assert.doesNotMatch(message, /C1|owner-decided|--max-rounds/);
    if (maxRounds === 1) assert.match(message, /request_ruling without another round. Omit issue sections/);
    else assert.match(message, /Continue the DiffTwice loop/);
  }
});

for (const cause of ['round-limit', 'policy', 'parked']) {
  await test(`an older ${cause} decision at the limit includes every parked issue`, async () => {
    const { engine, write } = await languageEngine({ language: 'en' });
    write({ phase: 'escalated', round: 2, maxRounds: 2,
      decision: { action: 'escalate', cause, issues: ['C1'], reason: 'Owner input needed' },
      issues: { C1: disputedIssue('C1', { parked: cause === 'parked' }),
        C2: issue('C2', 'open', 'medium', { parked: true }) },
    });
    await engine.tick();
    const draw = () => engine.render('Pane');
    const first = await draw();
    assert.ok(byKey(first, 'esc-C2'));
    assert.doesNotMatch(paneText(first), /Other issues remain open/);
    await engine.press(first, 'pick-claude-C1');
    assert.equal(byKey(await draw(), 'send-decisions'), undefined);
    await engine.press(await draw(), 'pick-claude-C2');
    const picked = await draw();
    assert.equal(byKey(picked, 'send-decisions').props.label, 'Send final decisions');
    await engine.press(picked, 'send-decisions');
    assert.equal(engine.submitted.length, 1);
    assert.match(engine.submitted[0], /C1:.*owner-decided[\s\S]*C2:.*owner-decided/);
    assert.match(engine.submitted[0], /without another round/);
    assert.doesNotMatch(engine.submitted[0], /--max-rounds/);
  });
}

for (const parked of [true, false]) {
  for (const last of [true, false]) {
    await test(`${parked ? 'parked high' : 'deadlock with another issue'} ${last ? 'at' : 'below'} the limit`, async () => {
      const { engine, write } = await languageEngine({ language: 'en' });
      const round = parked ? 2 : 3;
      write({ phase: 'escalated', round, maxRounds: last ? round : round + 1,
        decision: { action: 'escalate', cause: parked ? 'parked' : 'policy', issues: ['C1'], reason: parked ? 'Deferred' : 'Deadlock' },
        issues: { C1: disputedIssue('C1', { parked, disputes: parked ? 0 : 2 }), C2: issue('C2', parked ? 'resolved' : 'open') },
      });
      await engine.tick();
      const pane = await engine.render('Pane');
      await engine.hotkey(pane, parked ? '1' : '2');
      if (last) {
        assert.deepEqual(engine.submitted, []);
        const picked = await engine.render('Pane');
        assert.equal(byKey(picked, 'send-decisions').props.label, `Send and allow round ${round + 1}`);
        if (!parked) assert.match(paneText(picked), /Other issues remain open \(C2\)/);
        await engine.press(picked, 'send-decisions');
      }
      assert.equal(engine.submitted.length, 1);
      assert.match(engine.submitted[0], parked ? /C1:.*fixed/ : /C1:.*owner-decided/);
      assert.doesNotMatch(engine.submitted[0], /C2:/);
      assert.equal(engine.submitted[0].includes(`--max-rounds ${round + 1}`), last);
    });
  }
}

for (const event of ['hotkey', 'click', 'send']) {
  await test(`a stale issue ${event} after switching tasks cannot change picks or send`, async () => {
    const { engine, sid, write } = await languageEngine({ language: 'en' });
    const other = '20991231-123457-abcd';
    const batch = event === 'send';
    for (const [id, title] of [[sid, 'Preserve names'], [other, 'Preserve zones']]) {
      write({ ...escalation('C1'), maxRounds: batch ? 1 : 2, issues: { C1: disputedIssue('C1', { title }) } }, id);
    }
    await engine.tick();
    const draw = () => engine.render('Pane');
    await engine.press(await draw(), `task-${sid}`);
    if (batch) await engine.press(await draw(), 'pick-claude-C1');
    const first = await draw();
    assert.match(paneText(first), /Preserve names/);
    await engine.press(first, `task-${other}`);
    assert.match(paneText(await draw()), /Preserve zones/);
    const submit = (pane) => event === 'hotkey' ? engine.hotkey(pane, '1')
      : engine.press(pane, batch ? 'send-decisions' : 'pick-codex-C1');
    await submit(first);
    assert.deepEqual(engine.submitted, []);
    if (batch) {
      await engine.hotkey(first, '1');
      assert.equal(engine.atoms.get('difftwice:escalations')[sid].picked.C1, 'claude');
      await engine.press(await draw(), 'pick-codex-C1');
    }
    await submit(await draw());
    assert.equal(engine.submitted.length, 1);
    assert.ok(engine.submitted[0].startsWith(`difftwice ${other}:`));
  });
}

await test('a stale hotkey cannot send a request decision after switching tasks', async () => {
  const { engine, write, sid } = await languageEngine({ language: 'ru' });
  const other = '20991231-123457-abcd';
  write(requestEscalation);
  write(requestEscalation, other);
  await engine.tick();
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  const first = await engine.render('Pane');
  await engine.press(first, `task-${other}`);
  await engine.hotkey(first, '1');
  assert.deepEqual(engine.submitted, []);
  await engine.hotkey(await engine.render('Pane'), '2');
  assert.equal(engine.submitted.length, 1);
  assert.ok(engine.submitted[0].startsWith(`difftwice ${other}:`));
  assert.match(paneText(await engine.render('SessionMode')), /Нужно решение по запросу/);
  await engine.press(await engine.render('Pane'), `task-${sid}`);
  await engine.hotkey(await engine.render('Pane'), '1');
  assert.ok(engine.submitted[1].startsWith(`difftwice ${sid}:`));
  assert.doesNotMatch(paneText(await engine.render('SessionMode')), /Нужно решение по запросу|🙋/);
});

await test('the pane remembers the choice sent before a reload until the next question', async () => {
  const { engine, write, stateHome } = await languageEngine({ language: 'ru' });
  write(requestEscalation);
  await engine.tick();
  await engine.press(await engine.render('Pane'), 'request-accept');
  const reloaded = await boot(compiled, { options: { language: 'ru' }, cwd: repo, initialState: engine.atoms,
    env: { HOME: os.homedir(), DIFFTWICE_HOME: stateHome, CODEX_HOME: baseEnv.CODEX_HOME } });
  const sent = await reloaded.render('Pane');
  assert.match(paneText(sent), /Принять как есть/);
  assert.equal(byKey(sent, 'request-accept'), undefined);
  write({ ...escalation('C1'), round: 2 });
  await reloaded.tick();
  assert.ok(byKey(await reloaded.render('Pane'), 'pick-claude-C1'));
  write(requestEscalation);
  await reloaded.tick();
  assert.ok(byKey(await reloaded.render('Pane'), 'request-require'));
});

await test('a stale issue button cannot answer a new request question', async () => {
  const { engine, write } = await languageEngine({ language: 'ru' });
  const updatedAt = new Date().toISOString();
  write({ ...escalation('C1'), updatedAt });
  await engine.tick();
  const oldPane = await engine.render('Pane');
  assert.ok(byKey(oldPane, 'pick-claude-C1'));
  write({ phase: 'escalated', updatedAt,
    decision: { action: 'escalate', cause: 'request-check', issues: [], reason: 'Export is missing',
      requestCheckRounds: { reviewer: 1 } } });
  await engine.press(oldPane, 'pick-claude-C1');
  assert.deepEqual(engine.submitted, []);
});

await test('a build shows the new Claude assessment before the narrowing the owner already accepted', async () => {
  const { engine, write } = await languageEngine({ language: 'ru' });
  const accepted = 'JSON was missing earlier.';
  const pending = 'The updated CSV was not checked.';
  write({ kind: 'build', subject: { repo, branch: 'export' }, phase: 'escalated', round: 2,
    decision: { action: 'escalate', cause: 'request-check', issues: [], requestCheckSource: 'reviewer',
      requestCheckRounds: { implementer: 1, reviewer: 2 } },
    requestRuling: { round: 1, status: 'narrowed-accepted', notes: 'JSON can wait.' },
    rounds: [{ n: 1, author: { request_check: { status: 'narrowed', notes: accepted, require: 'Add JSON', accept: 'Keep CSV' } } },
      { n: 2, kind: 'post-approval', verdict: 'approve', request_check: {
        status: 'unclear', notes: pending, require: 'Check CSV', accept: 'Skip check',
      } }] });
  await engine.tick();
  for (const surface of ['desktop', 'mobile', 'terminal']) {
    const tree = await engine.render('Pane', { surface });
    assert.equal(byKey(tree, 'request-require').props.label, 'Check CSV');
    assert.equal(byKey(tree, 'request-accept').props.label, 'Skip check');
    const pane = paneText(tree);
    assert.ok(pane.includes(pending) && pane.indexOf(pending) < pane.indexOf(accepted), pane);
  }
  await engine.press(await engine.render('Pane'), 'request-require');
  assert.ok(engine.submitted[0].includes(pending));
  assert.ok(engine.submitted[0].includes('«Check CSV»'));
  assert.ok(!engine.submitted[0].includes(accepted));
});

await test('build scoreboard separates owner rulings from reviewer concessions', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const disputed = { action: 'disputed', round: 1, note: 'as specified' };
  write({ ...buildOf('scores'), issues: {
    C1: { ...issue('C1', 'withdrawn'), author: disputed, ownerRuled: true },
    C2: { ...issue('C2', 'open'), author: disputed, ownerRuled: true },
    C3: { ...issue('C3', 'withdrawn'), author: disputed },
  } });
  await engine.tick();
  assert.ok(lines(await openDetails(engine)).includes('Claude conceded: 1 · owner decisions: 2'));
});

await test('a 0.17.2 receipt keeps unlinked failures in the warnings during the next turn', async () => {
  const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' });
  write({ phase: 'awaiting-codex', pending: { round: 2, startedAt: ago(1000) }, rounds: [{
    n: 1, verification: { label: 'executed', gaps: [], checks: [
      { command: 'make unit && make smoke', outcome: 'failed', confirmation: 'confirmed',
        events: [{ exit_code: 0 }, { exit_code: 23 }] },
      { command: 'make lint', outcome: 'failed', confirmation: 'confirmed', note: '' },
    ] },
  }] });
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
  await engine.tick();
  const pane = await engine.render('Pane');
  assert.equal(byKey(pane, 'fold-probes'), undefined);
  const warning = byKey(pane, 'needs-a-look');
  assert.deepEqual(lines(byKey(warning, 'check-0')), ['make unit && make smoke', 'failed (exit 23)']);
  assert.deepEqual(lines(byKey(warning, 'check-1')), ['make lint', 'failed']);
});

await test('legacy compound claims distinguish an all-zero run from an unknown exit', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const checks = [
    { command: 'verify && lint', outcome: 'failed', confirmation: 'contradicted', note: 'Reported a failure',
      events: [{ exit_code: 0 }, { exit_code: 0 }] },
    { command: 'verify && test', outcome: 'failed', confirmation: 'unconfirmed', note: '',
      events: [{ exit_code: 0 }, { exit_code: null }] },
  ];
  write({ rounds: [{ n: 1, verification: { label: 'static-analysis-only', checks, gaps: [] } }] });
  await engine.tick();
  const pane = await engine.render('Pane');
  const warning = byKey(pane, 'needs-a-look');
  assert.deepEqual(lines(byKey(warning, 'check-0')), ['Reported a failure', 'contradicted: verify && lint (exit 0)']);
  assert.deepEqual(lines(byKey(warning, 'check-1')), ['verify && test', 'unconfirmed']);
  assert.equal(byKey(pane, 'probes'), undefined);
});

await test('Stop recognizes fullwidth questions and closing Markdown, quotes and brackets', async () => {
  const { engine, write } = await languageEngine({ language: 'zh' });
  write();
  await engine.tick();
  for (const message of ['要继续吗？', '**May I proceed?**', 'Вопрос «Продолжить?»', '(Retry?)', '“继续吗？”', '【继续吗？】']) {
    assert.equal((await engine.stop({ last_assistant_message: message })).block, undefined, message);
  }
  assert.ok((await engine.stop({ last_assistant_message: 'The output says “retry?”. I fixed it.' })).block);
});

const AGY_TEXT = {
  en: { thinking: '⏳ agy is thinking', build: 'Build', audit: 'Audit',
    started: /agy started round 2/, queued: /queued for agy/, review: /agy finished round 1/,
    author: /agy, round 1: 2 open/, hold: /agy finished round 1\/10 and awaits review/,
    choice: 'agy is right', gaps: 'agy did not check: Browser not examined', defaults: 'model from agy config' },
  ru: { thinking: '⏳ agy думает', build: 'Разработка', audit: 'Аудит',
    started: /agy начал раунд 2/, queued: /в очереди к agy/, review: /agy закончил раунд 1/,
    author: /agy, раунд 1: открыто 2/, hold: /agy закончил раунд 1\/10 и ждёт ревью/,
    choice: 'Прав agy', gaps: 'agy не проверял: Browser not examined', defaults: 'модель — по конфигу agy' },
  zh: { thinking: '⏳ agy 正在思考', build: '开发', audit: '审计',
    started: /agy 已开始第 2 轮/, queued: /排队等待 agy/, review: /agy 已完成第 1 轮/,
    author: /agy 第 1 轮：2 个未解决问题/, hold: /agy 已完成第 1\/10 轮，等待审查/,
    choice: 'agy 是对的', gaps: 'agy 未检查：Browser not examined', defaults: '模型来自 agy 配置' },
};

for (const language of ['en', 'ru', 'zh']) {
  await test(`${language}: agy names the worker across pane, band, toast, decisions and loop context without Codex Fast`, async () => {
    const { engine, sid, write, stateHome } = await languageEngine({ language });
    const expected = AGY_TEXT[language];
    // A normalized agy event keeps the Codex event shape, but its shell command is plain.
    const codexModel = { model: 'gemini-stand-in', effort: null, fromConfig: ['model', 'tier'], tier: 'priority' };
    const pending = { round: 2, startedAt: ago(1000), codexModel };
    const build = { kind: 'build', subject: { repo, worktree: repo, branch: 'difftwice/agy' } };
    const save = (fields = {}) => write({ engine: 'agy', ...fields });
    save({ phase: 'awaiting-codex', pending });
    fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
    fs.writeFileSync(path.join(stateHome, sid, 'round-2.events.jsonl'), [
      ...ran('cmd', 'python3 -m unittest tests.smoke'),
      { type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'Checked `parser`.\n\n- ready' } },
    ].map((event) => JSON.stringify(event)).join('\n'));
    await engine.tick();
    let pane = lines(await engine.render('Pane')).join('\n');
    assert.match(pane, /agy: Checked `parser`\.\n\n- ready/);
    assert.match(pane, /gemini-stand-in/);
    assert.doesNotMatch(pane, /\bCodex\b|Fast|⚡/);
    assert.match(lines(await engine.render('AbovePrompt')).join('\n'), /^⏳ agy gemini-stand-in · r2\/10/);
    assert.ok(engine.toasts.some((text) => expected.started.test(text)), engine.toasts.join('\n'));
    assert.match((await footer(engine)).join('\n'), /DiffTwice r2 ⏳/);
    assert.ok((await engine.prompt('Progress?')).context.join('\n').includes(expected.thinking));

    save({ phase: 'queued', pending: { ...pending, queuedAt: ago(1000) } });
    await engine.tick();
    for (const text of [lines(await engine.render('Pane')).join('\n'), lines(await engine.render('AbovePrompt')).join('\n'), engine.toasts.at(-1)]) {
      assert.match(text, /agy/);
      assert.doesNotMatch(text, /\bCodex\b/);
    }
    assert.match(lines(await engine.render('AbovePrompt')).join('\n'), expected.queued);
    assert.match((await footer(engine)).join('\n'), /DiffTwice ⏸/);

    save();
    await engine.tick();
    assert.match(engine.toasts.at(-1), expected.author);
    await engine.press(await engine.render('Pane'), `fold-${sid}:C1`);
    assert.match(lines(await engine.render('Pane')).join('\n'), /agy: Body of C1/);

    save({ ...build, phase: 'awaiting-review' });
    await engine.tick();
    assert.match(engine.toasts.at(-1), expected.review);
    assert.match(lines(await engine.render('AbovePrompt')).join('\n'), /agy/);
    await engine.bash(`${RUNNER} status --session ${sid}`);
    assert.match((await engine.stop()).block, expected.hold);
    assert.match((await footer(engine)).join('\n'), /DiffTwice r1 🔍/);

    save({ ...build, phase: 'awaiting-codex', pending });
    await engine.tick();
    assert.ok(lines(await engine.render('Pane')).includes(expected.build));
    // History remains keyed by "codex" even though the build author's display name is agy.
    const issues = { C1: disputedIssue('C1', { history: [{ by: 'codex', action: 'fixed' }, { by: 'codex', action: 'disputed' }] }), C2: disputedIssue('C2') };
    save({ ...build, phase: 'escalated', issues, decision: { action: 'escalate', reason: 'Owner decision', issues: ['C1', 'C2'] } });
    await engine.tick();
    let tree = await openDetails(engine);
    assert.equal(nodes(tree).find((n) => n.props.key === 'pick-codex-C1')?.props.label, expected.choice);
    const heading = { en: 'Issue counts', ru: 'Счёт по замечаниям', zh: '问题统计' }[language];
    assert.ok(lines(tree).includes(heading), lines(tree).join('\n'));
    const score = { en: 'agy: fixed 1', ru: 'agy: исправил 1', zh: 'agy：修复 1' }[language];
    assert.ok(lines(tree).some((line) => line.startsWith(score)), lines(tree).join('\n'));
    await engine.press(tree, 'pick-codex-C1');
    await engine.press(await engine.render('Pane'), 'pick-claude-C2');
    await engine.press(await engine.render('Pane'), 'send-decisions');
    assert.match(engine.submitted.at(-1), /C1:.*agy.*status withdrawn, owner: true/);
    assert.doesNotMatch(engine.submitted.at(-1), /\bCodex\b/);
    assert.ok((await footer(engine)).join('').includes(`DiffTwice · ${LANGUAGE_TEXT[language].sent}`));

    save({ phase: 'escalated', round: 2, decision: { action: 'escalate', reason: 'Owner decision', issues: ['C1'] } });
    await engine.tick();
    await engine.press(await engine.render('Pane'), 'pick-codex-C1');
    assert.match(engine.submitted.at(-1), /C1:.*agy.*fixed/);
    assert.doesNotMatch(engine.submitted.at(-1), /\bCodex\b/);

    save({ phase: 'done', rounds: [{ n: 1, codexModel, verification: {
      label: 'static-analysis-only', checks: [], gaps: ['Browser not examined'],
    } }] });
    await engine.tick();
    pane = lines(await engine.render('Pane')).join('\n');
    assert.ok(pane.includes(expected.gaps), pane);
    assert.match(pane, /gemini-stand-in/);
    assert.doesNotMatch(pane, /\bCodex\b|Fast|⚡/);

    save({ kind: 'audit', subject: { title: 'Audit sample' }, phase: 'awaiting-codex', pending: { round: 2, startedAt: ago(1000) } });
    await engine.tick();
    pane = lines(await engine.render('Pane')).join('\n');
    assert.ok(pane.includes(expected.audit), pane);
    assert.ok(pane.includes(expected.defaults), pane);
    assert.match((await engine.prompt('Audit progress?')).context.join('\n'), /agy/);
    assert.doesNotMatch([pane, ...engine.toasts].join('\n'), /\bCodex\b|Fast|⚡/);
    assert.ok(!engine.procs.some((command) => /^(?:agy|claude|gh|security)\b/.test(command)), 'the stand-in executes no agent or authentication command');
  });
}

for (const [language, modelLine] of [
  ['en', 'Model: gemini-stand-in (from config) · high'],
  ['ru', 'Модель: gemini-stand-in (из конфига) · high'],
  ['zh', '模型：gemini-stand-in（来自配置） · high'],
]) {
  await test(`${language}: agy displays explicit effort in current and recorded models while hiding only Fast`, async () => {
    const { engine, sid, write, stateHome } = await languageEngine({ language });
    const codexModel = { model: 'gemini-stand-in', effort: 'high', fromConfig: ['model', 'tier'], tier: 'priority' };
    write({ engine: 'agy', phase: 'awaiting-codex', pending: { round: 2, startedAt: ago(1000), codexModel } });
    fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
    await engine.tick();
    let pane = lines(await openDetails(engine)).join('\n');
    let band = lines(await engine.render('AbovePrompt')).join('\n');
    assert.ok(pane.includes(modelLine), pane);
    assert.match(band, /^⏳ agy gemini-stand-in\/high · r2\/10/);
    assert.doesNotMatch(`${pane}\n${band}`, /Fast|⚡/);
    write({ engine: 'agy', phase: 'done', rounds: [{ n: 1, codexModel, verdict: 'approve' }] });
    await engine.tick();
    pane = lines(await engine.render('Pane')).join('\n');
    assert.ok(pane.includes(modelLine), pane);
    assert.doesNotMatch(pane, /Fast|⚡/);
    // An explicit effort remains visible even when the default model has not been recorded.
    write({ engine: 'agy', phase: 'awaiting-codex', pending: {
      round: 2, startedAt: ago(1000), codexModel: { ...codexModel, model: null },
    } });
    await engine.tick();
    pane = lines(await engine.render('Pane')).join('\n');
    band = lines(await engine.render('AbovePrompt')).join('\n');
    assert.ok(pane.includes(`${AGY_TEXT[language].defaults} · high`), pane);
    assert.match(band, /^⏳ agy high · r2\/10/);
  });
}

for (const [language, modelLine] of [
  ['en', 'Model: gemini-3.8-flash-low · family gemini-3.8-flash (from config) · low'],
  ['ru', 'Модель: gemini-3.8-flash-low · семейство gemini-3.8-flash (из конфига) · low'],
  ['zh', '模型：gemini-3.8-flash-low · 系列 gemini-3.8-flash（来自配置） · low'],
]) {
  await test(`${language}: agy effective slug distinguishes config family from explicit level`, async () => {
    const { engine, sid, write, stateHome } = await languageEngine({ language });
    const codexModel = { model: 'gemini-3.8-flash-low', family: 'gemini-3.8-flash', effort: 'low', fromConfig: ['family'] };
    write({ engine: 'agy', phase: 'awaiting-codex', pending: { round: 2, startedAt: ago(1000), codexModel } });
    fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
    await engine.tick();
    let pane = lines(await openDetails(engine)).join('\n');
    assert.ok(pane.includes(modelLine), pane);
    // The slug already ends in its level: "gemini-3.8-flash-low", not "gemini-3.8-flash-low/low".
    assert.match(lines(await engine.render('AbovePrompt')).join('\n'), /^⏳ agy gemini-3\.8-flash-low · r\d+\//);
    write({ engine: 'agy', phase: 'done', rounds: [{ n: 1, codexModel, verdict: 'approve' }] });
    await engine.tick();
    pane = lines(await engine.render('Pane')).join('\n');
    assert.ok(pane.includes(modelLine), pane);
  });
}

for (const [language, freshLog] of [
  ['en', /agy log updated 2\d+s ago/],
  ['ru', /журнал agy обновлён 2\d+ с назад/],
  ['zh', /agy 日志更新于 2\d+ 秒前/],
]) {
  await test(`${language}: agy freshness uses the newest conversation DB or WAL mtime and the saved conversation id`, async () => {
    const agyHome = path.join(tmp, `agy-log-${language}`);
    const logEnv = language === 'en' ? { CODEX_DUET_AGY_HOME: agyHome }
      : { DIFFTWICE_AGY_HOME: agyHome, CODEX_DUET_AGY_HOME: path.join(tmp, 'unused-legacy-agy-home') };
    const { engine, sid, write, stateHome } = await languageEngine({ language }, logEnv);
    const threadId = `conversation-${language}`;
    const db = path.join(agyHome, 'conversations', `${threadId}.db`);
    const wal = `${db}-wal`;
    fs.mkdirSync(path.dirname(db), { recursive: true });
    // These are intentionally opaque bytes: the pane needs only stat, never the database contents.
    fs.writeFileSync(db, '\0sqlite stand-in');
    fs.writeFileSync(wal, '\0wal stand-in');
    write({ engine: 'agy', phase: 'awaiting-codex', codex: { threadId }, pending: { round: 2, startedAt: ago(20 * MIN) } });
    fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
    const events = path.join(stateHome, sid, 'round-2.events.jsonl');
    fs.writeFileSync(events, JSON.stringify({ type: 'item.completed', _at: ago(16 * MIN), item: { id: 'm', type: 'agent_message', text: 'Earlier words' } }));
    fs.utimesSync(events, past(15 * MIN), past(15 * MIN));
    fs.utimesSync(db, past(6 * MIN), past(6 * MIN));
    fs.utimesSync(wal, past(20_000), past(20_000));
    await engine.tick();
    const tree = await engine.render('Pane');
    let pane = lines(tree).join('\n');
    const progress = nodes(byKey(tree, 'now')).find((node) => node.type === 'Progress');
    assert.match(progress.props.valueText, freshLog, 'recent WAL keeps a quiet conversation fresh');
    assert.doesNotMatch(pane, /Codex/);
    // A newer DB wins too, and a missing sidecar must not hide the DB's freshness.
    fs.utimesSync(db, past(20_000), past(20_000));
    fs.utimesSync(wal, past(8 * MIN), past(8 * MIN));
    await engine.tick();
    assert.match(lines(await engine.render('Pane')).join('\n'), freshLog);
    fs.rmSync(wal);
    await engine.tick();
    assert.match(lines(await engine.render('Pane')).join('\n'), freshLog);
    // A missing DB must not hide a surviving WAL, and absence of both is a quiet fallback.
    fs.writeFileSync(wal, '\0wal stand-in');
    fs.utimesSync(wal, past(20_000), past(20_000));
    fs.rmSync(db);
    await engine.tick();
    assert.match(lines(await engine.render('Pane')).join('\n'), freshLog);
    fs.rmSync(wal);
    await engine.tick();
    pane = lines(await engine.render('Pane')).join('\n');
    assert.doesNotMatch(pane, freshLog);
    assert.match(pane, /Earlier words/);
  });
}

await test('agy freshness defaults to HOME/.gemini/antigravity-cli and can use the normalized thread event', async () => {
  const { engine, sid, write, stateHome } = await languageEngine({ language: 'en' });
  const threadId = 'default-home-conversation';
  // Only the engine's stat response is faked; no file is created in the actual home directory.
  engine.setFile(path.join(os.homedir(), '.gemini', 'antigravity-cli', 'conversations', `${threadId}.db`), true);
  write({ engine: 'agy', phase: 'awaiting-codex', pending: { round: 2, startedAt: ago(1000) } });
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
  fs.writeFileSync(path.join(stateHome, sid, 'round-2.events.jsonl'), JSON.stringify({ type: 'thread.started', thread_id: threadId }));
  await engine.tick();
  assert.match(lines(await engine.render('Pane')).join('\n'), /agy log updated/);
});

await test('agy freshness uses the pending conversation before normalized events arrive', async () => {
  const agyHome = path.join(tmp, 'agy-pending-log');
  const { engine, sid, write, stateHome } = await languageEngine({ language: 'en' }, { DIFFTWICE_AGY_HOME: agyHome });
  const threadId = 'pending-conversation';
  const wal = path.join(agyHome, 'conversations', `${threadId}.db-wal`);
  fs.mkdirSync(path.dirname(wal), { recursive: true });
  fs.writeFileSync(wal, '\0wal stand-in');
  fs.utimesSync(wal, past(20_000), past(20_000));
  write({ engine: 'agy', phase: 'awaiting-codex', codex: { threadId: 'old-conversation' },
    pending: { round: 2, threadId, startedAt: ago(1000) } });
  fs.writeFileSync(path.join(stateHome, sid, 'lock'), '42424242');
  await engine.tick();
  assert.match(lines(await engine.render('Pane')).join('\n'), /agy log updated 2\d+s ago/);
});

for (const [language, warning, changes] of [
  ['en', '⚠ agy read-only violation:', ['added', 'changed', 'removed']],
  ['ru', '⚠ agy нарушил режим только чтения:', ['добавлен', 'изменён', 'удалён']],
  ['zh', '⚠ agy 违反只读模式：', ['已添加', '已更改', '已删除']],
]) {
  await test(`${language}: read-only violations show each changed path as a persistent warning, with round-only state compatibility`, async () => {
    const { engine, write } = await languageEngine({ language });
    const violations = [
      { path: 'docs/new file.md', change: 'added', round: 1 },
      { path: 'src/changed.ts', change: 'changed', round: 2 },
      { path: 'old/deleted.ts', change: 'removed', round: 2 },
    ];
    const rounds = [{ n: 1, readOnlyViolations: [violations[0]] }, { n: 2, readOnlyViolations: violations.slice(1) }];
    write({ engine: 'agy', phase: 'codex-failed', round: 1, pending: { round: 2, error: 'Read-only tree changed' },
      rounds, readOnlyViolations: violations });
    await engine.tick();
    const warnings = (tree) => nodes(tree).filter((node) => node.type === 'Text'
      && lines(node).some((line) => line.startsWith(warning)));
    let shown = warnings(await engine.render('Pane'));
    assert.equal(shown.length, 3, 'cumulative and per-round records are not duplicated');
    for (const [index, node] of shown.entries()) {
      assert.ok(lines(node)[0].startsWith(`${warning}${language === 'zh' ? '' : ' '}${changes[index]} `), lines(node)[0]);
      assert.ok(lines(node)[0].endsWith(violations[index].path), lines(node)[0]);
      assert.equal(node.props.color, 'warning');
      assert.equal(node.props.wrap, 'wrap');
    }
    // The warning remains visible on a later successful round, including ledgers with only round records.
    write({ engine: 'agy', phase: 'done', round: 3, rounds: [...rounds, { n: 3, verdict: 'approve' }] });
    await engine.tick();
    shown = warnings(await engine.render('Pane'));
    assert.equal(shown.length, 3);
    assert.ok(shown.every((node, index) => lines(node)[0].endsWith(violations[index].path)));
    write({ engine: 'agy', phase: 'done' });
    await engine.tick();
    assert.equal(warnings(await engine.render('Pane')).length, 0, 'clean sessions have no warning');
  });
}

for (const [language, missing, other, partial] of [
  ['en', 'quote missing', 'quote in another file', 'incomplete match · quote a contiguous passage'],
  ['ru', 'цитата не найдена', 'цитата в другом файле', 'частичное совпадение · нужен цельный фрагмент'],
  ['zh', '未找到引文', '引文在其他文件中', '部分匹配 · 请引用连续原文'],
]) {
  await test(`${language}: the board marks open MISSING, other_file and partial citations`, async () => {
    const { engine, write } = await languageEngine({ language });
    const citations = ['MISSING', 'other_file:elsewhere.js', 'ok', 'moved:88', 'unchecked', null, 'partial:3',
      'MISSING', 'other_file:elsewhere.js', 'ok', 'partial:3'];
    write({ issues: Object.fromEntries(citations.map((mark, n) => {
      const iid = `C${n + 1}`;
      return [iid, { ...issue(iid, n === 8 ? 'withdrawn' : n >= 7 ? 'resolved' : 'open'), ...(mark ? { quoteCheck: { mark, round: 1 } } : {}) }];
    })) });
    await engine.tick();
    await engine.press(await engine.render('Pane'), 'fold-closed');
    const pane = lines(await engine.render('Pane'));
    assert.ok(pane.includes(`Issue C1 · ${missing}`), pane.join('\n'));
    assert.ok(pane.includes(`Issue C2 · ${other}`), pane.join('\n'));
    assert.ok(pane.includes(`Issue C7 · ${partial}`), pane.join('\n'));
    for (const iid of ['C3', 'C4', 'C5', 'C6', 'C8', 'C9', 'C10', 'C11']) assert.ok(pane.includes(`Issue ${iid}`), pane.join('\n'));
    assert.equal(pane.filter((line) => line.includes(missing) || line.includes(other) || line.includes(partial)).length, 3);
  });
}

const logged = await reviewReceipt(tmp);
const receipt = { ...logged, checks: logged.checks.map(c => c.outcome === 'failed' ? { ...c, issue: 'C1' } : c) };
const legacyReceipt = { ...logged, checks: logged.checks.map((c) =>
  c.command.startsWith('env -i ') ? { ...c, confirmation: 'unconfirmed' } : c) };
const verificationRound = (verification) => ({ rounds: [{ n: 1, verdict: 'revise', verification }] });

for (const [language, unavailable, failed, probe] of [
  ['en', 'command could not run', 'failed', 'Codex reproduced a bug in 1 check'],
  ['ru', 'не удалось запустить команду', 'упало', 'Codex воспроизвёл проблему: 1 проверка'],
  ['zh', '无法运行命令', '失败', 'Codex 用 1 项检查复现了问题'],
]) {
  for (const rejectRich of [false, 'validation']) {
    await test(`only explained, confirmed failures linked to open issues become evidence (${language}, plain: ${!!rejectRich})`, async () => {
      const { engine, write } = await languageEngine({ language }, {}, undefined, { rejectRich });
      const checks = [['pytest -q', 127, ''], ['npm test', 1, ''], ['node repro.mjs', 1, 'C1', 'Invalid input passed validation'],
        ['make empty', 1, 'C1'], ['make blank', 1, 'C1', ' \t '], ['make lint', 1, 'C2', 'Unexpected warnings'],
        ['./check', 126, 'C1', 'Permission denied'], ['make valid', 0, 'C1', 'Valid input accepted']].map(([command, exit_code, issue, note = '']) => ({
        command, event: { command, exit_code }, outcome: exit_code ? 'failed' : 'passed', confirmation: 'confirmed', issue, note,
      }));
      write({ ...verificationRound({ label: 'executed', checks, gaps: [] }),
        issues: { C1: issue('C1', 'open'), C2: issue('C2', 'resolved') } });
      await engine.tick();
      for (const surface of ['terminal', 'desktop', 'mobile']) {
        const draw = () => engine.render('Pane', { surface });
        const pane = await draw();
        const warning = byKey(pane, 'needs-a-look');
        assert.deepEqual(lines(byKey(warning, 'check-0')), ['pytest -q', `${unavailable} (exit 127)`]);
        assert.deepEqual(lines(byKey(warning, 'check-1')), ['npm test', `${failed} (exit 1)`]);
        assert.deepEqual(lines(byKey(warning, 'check-2')), ['make empty', `${failed} (exit 1)`]);
        assert.deepEqual(lines(byKey(pane, 'probes')), [`[▸ ${probe}]`]);
        await engine.press(pane, 'fold-probes');
        await engine.press(await draw(), 'fold-checks');
        const open = await draw();
        assert.deepEqual(lines(byKey(open, 'probe-0')), ['C1 · Invalid input passed validation', 'node repro.mjs (exit 1)']);
        assert.deepEqual(lines(byKey(open, 'check-3')), ['make blank', `${failed} (exit 1)`]);
        assert.deepEqual(lines(byKey(open, 'check-4')), ['Unexpected warnings', `${failed}: make lint (exit 1)`]);
        assert.deepEqual(lines(byKey(open, 'check-5')), ['Permission denied', `${unavailable}: ./check (exit 126)`]);
        await engine.press(open, 'fold-probes');
        await engine.press(await draw(), 'fold-checks');
      }
    });
  }
}

await test('interpreter flags do not expose source or hide the test suite in a check', async () => {
  const { engine, write } = await languageEngine({ language: 'en' });
  const python = 'env -i -u PYTHONPATH --unset=PYTHONHOME /opt/homebrew/bin/python3 -B -S';
  const commands = [
    `${python} -m unittest -v tests.test_yt_task`,
    `${python} -u -I -X dev -W "ignore:old format" -c 'from tests.test_yt_task import *\nassert validate()'`,
    `${python} -Xdev -Werror -m unittest -v tests.test_yt_task`,
  ];
  assert.ok(commands.every((command) => command.length > 100));
  const checks = commands.map((command) => ({ command, outcome: 'passed', confirmation: 'unconfirmed', note: '' }));
  write(verificationRound({ label: 'static-analysis-only', checks, gaps: [] }));
  await engine.tick();
  const pane = await engine.render('Pane');
  assert.deepEqual(lines(byKey(pane, 'check-0')), ['runs tests tests.test_yt_task', 'unconfirmed']);
  assert.deepEqual(lines(byKey(pane, 'check-1')), ['runs a Python script', 'unconfirmed']);
  assert.deepEqual(lines(byKey(pane, 'check-2')), ['runs tests tests.test_yt_task', 'unconfirmed']);
});

for (const [language, summary, more, probes, coverage] of [
  ['en', 'The command log does not confirm 18 checks', 'Show 15 more', 'Codex reproduced bugs in 12 checks', 'Confirmed 19 of 21'],
  ['ru', 'Журнал команд не подтверждает 18 проверок', 'Ещё 15', 'Codex воспроизвёл проблемы: 12 проверок', 'Подтверждено 19 из 21'],
  ['zh', '命令日志未能确认 18 项检查', '再显示 15 项', 'Codex 用 12 项检查复现了问题', '已确认 19/21'],
]) {
  for (const surface of ['terminal', 'desktop', 'mobile']) {
    await test(`stored and current review receipts fold into separate rows at 44 columns (${language}, ${surface})`, async () => {
      const { engine, write } = await languageEngine({ language });
      const draw = () => engine.render('Pane', { surface, bodyColumns: 44 });
      const rows = (tree, prefix) => nodes(tree).filter((n) => n.props.key?.startsWith(prefix));
      const checkRows = (tree, prefix, expected) => {
        const shown = rows(tree, prefix);
        assert.equal(shown.length, expected.length);
        shown.forEach((row, i) => {
          const [lead, detail] = row.children;
          assert.equal(row.props.flexDirection, 'column');
          assert.equal(paneText(lead), (prefix === 'probe-' ? 'C1 · ' : '') + expected[i].note);
          assert.equal(lead.props.color, undefined);
          assert.ok(!lead.props.dimColor);
          assert.equal(lead.props.wrap, 'wrap');
          assert.equal(detail.props.wrap, 'wrap');
          assert.equal(detail.props.dimColor, true);
          assert.ok(paneText(detail).endsWith(`(exit ${expected[i].event.exit_code})`));
          assert.doesNotMatch(paneText(detail), /\n|Probe \d+\./);
        });
      };
      write(verificationRound(legacyReceipt));
      await engine.tick();
      const unconfirmed = legacyReceipt.checks.filter((c) => c.confirmation === 'unconfirmed');
      const pane = await draw();
      const warning = byKey(pane, 'needs-a-look');
      assert.equal(paneText(byKey(warning, 'verification-summary')), summary);
      assert.equal(byKey(warning, 'fold-checks').props.label, more);
      assert.equal(byKey(pane, 'probes'), undefined);
      checkRows(warning, 'check-', unconfirmed.slice(0, 3));
      assert.ok(paneText(byKey(warning, 'check-0')).includes(unconfirmed[0].command));
      await engine.press(pane, 'fold-checks');
      const opened = await draw();
      checkRows(byKey(opened, 'needs-a-look'), 'check-', unconfirmed);
      await engine.press(opened, 'fold-checks');
      checkRows(await draw(), 'check-', unconfirmed.slice(0, 3));

      write(verificationRound(receipt));
      await engine.tick();
      const current = await draw();
      assert.equal(byKey(current, 'needs-a-look'), undefined);
      assert.ok(lines(current).includes(coverage));
      assert.equal(lines(current).filter((line) => /make integration|make e2e/.test(line)).length, 2);
      assert.deepEqual(lines(byKey(current, 'probes')), [`[▸ ${probes}]`]);
      assert.ok(cells(lines(byKey(current, 'probes'))[0]) <= 44);
      await engine.press(current, 'fold-probes');
      const evidence = byKey(await draw(), 'probes');
      checkRows(evidence, 'probe-', receipt.checks.filter((c) => c.outcome === 'failed'));
      assert.ok(nodes(evidence).every((n) => !Object.values(n.props).includes('warning')));
      await engine.press(evidence, 'fold-probes');
      assert.deepEqual(lines(byKey(await draw(), 'probes')), [`[▸ ${probes}]`]);
    });

    await test(`the plain pane warns about conflicts and failures in a completed build (${language}, ${surface})`, async () => {
      const { engine, write } = await languageEngine({ language }, {}, undefined, { rejectRich: 'validation' });
      const failure = receipt.checks.find((c) => c.outcome === 'failed');
      const conflict = { ...failure, outcome: 'passed', confirmation: 'contradicted', note: 'Claimed success.' };
      for (const [state, check] of [[{}, conflict], [{ ...buildOf('checks'), phase: 'done' }, failure]]) {
        write({ ...state, ...verificationRound({ ...receipt, checks: [receipt.checks[0], check] }) });
        await engine.tick();
        const pane = await engine.render('Pane', { surface, bodyColumns: 44 });
        const warning = byKey(pane, 'needs-a-look');
        assert.equal(byKey(pane, 'probes'), undefined);
        assert.equal(byKey(warning, 'verification-summary').props.color, 'warning');
        const [lead, detail] = lines(byKey(warning, 'check-0'));
        assert.equal(lead, check.note);
        assert.ok(detail.endsWith('(exit 1)'));
      }
    });
  }
}

for (const rejectRich of [false, true, 'validation']) {
  await test(`warnings and reviewer evidence fold independently in escalation and failure (rejectRich: ${rejectRich})`, async () => {
    const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
    const draw = () => engine.render('Pane', { bodyColumns: 44 });
    const failure = receipt.checks.find((c) => c.outcome === 'failed');
    const conflict = { ...failure, outcome: 'passed', confirmation: 'contradicted', note: 'Claimed success.' };
    const mixed = { ...receipt, checks: [conflict, ...legacyReceipt.checks.slice(1, 4), ...receipt.checks.slice(8)] };
    const state = { engine: 'agy', ...verificationRound(mixed), readOnlyViolations: [{ path: 'unexpected.js', change: 'added' }] };
    write({ ...state, kind: 'file', subject: { paths: ['a.js'] }, ...escalation('C1') });
    await engine.tick();
    const pane = await draw();
    assert.ok(byKey(pane, 'pick-claude-C1'));
    assert.match(paneText(pane), /unexpected.js/);
    assert.match(paneText(byKey(pane, 'verification-summary')), /3 checks · The command log contradicts 1 reported result · 1 check failed$/);
    assert.deepEqual(lines(byKey(pane, 'check-0')), ['Claimed success.', 'contradicted: runs a Python script (exit 1)']);
    assert.equal(byKey(pane, 'check-3'), undefined);
    await engine.press(pane, 'fold-checks');
    const more = await draw();
    assert.ok(byKey(more, 'check-3'));
    assert.deepEqual(lines(byKey(more, 'probes')), ['[▸ agy reproduced bugs in 11 checks]']);
    await engine.press(more, 'fold-probes');
    assert.deepEqual(lines(byKey(await draw(), 'probe-0')), ['C1 · Probe 6.', 'runs a Python script (exit 1)']);
    assert.equal(engine.atoms.get('difftwice:expanded')[`${sid}:checks`], true);
    assert.equal(engine.atoms.get('difftwice:expanded')[`${sid}:probes`], true);
    write({ ...state, kind: 'plan', subject: { path: 'plan.md' }, phase: 'codex-failed', pending: { round: 2, error: 'Connection lost' } });
    await engine.tick();
    const failed = await draw();
    assert.match(paneText(failed), /Connection lost/);
    assert.ok(byKey(byKey(failed, rejectRich ? 'needs-a-look' : 'failure'), 'check-3'));
    assert.ok(byKey(failed, 'probe-10'));
    await engine.press(failed, 'fold-checks');
    const folded = await draw();
    assert.equal(byKey(folded, 'check-3'), undefined);
    assert.ok(byKey(folded, 'probe-10'));
    write({ ...buildOf('checks'), phase: 'awaiting-review', ...verificationRound(receipt) });
    await engine.tick();
    const build = await draw();
    assert.equal(byKey(build, 'probes'), undefined);
    assert.equal(byKey(build, 'needs-a-look'), undefined);
    assert.deepEqual(lines(byKey(build, 'build-checks')), ['[▸ Round 1 · Claude is reviewing · 12 checks failed]']);
    await engine.press(build, 'fold-build-checks');
    const checks = byKey(await draw(), 'build-checks');
    assert.deepEqual(lines(byKey(checks, 'check-0')), ['Probe 5.', 'failed: runs a Python script (exit 1)']);
    assert.ok(byKey(checks, 'check-11'));
    assert.equal(byKey(checks, 'fold-checks'), undefined);
    await engine.press(checks, 'fold-build-checks');
    assert.equal(byKey(await draw(), 'check-0'), undefined);
  });
}

for (const rejectRich of [false, 'validation']) {
  await test(`unfinished builds keep the previous round's checks out of the alert and failure cards (plain: ${!!rejectRich})`, async () => {
    const { engine, write, stateHome, sid } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
    const checks = logged.checks.filter(c => c.outcome === 'failed').slice(0, 8);
    const state = { ...buildOf('checks'), ...verificationRound({ label: 'executed', checks, gaps: [] }) };
    const pending = { round: 2, startedAt: ago(1000), queuedAt: ago(2000), error: 'Lost connection' };
    const lock = path.join(stateHome, sid, 'lock');
    for (const [phase, gone] of [['queued', false], ['awaiting-codex', false], ['awaiting-codex', true], ['codex-failed', false]]) {
      write({ ...state, phase, pending });
      if (gone || phase === 'codex-failed') fs.rmSync(lock, { force: true });
      else fs.writeFileSync(lock, '42424242');
      await engine.tick();
      const pane = await engine.render('Pane');
      assert.equal(engine.atoms.get('difftwice:view').isProcessGone, gone);
      if (gone || phase === 'codex-failed') assert.match(paneText(pane), /retry/i);
      assert.equal(byKey(pane, 'needs-a-look'), undefined);
      assert.equal(byKey(pane, 'verification-summary'), undefined);
      assert.equal(byKey(pane, 'check-0'), undefined);
      assert.equal(byKey(pane, 'fold-build-checks').props.dimColor, true);
      assert.deepEqual(lines(byKey(pane, 'build-checks')), ['[▸ Round 1 · Claude is reviewing · 8 checks failed]']);
      await engine.press(pane, 'fold-build-checks');
      const open = await engine.render('Pane');
      assert.ok(byKey(byKey(open, 'build-checks'), 'check-7'));
      assert.equal(byKey(byKey(open, 'failure'), 'check-0'), undefined);
      assert.equal(byKey(open, 'fold-checks'), undefined);
      await engine.press(open, 'fold-build-checks');
    }
  });

  await test(`build checks return to warnings for an owner decision and at the end (plain: ${!!rejectRich})`, async () => {
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
    const checks = [
      { command: 'lint', outcome: 'passed', confirmation: 'unconfirmed' },
      { command: 'unit', outcome: 'passed', confirmation: 'contradicted', note: 'Claimed success.' },
      ...logged.checks.filter(c => c.outcome === 'failed').slice(0, 2),
    ];
    const summary = 'The command log does not confirm 1 check · The command log contradicts 1 reported result · 3 checks failed';
    const state = { ...buildOf('checks'), engine: 'agy', ...verificationRound({ label: 'partial', checks, gaps: [] }) };
    const draw = async fields => {
      write({ ...state, ...fields });
      await engine.tick();
      return engine.render('Pane');
    };
    for (const next of [escalation('C1'), { phase: 'done' }, { phase: 'done', decision: { action: 'done', cause: 'as-is', issues: [] } }]) {
      const pane = await draw({ phase: 'awaiting-review' });
      assert.equal(byKey(pane, 'needs-a-look'), undefined);
      assert.equal(byKey(pane, 'fold-build-checks').props.label, '▸ Round 1 · Claude is reviewing · ' + summary);
      await engine.press(pane, 'fold-build-checks');
      const open = await engine.render('Pane');
      assert.deepEqual(lines(byKey(open, 'check-0')), ['lint', 'unconfirmed']);
      assert.deepEqual(lines(byKey(open, 'check-1')), ['Claimed success.', 'contradicted: unit']);
      assert.ok(byKey(open, 'check-3'));
      await engine.press(open, 'fold-build-checks');
      const stopped = await draw(next);
      assert.equal(byKey(stopped, 'fold-build-checks'), undefined);
      assert.equal(byKey(stopped, 'verification-summary').props.color, 'warning');
      assert.equal(paneText(byKey(stopped, 'verification-summary')), summary);
      assert.equal(byKey(stopped, 'fold-checks').props.label, 'Show 1 more');
      assert.equal(byKey(stopped, 'check-3'), undefined);
    }
    const rounds = [...state.rounds, { n: 2, kind: 'post-approval' }, { n: 3, kind: 'snapshot-recovery' }];
    const changed = await draw({ round: 3, rounds, phase: 'awaiting-review',
      readOnlyViolations: [{ path: 'unexpected.js', change: 'added' }] });
    assert.match(byKey(changed, 'fold-build-checks').props.label, /Round 1 ·/);
    assert.match(paneText(byKey(changed, 'needs-a-look')), /unexpected.js/);
    const failed = await draw({ phase: 'codex-failed', pending: { round: 2, turnChanges: [{ path: 'edited.js', change: 'changed' }] } });
    assert.match(paneText(byKey(failed, 'needs-a-look')), /edited.js/);
    assert.equal(byKey(failed, 'verification-summary'), undefined);
  });
}

for (const kind of ['code', 'build']) {
  await test(`${kind}: the pane, band, widget and toast count the same failures as the runner`, async () => {
    const { engine, write } = await languageEngine({ language: 'en' });
    for (const [i, { name, label, checks, failures, detail }] of failureCases.entries()) {
      const round = i + 1;
      const state = { ...(kind === 'build' ? buildOf('receipt') : {}), phase: 'done', round, issues: {},
        decision: { action: 'done', reason: 'Approved', issues: [] },
        rounds: [{ n: round, verdict: 'approve', verification: { label, checks, gaps: [] } }] };
      write(state);
      await engine.tick();
      const pane = await engine.render('Pane', { bodyColumns: 44 });
      const widget = await engine.render('Pane', { placement: 'widget', bodyColumns: 44 });
      const band = paneText(await engine.render('AbovePrompt', { bodyColumns: 44 }));
      const toast = engine.toasts.at(-1);
      if (failures.length) {
        const warning = failures.length === 1 ? failedDone.en[kind]
          : `${kind === 'build' ? 'Build' : 'Review'} complete · 2 checks failed`;
        for (const text of [paneText(byKey(pane, 'status')), paneText(widget), band, toast]) {
          assert.ok(text.includes(warning), `${name}: ${text}`);
          assert.doesNotMatch(text, /✅|✓/);
        }
        assert.match(toast, /⚠/);
        assert.ok(lines(widget).includes(failures.map(f => f.replace(' (reported as passed)', '')).join(', ')), name);
        if (checks[0].confirmation === 'contradicted') {
          assert.deepEqual(lines(byKey(pane, 'check-0')), ['npm test', 'contradicted (exit 1)']);
        }
        if (kind === 'build') {
          write({ ...state, phase: 'finished' });
          await engine.tick();
          const finished = await engine.render('Pane', { bodyColumns: 44 });
          const ready = await engine.render('Pane', { placement: 'widget', bodyColumns: 44 });
          for (const tree of [finished, ready]) {
            const status = byKey(tree, 'status');
            assert.match(paneText(status), /Ready to merge/, name);
            assert.equal(status.props.backgroundColor, 'success', name);
          }
          assert.match(paneText(byKey(finished, 'verification-summary')), /checks? failed/, name);
        }
      } else {
        assert.match(toast, /✓$/, name);
        assert.ok(band.includes('✅ done'), name);
        assert.equal(byKey(widget, 'status').props.backgroundColor, 'success', name);
        if (detail) assert.deepEqual(lines(byKey(pane, 'check-0')), ['npm test', detail], name);
        else assert.equal(byKey(pane, 'needs-a-look'), undefined, name);
      }
    }
  });
}

for (const [language, done, approved, skipped, failed, gaps] of [
  ['en', '✅ done', 'Claude approved · no issues found', 'skipped', 'failed', 'Codex did not check: '],
  ['ru', '✅ готово', 'Claude одобрил · замечаний нет', 'пропущено', 'упало', 'Codex не проверял: '],
  ['zh', '✅ 已完成', 'Claude 已批准 · 没有发现问题', '已跳过', '失败', 'Codex 未检查：'],
]) {
  for (const kind of ['code', 'build']) {
    await test(`check results appear in the status chip, task list, band, widget and toast (${kind}, ${language})`, async () => {
      const { engine, sid, write } = await languageEngine({ language }, {}, undefined, { store: new Map([['prefs', { sound: true }]]) });
      engine.setFile(`${APP_SFX}/${APP_SOUNDS[1]}`, false);
      write({ phase: 'done', updatedAt: ago(60_000) }, '20991231-123455-abcd');
      const check = (command, exit_code) => ({
        command, outcome: exit_code ? 'failed' : 'passed', note: '', confirmation: 'confirmed',
        event: { command, exit_code, status: exit_code ? 'failed' : 'completed' },
      });
      const turn = (n, ...checks) => ({ n, verdict: 'approve', verification: { label: 'executed', checks, gaps: [] } });
      const failure = check('npm test', 1);
      const warning = failedDone[language][kind];
      for (const [rounds, hasFailure] of [
        [[turn(1, failure)], true],
        [[turn(1, failure), turn(2, failure, check('npm test', 0))], false],
        [[turn(1, failure), turn(2, failure), turn(3, check('make lint', 0))], false],
        ...rerunCases.map(({ checks, hasFailure }, i) => [[turn(i + 4, ...checks)], hasFailure]),
      ]) {
        const failedCommand = rounds.at(-1).verification.checks.find((c) => c.outcome === 'failed')?.command;
        if (kind === 'build') rounds.push({ n: rounds.at(-1).n + 1, kind: 'post-approval', verdict: 'approve' });
        write({
          ...(kind === 'build' ? buildOf('receipt') : {}), phase: 'done', round: rounds.at(-1).n, rounds,
          decision: { action: 'done', reason: 'Approved', issues: [] }, issues: {},
        });
        const cues = engine.sounds.length;
        const toasts = engine.toasts.length;
        await engine.tick();
        assert.deepEqual(engine.sounds.slice(cues), ['sounds/done.wav']);
        assert.equal(engine.toasts.length, toasts + 1);
        const toast = engine.toasts.at(-1);
        if (hasFailure) {
          assert.ok(toast.includes(warning), toast);
          assert.match(toast, /⚠/);
          assert.doesNotMatch(toast, /✅|✓/);
        } else {
          assert.match(toast, /✓$/);
          assert.ok(!toast.includes(warning));
        }
        for (const surface of ['terminal', 'desktop', 'mobile']) {
          const options = { surface, bodyColumns: surface === 'mobile' ? 44 : 80 };
          const pane = await engine.render('Pane', options);
          const widget = await engine.render('Pane', { ...options, placement: 'widget' });
          const row = byKey(pane, `task-${sid}`);
          const band = await engine.render('AbovePrompt', options);
          const tone = hasFailure ? 'warning' : 'success';
          for (const tree of [pane, widget]) {
            const chip = byKey(tree, 'status');
            assert.equal(chip.props.backgroundColor, tone);
            assert.equal(paneText(chip).trim() === warning, hasFailure);
          }
          for (const tree of [row, band]) {
            const text = nodes(tree).find((node) => node.type === 'Text');
            assert.equal(text.props.color, tone);
            assert.ok(paneText(text).includes(hasFailure ? warning : done), paneText(text));
            if (hasFailure) assert.doesNotMatch(paneText(text), /✅|✓/);
          }
          if (hasFailure) {
            assert.deepEqual(lines(byKey(byKey(pane, 'needs-a-look'), 'check-0')), [failedCommand, `${failed} (exit 1)`]);
            assert.match(paneText(widget), /npm test/);
            assert.doesNotMatch(paneText(widget), /✅|✓/);
          } else {
            assert.equal(byKey(pane, 'needs-a-look'), undefined);
            assert.doesNotMatch(paneText(widget), /verification:|проверка:|验证：/);
            assert.equal(byKey(pane, 'result'), undefined, 'legacy state');
          }
        }
      }
    });
  }

  await test(`${language}: DONE in pane and band carries the last Codex verification, including after post-approval`, async () => {
    const { engine, write } = await languageEngine({ language });
    for (const label of ['executed', 'partial', 'static-analysis-only', 'unknown']) {
      const receipt = {
        label,
        checks: label === 'executed' ? [{ command: 'node --test', outcome: 'passed', note: '', confirmation: 'confirmed' }] : [
          { command: 'npm run integration', outcome: 'skipped', note: 'Missing credentials', confirmation: 'skipped' },
          ...(label === 'partial' ? [{ command: 'node repro.mjs', outcome: 'failed', note: 'Reproduced crash', confirmation: 'confirmed', event: { exit_code: 1, status: 'failed' } }] : []),
        ],
        gaps: label === 'executed' ? [] : ['Browser path not inspected'],
      };
      write({
        ...buildOf('receipt'), phase: 'done', round: 2,
        result: { by: 'reviewer', resolved: 0, withdrawn: 0, open: 0, sentBack: 0,
          ...(label === 'unknown' ? {} : { ran: label === 'static-analysis-only' ? 0 : 1, passed: label === 'executed' ? 1 : 0 }),
          ...(label === 'executed' ? { test: 'node --test' } : {}) },
        rounds: [
          { n: 1, verdict: 'approve', ...(label === 'unknown' ? {} : { verification: receipt }) },
          { n: 2, kind: 'post-approval', verdict: 'approve' },
        ],
        decision: { action: 'done', reason: 'Approved', issues: [] }, issues: {},
      });
      await engine.tick();
      const pane = lines(await engine.render('Pane'));
      const band = lines(await engine.render('AbovePrompt'));
      const pass = { en: 'Codex: node --test passed', ru: 'Codex: node --test прошёл', zh: 'Codex：node --test 已通过' }[language];
      const none = outcomes[language].noChecks;
      const result = label === 'executed' ? approved + ' · ' + pass : label === 'static-analysis-only' ? approved + ' · ' + none : approved;
      assert.ok(pane.includes(result), pane.join('\n'));
      const widget = lines(await engine.render('Pane', { placement: 'widget' }));
      assert.equal(widget.at(-1), label === 'partial' ? 'node repro.mjs' : result);
      assert.ok(band[0].includes(label === 'partial' ? failedDone[language].build : '✅ ' + approved), band.join('\n'));
      assert.doesNotMatch([...pane, ...band].join('\n'), /executed|partial|static-analysis-only|Confirmed|Подтверждено|已确认/);
      if (label === 'partial' || label === 'static-analysis-only') {
        assert.ok(pane.some((line) => line.includes(`${skipped}: npm run integration — Missing credentials`)), pane.join('\n'));
        if (label === 'partial') {
          assert.ok(pane.includes('Reproduced crash'));
          assert.equal(pane[pane.indexOf('Reproduced crash') + 1], `${failed}: node repro.mjs (exit 1)`);
        }
        assert.ok(pane.some((line) => line.endsWith(`${gaps}Browser path not inspected`)), pane.join('\n'));
      }
    }
    write({ phase: 'done', updatedAt: ago(11 * 60_000) });
    await engine.tick();
    assert.equal(await engine.render('AbovePrompt'), BELOW, 'an old DONE does not occupy the band');
  });
}

await test('only failures in the log after the last pass of the same command count', async () => {
  const { engine, write } = await languageEngine({ language: 'ru' });
  const check = (command, exit_code, confirmation = 'confirmed') => ({
    command, outcome: exit_code ? 'failed' : 'passed', confirmation, note: '',
    event: { command, exit_code, status: exit_code ? 'failed' : 'completed' },
  });
  const checks = [check('npm test', 1), check('npm test', 0), check('npm test', 1), check('npm test', 0, 'unconfirmed'),
    check('npm test --coverage', 0), check('make lint', 1), check('make fmt', 1, 'contradicted')];
  write({ phase: 'done', issues: {}, rounds: [{ n: 1, verdict: 'approve', verification: { label: 'partial', checks, gaps: [] } }] });
  await engine.tick();
  const widget = await engine.render('Pane', { placement: 'widget' });
  assert.equal(paneText(byKey(widget, 'status')).trim(), 'Ревью окончено · упали 2 проверки');
  assert.ok(lines(widget).includes('npm test, make lint'));
});

await test('ru: a check fed a script on a here-document is named by what it runs, never by its whole source', async () => {
  const { engine, write } = await languageEngine({ language: 'ru' });
  const script = "python3 - <<'PY'\nfrom pathlib import Path\nassert Path('a.txt').read_text() == 'x', 'differs'\nprint('PASS')\nPY";
  write({
    ...buildOf('heredoc'), phase: 'done', round: 1,
    rounds: [{ n: 1, verdict: 'approve', verification: { label: 'partial', gaps: ['Browser path not inspected'], checks: [
      { command: script, outcome: 'passed', note: '', confirmation: 'unconfirmed', event: { command: script, exit_code: 0, status: 'completed' } },
      { command: `npm run e2e -- ${'--grep slow '.repeat(12)}`, outcome: 'skipped', note: 'No browser', confirmation: 'skipped' },
    ] } }],
    decision: { action: 'done', reason: 'Approved', issues: [] }, issues: {},
  });
  await engine.tick();
  const tree = await engine.render('Pane');
  const pane = lines(tree);
  assert.deepEqual(lines(byKey(tree, 'check-0')), ['запускает скрипт Python', 'не подтверждено (exit 0)']);
  assert.ok(pane.some((line) => line.includes('пропущено: npm run e2e')), pane.join('\n'));
  assert.ok(!pane.some((line) => line.includes('read_text') || line.includes('--grep slow '.repeat(8))), pane.join('\n'));
});

await test('ru: what Codex did not check is a plain note; only a check that failed or lacks evidence draws attention', async () => {
  const { engine, write } = await languageEngine({ language: 'ru' });
  const passed = (command) => ({ command, outcome: 'passed', note: '', confirmation: 'confirmed', event: { command, exit_code: 0, status: 'completed' } });
  const failed = (command) => ({ command, outcome: 'failed', note: 'broke', confirmation: 'confirmed', event: { command, exit_code: 1, status: 'failed' } });
  const done = (checks, gaps) => write({
    ...buildOf('note'), phase: 'done', round: 1,
    rounds: [{ n: 1, verdict: 'approve', verification: { label: 'partial', checks, gaps } }],
    decision: { action: 'done', reason: 'Approved', issues: [] }, issues: {},
  });
  const receipt = async () => {
    await engine.tick();
    const all = nodes(await engine.render('Pane')).filter((n) => n.type === 'Text').map((n) => ({ text: n.children.join(''), props: n.props }));
    return { warnings: all.filter((n) => n.props.key?.startsWith('verification-') && n.props.color === 'warning').map((n) => n.text),
      notes: all.filter((n) => n.text.startsWith('Подтверждено')) };
  };

  done(['make check', 'node a.mjs', 'node b.mjs', 'node c.mjs'].map(passed), ['Graylog not queried', 'Ranking not reviewed']);
  let { warnings, notes } = await receipt();
  assert.deepEqual(warnings, []);
  assert.deepEqual(notes.map((n) => n.text), ['Подтверждено 4 из 4 · Codex не проверял: Graylog not queried; Ranking not reviewed']);
  assert.ok(notes[0].props.dimColor || ['subtle', 'inactive'].includes(notes[0].props.color));

  // a failure the rerun put right is history; the count leaves it out
  done([failed('node verify.mjs'), passed('node verify.mjs'), passed('make check')], ['Graylog not queried']);
  ({ warnings, notes } = await receipt());
  assert.deepEqual(warnings, []);
  assert.deepEqual(notes.map((n) => n.text), ['Подтверждено 2 из 2 · Codex не проверял: Graylog not queried']);

  // a failure nothing put right, and a claim the log does not back, do draw attention
  done([failed('node verify.mjs'), { command: 'npm test', outcome: 'passed', note: '', confirmation: 'unconfirmed' }, passed('make check')], []);
  ({ warnings, notes } = await receipt());
  assert.deepEqual(warnings, ['Журнал команд не подтверждает 1 проверку · Упала 1 проверка']);
  assert.deepEqual(notes.map((n) => n.text), ['Подтверждено 2 из 3']);
});

await test('the default option draws English with an English locale and with no locale available', async () => {
  for (const env of [{ LANG: 'en_US.UTF-8' }, {}]) {
    const { engine } = await languageEngine(undefined, env);
    const pane = lines(await engine.render('Pane')).join('\n');
    assert.match(pane, LANGUAGE_TEXT.en.empty);
    assert.doesNotMatch(pane, /[А-Яа-яЁё\u3400-\u9fff]/);
  }
});

await test('auto uses the first nonempty LC_ALL, LC_MESSAGES or LANG', async () => {
  const cases = [
    [{ LANG: 'ru_RU.UTF-8' }, 'ru'],
    [{ LANG: 'zh_CN.UTF-8' }, 'zh'],
    [{ LC_ALL: 'en_US.UTF-8', LANG: 'ru_RU.UTF-8' }, 'en'],
    [{ LC_ALL: 'ru_RU.UTF-8', LC_MESSAGES: 'en_US.UTF-8', LANG: 'zh_CN.UTF-8' }, 'ru'],
    [{ LC_MESSAGES: 'zh_CN.UTF-8', LANG: 'ru_RU.UTF-8' }, 'zh'],
    [{ LC_ALL: '', LC_MESSAGES: '', LANG: 'zh_CN.UTF-8' }, 'zh'],
    [{ LC_ALL: 'C', LANG: 'zh_CN.UTF-8' }, 'en'],
    [{ LANG: 'de_DE.UTF-8' }, 'en'],
  ];
  for (const [env, language] of cases) {
    const { engine } = await languageEngine({ language: 'auto' }, env);
    assert.match(lines(await engine.render('Pane')).join('\n'), LANGUAGE_TEXT[language].empty, JSON.stringify(env));
  }
});

const appleLanguages = (stdout, exitCode = 0) => ({ exitCode, stdout, stderr: '' });
await test('auto falls back to the first macOS preferred language when locale variables are empty', async () => {
  const cases = [
    ['(\n    "ru-CY",\n    "el-CY",\n    "en-CY"\n)\n', 'ru'],
    ['(\n    "zh-Hans-CN",\n    en\n)', 'zh'],
    ['("en-US", "ru-CY")', 'en'],
    ['(en)', 'en'],
    ['(ru, en)', 'ru'],
    ['(zh, en)', 'zh'],
    ['("el-CY", "ru-CY")', 'en'],
  ];
  for (const [stdout, language] of cases) {
    const { engine } = await languageEngine(undefined, { LC_ALL: '', LC_MESSAGES: '', LANG: '' }, appleLanguages(stdout));
    assert.match(lines(await engine.render('Pane')).join('\n'), LANGUAGE_TEXT[language].empty, stdout);
    assert.deepEqual(engine.procs.filter((command) => command.startsWith('defaults')), ['defaults read -g AppleLanguages']);
  }
});

await test('unavailable, failed, empty or malformed macOS preferences fall back to English', async () => {
  const cases = [
    new Error('spawn defaults ENOENT'),
    appleLanguages('(ru)', 1),
    ...['', '()', '( )', 'ru-CY', '("ru-CY)', '("ru-CY"', '("ru-CY", ???)', '("ru-CY",)'].map((text) => appleLanguages(text)),
  ];
  for (const result of cases) {
    const { engine } = await languageEngine({ language: 'auto' }, {}, result);
    assert.match(lines(await engine.render('Pane')).join('\n'), LANGUAGE_TEXT.en.empty);
  }
});

await test('environment variables and explicit settings win without reading macOS preferences', async () => {
  const cases = [
    [undefined, { LANG: 'en_US.UTF-8' }, 'en'],
    [{ language: 'auto' }, { LC_ALL: 'C', LANG: 'zh_CN.UTF-8' }, 'en'],
    [{ language: 'auto' }, { LC_MESSAGES: 'zh_CN.UTF-8', LANG: 'en_US.UTF-8' }, 'zh'],
    ...['en', 'ru', 'zh'].map((language) => [{ language }, {}, language]),
  ];
  for (const [options, env, language] of cases) {
    const { engine } = await languageEngine(options, env, appleLanguages('("ru-CY")'));
    assert.match(lines(await engine.render('Pane')).join('\n'), LANGUAGE_TEXT[language].empty);
    assert.ok(!engine.procs.some((command) => command.startsWith('defaults')), JSON.stringify({ options, env }));
  }
});

for (const language of ['auto', 'en', 'ru', 'zh']) {
  await test(`${language}: pane, band, footer, toast, context, Stop hold, guard and decisions use the chosen language`, async () => {
    // An explicit option must override the locale, including an English option over a Russian locale.
    const options = language === 'auto' ? undefined : { language };
    const env = language === 'auto' ? { LANG: 'en_US.UTF-8' } : { LC_ALL: language === 'ru' ? 'zh_CN.UTF-8' : 'ru_RU.UTF-8' };
    const { engine, sid, write } = await languageEngine(options, env);
    const expected = LANGUAGE_TEXT[language === 'auto' ? 'en' : language];
    assert.match(lines(await engine.render('Pane')).join('\n'), expected.empty);
    write();
    await engine.tick();
    const pane = lines(await engine.render('Pane')).join('\n');
    const band = lines(await engine.render('AbovePrompt')).join('\n');
    assert.match(pane, expected.pane);
    assert.match(band, expected.band);
    assert.ok(engine.toasts.some((text) => expected.toast.test(text)), engine.toasts.join('\n'));
    const context = (await engine.prompt('How is the review going?')).context.join('\n');
    assert.match(context, expected.context);
    assert.ok(context.includes(`${RUNNER} status --session ${sid}`), context);
    assert.doesNotMatch(context, /node "/);
    await engine.bash(`${RUNNER} status --session ${sid}`);
    const hold = (await engine.stop()).block ?? '';
    assert.ok(hold.startsWith(`difftwice ${sid}:`), hold);
    assert.match(hold, expected.hold);
    const deny = (await engine.bash('git commit -m test')).deny ?? '';
    assert.match(deny, expected.deny);
    write({ phase: 'escalated', decision: { action: 'escalate', reason: 'Owner decision needed', issues: ['C1'] } });
    await engine.tick();
    const footerText = (await footer(engine)).join('\n');
    assert.match(footerText, expected.footer);
    await engine.press(await engine.render('Pane'), 'pick-codex-C1');
    const submitted = engine.submitted.at(-1);
    assert.ok(submitted.startsWith(`difftwice ${sid}:`), submitted);
    assert.match(submitted, expected.decisions);
    assert.match(submitted, expected.codex);
    // Build reverses the roles: siding with Claude keeps the issue open with an owner ruling;
    // siding with Codex withdraws it. The structured flag stays stable in every language.
    write({
      kind: 'build', round: 2, subject: { repo, worktree: repo, branch: 'difftwice/localized' },
      phase: 'escalated', decision: { action: 'escalate', reason: 'Owner decision needed', issues: ['C1', 'C2'] },
    });
    await engine.tick();
    await engine.press(await engine.render('Pane'), 'pick-claude-C1');
    await engine.press(await engine.render('Pane'), 'pick-codex-C2');
    await engine.press(await engine.render('Pane'), 'send-decisions');
    const buildSubmitted = engine.submitted.at(-1);
    assert.ok(buildSubmitted.startsWith(`difftwice ${sid}:`), buildSubmitted);
    assert.match(buildSubmitted, expected.decisions);
    assert.match(buildSubmitted, expected.ownerMarker);
    assert.match(buildSubmitted, /C1:.*owner: true/);
    assert.match(buildSubmitted, /C2:.*status withdrawn, owner: true/);
    if (language === 'en' || language === 'auto') {
      const commands = await Promise.all(['', 'status', 'sound on', 'stop', 'help'].map((args) => engine.command('difftwice', args)));
      assert.doesNotMatch([
        pane, band, context, hold, deny, footerText, submitted, buildSubmitted, ...engine.toasts, ...engine.statuses,
        ...engine.suggested, ...commands.map((reply) => reply.text ?? ''),
      ].join('\n'), /[А-Яа-яЁё\u3400-\u9fff]/, 'all mod-authored text is English');
    }
  });
}

const localeTables = {};
await test('locale tables have exactly the English keys and matching value types', async () => {
  const tables = localeTables;
  for (const language of ['en', 'ru', 'zh']) {
    const dir = path.join(tmp, `locale-${language}`);
    fs.mkdirSync(dir);
    const file = compile(path.join(HERE, '..', 'hooks', 'locales', `${language}.ts`), dir);
    const module = await import(pathToFileURL(file).href);
    tables[language] = module[language];
    assert.equal(typeof tables[language], 'object', `${language} exports its locale table`);
  }
  const contract = (table) => Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => [key, value && typeof value === 'object' ? contract(value) : typeof value]));
  assert.deepEqual(contract(tables.ru), contract(tables.en));
  assert.deepEqual(contract(tables.zh), contract(tables.en));
});

await test('unknown recheck states still show the original evidence and malformed checks leave the pane usable', async () => {
  for (const rejectRich of [false, 'validation']) {
    const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
    const checks = [{ command: 'npm test', exit: 1, note: 'Wrong output.', again: null }];
    const issues = {
      C1: issue('C1', 'resolved', 'high', { recheck: { state: 'passed' } }),
      C2: issue('C2', 'resolved', 'high', { recheck: { state: 'failed', checks: [null] } }),
      C3: issue('C3', 'resolved', 'high', { recheck: { state: 'none', round: 1, checks } }),
    };
    const unknown = ['future', '__proto__', 'constructor', 'toString'].map((state, index) => {
      const id = 'C' + (index + 4);
      issues[id] = issue(id, 'resolved', 'high', { recheck: { state, round: 1, checks } });
      return id;
    });
    write({ phase: 'done', round: 2, issues, decision: { action: 'done', issues: [] } });
    await engine.tick();
    const draw = () => engine.render('Pane', { bodyColumns: 44 });
    const folded = await draw();
    if (!rejectRich) for (const id of Object.keys(issues)) await engine.press(folded, `fold-${sid}:${id}`);
    const pane = await draw();
    assert.match(paneText(byKey(pane, 'issue-C3')), /check failed → not repeated/);
    for (const id of unknown) {
      const row = lines(byKey(pane, 'issue-' + id));
      assert.ok(row.includes(rejectRich ? `${id} · Issue ${id}` : `Issue ${id}`), row.join('\n'));
      assert.ok(row.includes('Round 1: Wrong output.'), row.join('\n'));
      assert.doesNotMatch(row.join('\n'), /→|\[object|undefined/);
    }
    if (!rejectRich) assert.match(paneText(byKey(pane, 'issue-C1')), /Codex: Body of C1/);
  }
});

for (const [language, locale] of Object.entries(localeTables)) {
  await test(language + ': a review saved before rechecks keeps its closed row and exchange', async () => {
    const { engine, write, sid } = await languageEngine({ language });
    const C1 = issue('C1', 'resolved', 'high', { codexReply: 'Accepted.', author: { action: 'fixed', round: 1, note: 'Edited.' } });
    write({ round: 2, issues: { C1, C2: issue('C2', 'open') } });
    await engine.tick();
    await engine.press(await engine.render('Pane'), 'fold-closed');
    const pane = await engine.render('Pane');
    assert.equal(lines(byKey(pane, 'issue-C1')).at(-1), C1.title);
    await engine.press(pane, `fold-${sid}:C1`);
    const row = lines(byKey(await engine.render('Pane'), 'issue-C1'));
    assert.deepEqual(row.slice(row.indexOf(C1.title)), [C1.title, 'Codex: Accepted.', `Claude (${locale.action.fixed}): Edited.`, locale.status.resolved]);
  });

  for (const rejectRich of [false, 'validation']) {
    await test(`${language}: closed rows and their checks at 44 columns (plain: ${!!rejectRich})`, async () => {
      const { engine, write, sid } = await languageEngine({ language }, {}, undefined, { rejectRich });
      const issues = {};
      for (const state of Object.keys(recheckText[language])) {
        for (const count of state === 'partial' ? [3] : [1, 5]) {
          const id = 'C' + (Object.keys(issues).length + 1);
          const checks = Array.from({ length: count }, (_, n) => ({
            command: n === 2 ? "python -c 'import csv\nassert hidden_source()'" : 'make test' + n,
            exit: n + 1, note: 'Bad input ' + n,
            again: state === 'passed' || (state === 'partial' && n === 0) ? { round: 2, exit: 0 }
              : state === 'failed' && n < 3 ? { round: 2, exit: n === 0 ? 1 : 0 } : null,
          }));
          const recheck = { state, round: 1, checks };
          if (state === 'other') recheck.other = { round: 2, command: 'make all', note: 'Broader test.' };
          issues[id] = issue(id, 'resolved', 'high', { recheck, closedRound: 2, codexReply: 'Accepted.',
            author: { action: 'fixed', round: 1, note: 'Edited.' } });
        }
      }
      write({ phase: 'done', round: 2, engine: 'agy', issues, decision: { action: 'done', issues: [] } });
      await engine.tick();
      const draw = () => engine.render('Pane', { surface: 'terminal', bodyColumns: 44 });
      const folded = await draw();
      for (const { id, title, recheck } of Object.values(issues)) {
        const [one, , many = one] = recheckText[language][recheck.state];
        const row = byKey(folded, `issue-${id}`);
        const heading = nodes(row).find(n => n.type === 'Text' && paneText(n).includes(title));
        assert.ok(heading?.props.dimColor && heading.props.wrap === 'wrap', paneText(row));
        assert.ok(paneText(heading).endsWith(recheck.checks.length === 5 ? many : one), paneText(row));
        if (!rejectRich) {
          assert.doesNotMatch(paneText(row), /Bad input/);
          await engine.press(folded, `fold-${sid}:${id}`);
        }
      }
      const pane = await draw();
      assert.equal(byKey(pane, 'needs-a-look'), undefined);
      for (const { id, recheck: { state, checks } } of Object.values(issues)) {
        const row = byKey(pane, `issue-${id}`);
        const story = lines(row);
        assert.ok(!nodes(row).some(n => n.props.color === 'warning'), story.join('\n'));
        const evidence = checks.slice(0, 3).flatMap(({ note, command, exit }, n) => {
          const text = nodes(row).find(node => node.type === 'Text' && paneText(node).endsWith(`(exit ${exit})`));
          assert.ok(text?.props.dimColor, story.join('\n'));
          if (n < 2) assert.equal(paneText(text), `${command} (exit ${exit})`);
          else assert.doesNotMatch(paneText(text), /hidden_source/);
          return [locale.checkNote(1, note), paneText(text)];
        });
        if (checks.length > 3) evidence.push(locale.checksLeft(2));
        const result = story.at(-3);
        const line = nodes(row).find(n => n.type === 'Text' && paneText(n) === result);
        assert.ok(line && !line.props.dimColor, story.join('\n'));
        assert.equal(line.props.color, ['passed', 'failed'].includes(state) ? undefined : 'subtle');
        if (checks.length <= 3) assert.equal(result, recheckText[language][state][1]);
        else if (state === 'failed') assert.equal(result, recheckText[language][state][3]);
        else {
          const repeated = checks.filter(c => c.again).length;
          assert.equal(result, locale.recheckLine[state](5, repeated, 2));
          assert.notEqual(result, recheckText[language][state][1]);
        }
        assert.deepEqual(story.slice(story.indexOf(evidence[0])), [...evidence, `Claude (${locale.action.fixed}): Edited.`,
          result, 'agy: Accepted.', locale.status.resolved]);
      }
    });
  }

  await test(language + ': continuation warns before the buttons and ignores a stale scope decision', async () => {
    const { engine, write } = await languageEngine({ language });
    const stop = { phase: 'escalated', round: 1, updatedAt: ago(100), brief: 'brief.md', issues: {},
      decision: { action: 'escalate', question: 'continue', cause: 'revise', reason: 'Changes requested', issues: [] } };
    const change = notes => write({ ...stop, rounds: [{ n: 1, verdict: 'revise', request_check: { status: 'narrowed', notes } }] });
    change('Missing JSON.');
    await engine.tick();
    const pane = await engine.render('Pane');
    const card = lines(byKey(pane, 'continuation'));
    const gap = card.indexOf(locale.acceptGap);
    assert.ok(gap > 0 && gap < card.indexOf('[' + locale.continuation.more + ']'), card.join('\n'));
    assert.equal(card[gap + 1], locale.requestCheck('Codex', 'narrowed', 'Missing JSON.', 1));
    change('Missing CSV.');
    await engine.hotkey(pane, '2');
    assert.deepEqual(engine.submitted, []);
  });

  await test(language + ': the inline demo fits the choices and outcome into the first six body rows', async () => {
    const d = locale.demo;
    for (const rejectRich of [false, true]) {
      const { engine } = await languageEngine({ language }, {}, undefined, { rejectRich });
      for (const [bodyColumns, height] of [[76, 6], [96, 8]]) {
        const pane = () => engine.render('Pane', { surface: 'terminal', placement: 'inline', bodyColumns, bodyRows: height });
        const firstRows = tree => demoRows(tree, bodyColumns, language).slice(0, height);
        for (const [digit, side, next] of [['1', 'codex', d.change], ['2', 'claude', d.keep]]) {
          await engine.command('difftwice', 'demo');
          const before = await pane();
          const rows = firstRows(before);
          assert.ok(rows[0].includes(d.chip) && rows[0].includes(d.leave), rows.join('\n'));
          const text = rows.join(' ');
          for (const part of [d.phone, '1: [Codex · ' + d.codex + ']', '2: [Claude · ' + d.claude + ']']) {
            assert.ok(text.includes(part), rows.join('\n'));
          }
          if (bodyColumns === 96) assert.ok(text.replace(/\s+/g, ' ').includes(d.choose), text);
          await engine.hotkey(before, digit);
          const after = firstRows(await pane());
          assert.ok(after[1].includes(d.decided) && after[1].includes(d[side]), after.join('\n'));
          const result = after.join(' ').replace(/\s+/g, ' ');
          const proof = `C1 · ${locale.recheckRow.passed(1, 1, 0)}`;
          assert.ok(rejectRich ? after[2] === proof : after[2].startsWith(`3: [▸ ${proof}]`), after.join('\n'));
          for (const part of [d.decided, d[side], ...(rejectRich ? [] : [d.proof]), next]) assert.ok(result.includes(part), result);
          if (!rejectRich) {
            // Both runs of the repeated check fit there too.
            await engine.hotkey(await pane(), '3');
            const runs = firstRows(await pane()).join('\n');
            assert.match(runs, /IndexError[^]*\(exit 1\)[^]*exit 0/, runs);
          }
        }
      }
    }
  });

  await test(language + ': only a short inline terminal compacts the demo card', async () => {
    const { engine } = await languageEngine({ language });
    await engine.command('difftwice', 'demo');
    for (const [bodyColumns, threshold] of [[76, 13], [96, 12]]) {
      for (const [surface, placement, bodyRows, compact] of [
        ['terminal', 'inline', threshold - 1, true], ['terminal', 'inline', threshold, false],
        ['terminal', 'dock', 6, false], ['desktop', 'dock', 6, false], ['mobile', 'inline', 6, false],
      ]) {
        const pane = await engine.render('Pane', { surface, placement, bodyColumns, bodyRows });
        const card = byKey(pane, 'esc-C3');
        const rows = demoRows(pane, bodyColumns, language);
        const subject = rows.findIndex(row => row.includes('acme/contacts-import'));
        const history = rows.findIndex(row => row.includes('C1 · Claude'));
        assert.ok(subject > 0 && history > subject, rows.join('\n'));
        assert.equal(rows[subject - (compact ? 2 : 3)], '');
        assert.equal(rows[history - 1], '');
        assert.equal(card.props.paddingY, compact ? undefined : 'sm');
        assert.equal(card.props.gap, compact ? undefined : 'sm');
        assert.ok(rows[compact ? 2 : 4].includes('C3'), rows.join('\n'));
        const top = rows.slice(0, threshold).join(' ').replace(/\s+/g, ' ');
        assert.ok(top.includes(locale.demo.choose), rows.join('\n'));
      }
    }
  });
}

await test('the demo matches a three-round code review under the shipped policy and isolates its card', async () => {
  const { engine, stateHome } = await languageEngine({ language: 'en' });
  const { en } = localeTables;
  const d = en.demo;
  const crash = issue('C1', 'open', 'high', { title: d.empty, body: d.repro });
  const bom = issue('C2', 'open', 'medium', { title: d.bom });
  const phone = issue('C3', 'open', 'medium', { title: d.phone, body: d.reviewer('020 7946 0123'), choice: d.codex });
  const dispute = { id: 'C3', action: 'disputed', note: d.author('020 7946 0456'), choice: d.claude, plain: d.author('020 7946 0456') };
  const command = 'pytest -q -k test_empty_csv';
  const review = (issues, exit_code) => ({
    commands: [{ command, exit_code }],
    reply: { ...turn('revise', issues).reply, checks: [{ command, outcome: exit_code ? 'failed' : 'passed',
      issue: 'C1', note: exit_code ? d.repro : '' }] },
  });
  scriptCodex([
    review([crash, bom, phone], 1),
    review([{ ...crash, status: 'resolved', reply: d.resolved }, { ...bom, status: 'withdrawn' }, phone], 0),
    turn('revise', [phone]),
  ]);
  const env = { DIFFTWICE_HOME: stateHome, DIFFTWICE_POLICY: path.join(HERE, '..', 'scripts', 'policy.mjs') };
  fs.writeFileSync(path.join(repo, 'a.js'), 'export const a = 6;\n');
  const start = twice(['start', '--kind', 'code'], '', env);
  assert.equal(start.code, 0, start.err);
  const sid = sessionId(start.out);
  const ledger = () => JSON.parse(fs.readFileSync(path.join(stateHome, sid, 'state.json'), 'utf8'));
  const rounds = [ledger()];
  for (const answers of [[{ id: 'C1', action: 'fixed', note: d.fix }, { id: 'C2', action: 'disputed', note: d.quote, choice: 'Keep the reader', plain: 'The file already opens correctly.' }, dispute], [dispute]]) {
    const reply = twice(['reply', '--session', sid, '--responses', '-'], responses(answers), env);
    assert.equal(reply.code, 0, reply.err);
    rounds.push(ledger());
  }
  assert.deepEqual(rounds.map(st => [st.round, st.decision.action, st.issues.C3.disputes]),
    [[1, 'continue', 0], [2, 'continue', 1], [3, 'escalate', 2]]);
  const state = rounds.at(-1);
  assert.match(state.decision.reason, /deadlock/);
  assert.deepEqual(state.decision.issues, ['C3']);
  assert.equal(state.issues.C1.recheck?.state, 'passed');
  await engine.tick();
  await engine.press(await engine.render('Pane'), 'fold-closed');
  await engine.press(await engine.render('Pane'), `fold-${sid}:C1`);
  const real = await engine.render('Pane');
  const pending = structuredClone(engine.atoms.get('difftwice:escalations'));
  await engine.command('difftwice', 'demo');
  await engine.hotkey(real, '1');
  await engine.press(real, 'pick-claude-C3');
  assert.deepEqual(engine.submitted, []);
  assert.deepEqual(engine.atoms.get('difftwice:escalations'), pending);

  await engine.press(await openDetails(engine), 'fold-closed');
  await engine.press(await engine.render('Pane'), 'fold-:demo::C1');
  const demo = await engine.render('Pane');
  assert.deepEqual(lines(byKey(demo, 'issue-C1')), lines(byKey(real, 'issue-C1')));
  assert.equal(engine.atoms.get('difftwice:demo').round, state.round);
  assert.ok(paneText(demo).includes(en.roundOf(state.round, state.maxRounds)));
  assert.deepEqual(nodes(demo).filter(n => /^round-\d+$/.test(n.props.key)).map(paneText),
    state.rounds.map(r => en.roundSummary(r.n, '1:00', r.verdict, r.open, '')));
  const marks = { open: '●', resolved: '✓', withdrawn: '↩' };
  for (const { id, title, status } of Object.values(state.issues)) {
    const row = lines(byKey(demo, `issue-${id}`));
    assert.ok(row.includes(marks[status]) && row.some(line => line.includes(title)), id);
  }
  assert.ok(lines(byKey(demo, 'esc-C3')).includes(en.disputedTimes(state.issues.C3.disputes)));
  await engine.press(demo, `task-${sid}`);
  assert.equal(paneText(await engine.render('Pane')), paneText(real));
  await engine.hotkey(await engine.render('Pane'), '1');
  assert.equal(engine.submitted.length, 1);
  assert.ok(engine.submitted[0].includes(d.codex));
});

await test('English uses singular and plural, Russian one/few/many, and Chinese unchanged nouns', async () => {
  const { en, ru, zh } = localeTables;
  for (const [n, issueWord, roundWord] of [
    [0, 'замечаний', 'раундов'], [1, 'замечание', 'раунд'], [2, 'замечания', 'раунда'],
    [5, 'замечаний', 'раундов'], [11, 'замечаний', 'раундов'], [21, 'замечание', 'раунд'],
  ]) {
    assert.ok(en.bandAuthor(1, 10, n).endsWith(`${n} ${n === 1 ? 'issue' : 'issues'}`));
    assert.equal(en.toastReviewDone('', n), `difftwice: review complete in ${n} ${n === 1 ? 'round' : 'rounds'} ✓`);
    assert.ok(ru.bandAuthor(1, 10, n).endsWith(`${n} ${issueWord}`));
    assert.equal(ru.toastReviewDone('', n), `difftwice: ревью завершено за ${n} ${roundWord} ✓`);
    assert.ok(zh.bandAuthor(1, 10, n).endsWith(`${n} 个问题`));
    assert.equal(zh.toastReviewDone('', n), `difftwice: 审查完成，共 ${n} 轮 ✓`);
  }
});

await test('durations and the age of Codex messages use each language’s units and phrasing', async () => {
  const expected = {
    en: ['2s', '6 min', '1h 5m', ', 2s ago', ', over 6 min ago'],
    ru: ['2 с', '6 мин', '1ч 5м', ', 2 с назад', ', больше 6 мин назад'],
    zh: ['2 秒', '6 分钟', '1 小时 5 分钟', '，2 秒前', '，超过 6 分钟前'],
  };
  for (const language of ['en', 'ru', 'zh']) {
    const locale = localeTables[language];
    assert.deepEqual([
      locale.seconds(2), locale.minutes(6), locale.hoursMinutes(1, 5),
      locale.wordsAgo(locale.seconds(2)), locale.wordsOlder(locale.minutes(6)),
    ], expected[language]);
  }
});

await doctorPaneTests({ test, languageEngine, localeTables, tmp, baseEnv });
await testDemo({ test, languageEngine, localeTables, compiled, ago, issue, escalation, repo, elsewhere, waitFor, cells });
await testCommitPane({ test, languageEngine, ago, paneText, byKey, waitFor, repo, elsewhere, TWICE });
await testCommitHook({ test, tmp, repo, elsewhere, languageEngine, ago, TWICE, git, twice, scriptCodex, turn, sessionId });

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} mod tests passed`);
