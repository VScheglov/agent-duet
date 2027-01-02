#!/usr/bin/env node
// Integration checks use the real runner and a fake only at the external CLI boundary.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRunnerCommands } from './answers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TWICE = path.join(HERE, '..', 'scripts', 'difftwice.mjs');
const matching = { status: 'matches', notes: 'checked', require: '', accept: '' };
const review = (extra = {}) => ({ verdict: 'revise', summary: 'agy reviewed', issues: [{ id: 'C1', status: 'open', severity: 'high', title: 'Check input', body: 'Evidence', location: 'a.js:1', recommendation: 'Guard it', choice: 'Validate the input', confidence: 0.9, reply: '', path: 'a.js', line: 1, quote: 'export const a = 2;' }], request_check: matching, checks: [], gaps: [], ...extra });
const build = { summary: 'agy implemented', request_check: matching, responses: [], questions: [], checks: [{ command: 'node --test', outcome: 'passed', note: '' }], gaps: [] };
const audit = { summary: 'agy audited', findings: [{ id: 'A1', severity: 'high', title: 'Audit finding', body: 'Evidence', location: 'a.js:1', recommendation: 'Fix it', confidence: 0.8 }], coverage: 'All files', notes: '' };

export async function agyTests(test, parent) {
  const root = path.join(fs.realpathSync(parent), 'agy');
  fs.mkdirSync(root, { recursive: true });
  let serial = 0;
  function setup(steps) {
    const dir = path.join(root, String(++serial));
    const cwd = path.join(dir, 'repo');
    const home = path.join(dir, 'state');
    const agyHome = path.join(dir, 'agy-home');
    const script = path.join(dir, 'script.json');
    const callsFile = path.join(dir, 'calls.json');
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(agyHome);
    fs.writeFileSync(path.join(agyHome, 'settings.json'), JSON.stringify({ model: 'Gemini 3.8 Flash (High)' }));
    fs.writeFileSync(script, JSON.stringify(steps));
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:DIFFTWICE|AGENT_DUET|CODEX_DUET)_/.test(key))), DIFFTWICE_HOME: home, DIFFTWICE_ENGINE: 'codex', DIFFTWICE_AGY_BIN: path.join(HERE, 'fake-agy.mjs'), DIFFTWICE_AGY_HOME: agyHome, FAKE_AGY_SCRIPT: script, FAKE_AGY_STATE: callsFile, FAKE_CODEX_SCRIPT: script, FAKE_CODEX_STATE: callsFile, DIFFTWICE_CODEX_BIN: path.join(HERE, 'fake-codex.mjs'), CODEX_HOME: path.join(dir, 'codex-home'), DIFFTWICE_MODEL: '', DIFFTWICE_EFFORT: '', DIFFTWICE_SANDBOX: 'inherit', DIFFTWICE_TIMEOUT_MIN: '', DIFFTWICE_TIMEOUT_MS: '', DIFFTWICE_KILL_GRACE_MS: '150', DIFFTWICE_POLICY: path.join(HERE, 'fixture-policy.mjs'), FIXTURE_DECISIONS: '{"1":"continue","2":"done"}', CLAUDE_CODE_SESSION_ID: '' };
    const run = (args, input = '', more = {}) => {
      const r = spawnSync(process.execPath, [TWICE, ...args], { cwd, env: { ...env, ...more }, input, encoding: 'utf8' });
      assertRunnerCommands(r.stdout);
      return { code: r.status, out: r.stdout, err: r.stderr };
    };
    const git = (...args) => {
      const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    };
    git('init', '-q');
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    fs.writeFileSync(path.join(cwd, 'a.js'), 'export const a = 1;\n');
    git('add', 'a.js');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
    fs.writeFileSync(path.join(cwd, 'a.js'), 'export const a = 2;\n');
    fs.writeFileSync(path.join(cwd, 'plan.md'), '# Plan\nRead the inputs.\n');
    const ids = () => fs.existsSync(home) ? fs.readdirSync(home).filter((id) => fs.existsSync(path.join(home, id, 'state.json'))) : [];
    const state = () => JSON.parse(fs.readFileSync(path.join(home, ids()[0], 'state.json'), 'utf8'));
    const calls = () => JSON.parse(fs.readFileSync(callsFile, 'utf8')).calls;
    const modelCalls = () => fs.existsSync(`${callsFile}.models`) ? fs.readFileSync(`${callsFile}.models`, 'utf8').trim().split('\n').length : 0;
    return { cwd, home, agyHome, env, run, state, calls, modelCalls, ids, callsFile, git };
  }
  const start = (kind, extra = []) => ['start', '--engine', 'agy', '--kind', kind, ...(kind === 'plan' || kind === 'file' ? ['--subject', 'plan.md'] : kind === 'audit' || kind === 'build' ? ['--subject', '-'] : []), ...extra];
  const feedback = JSON.stringify({ responses: [{ id: 'C1', action: 'fixed', note: 'fixed' }] });
  const eventsOf = (x, file, round = 1) => fs.readFileSync(path.join(x.home, x.state().id, `round-${round}.${file}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);

  await test('doctor and start: use the default when present and never switch engines without consent', () => {
    for (const codex of [false, true]) for (const agy of [false, true]) {
      const x = setup([{ reply: review({ verdict: 'approve', issues: [] }), commands: [{ command: 'npm test', exit_code: 1 }] }]);
      const env = {
        DIFFTWICE_ENGINE: undefined, FIXTURE_DECISIONS: '{"1":"done"}',
        DIFFTWICE_CODEX_BIN: codex ? x.env.DIFFTWICE_CODEX_BIN : path.join(x.cwd, 'codex'),
        DIFFTWICE_AGY_BIN: agy ? x.env.DIFFTWICE_AGY_BIN : path.join(x.cwd, 'agy'),
      };
      const run = (...args) => x.run(args, '', env);
      const doctor = run('doctor'), json = run('doctor', '--json');
      assert.deepEqual([doctor.code, json.code], codex ? [0, 0] : [1, 1], doctor.out + doctor.err);
      const checks = Object.fromEntries(JSON.parse(json.out).checks.map(c => [c.id, c]));
      assert.equal(checks.engine.status, codex ? 'ok' : agy ? 'warn' : 'fail');
      assert.equal(checks.agy.status, agy ? 'ok' : 'info');
      if (!codex && agy) {
        assert.equal(checks.codex.status, 'info');
        assert.equal(checks.codex.next, null);
        assert.deepEqual(checks.engine.next, { key: 'otherEngine', values: { other: 'agy' } });
        assert.match(doctor.out, /^info Codex .*\(not installed, optional\)$/m);
        assert.ok(doctor.out.includes('Codex is not installed, agy is. Start with /difftwice:run code --engine agy. To make agy the default, set DIFFTWICE_ENGINE=agy.'));
        assert.doesNotMatch(doctor.out, /^fail |Install Codex/m);
      } else if (!codex) {
        assert.equal(checks.codex.status, 'fail');
        assert.equal(checks.codex.next.key, 'noEngine');
        assert.equal(checks.engine.next.key, 'noEngine');
        assert.match(doctor.out, /Install Codex \(.*\) or agy \(.*\)\. One is enough\./);
      }
      if (codex !== agy) {
        const missing = codex ? 'agy' : 'codex', other = codex ? 'codex' : 'agy';
        const explicit = run('start', '--kind', 'code', '--engine', missing);
        assert.equal(explicit.code, 2);
        assert.ok(explicit.err.includes(`Install ${missing} or use --engine ${other}. Run "${TWICE}" doctor.`));
        for (const key of ['DIFFTWICE_ENGINE', 'AGENT_DUET_ENGINE', 'CODEX_DUET_ENGINE']) {
          const chosen = { ...env, [key]: missing };
          const configured = x.run(['doctor', '--json'], '', chosen);
          assert.equal(configured.code, 1);
          assert.equal(JSON.parse(configured.out).checks.find(c => c.id === missing).status, 'fail');
          assert.deepEqual(x.run(['start', '--kind', 'code'], '', chosen), explicit);
        }
      }
      assert.ok(!fs.existsSync(x.home));
      const first = run('start', '--kind', 'code');
      if (!codex) {
        assert.equal(first.code, 2);
        const advice = agy ? 'agy is installed. Ask the owner whether agy may review instead: the code then goes to Google. On their yes, repeat the command with --engine agy.'
          : 'Install Codex or agy, one is enough.';
        assert.ok(first.err.includes(`cannot find executable ${env.DIFFTWICE_CODEX_BIN}. ${advice} Run "${TWICE}" doctor.`), first.err);
        assert.ok(!fs.existsSync(x.home) && !fs.existsSync(x.callsFile));
        if (!agy) continue;
      }
      const accepted = codex ? first : run('start', '--kind', 'code', '--engine', 'agy');
      assert.equal(accepted.code, 0, accepted.err);
      assert.equal(x.state().engine, codex ? 'codex' : 'agy');
      assert.equal(x.state().result.ran, 1);
      assert.ok(accepted.out.includes(`Result: 1 check failed: npm test (not reported) · ${codex ? 'Codex' : 'agy'} approved · no issues found\nDecision: DONE`), accepted.out);
    }
  });

  await test('agy: truncated command parameters recover by planner and tool index, or explain an unconfirmed check', () => {
    const prefix = "node -e '/*" + '検'.repeat(515);
    const commands = [prefix + "*/process.exit(1)'", prefix + "*/process.exit(0)'", 'echo …'];
    const checks = commands.map((command, i) => ({ command, outcome: i === 0 ? 'failed' : 'passed', note: 'from the delegate' }));
    for (const missing of [false, true]) {
      const x = setup([{ reply: review({ checks }), commands: commands.map((command, i) => ({ command, exit_code: i === 0 ? 1 : 0 })), noFullTranscript: missing }]);
      const r = x.run(start('code'));
      assert.equal(r.code, 0, r.err);
      const clipped = [...prefix].slice(0, 512).join('') + '…';
      assert.ok(eventsOf(x, 'agy').some((e) => e.step_update?.tool_info?.parameters?.CommandLine === clipped));
      const items = eventsOf(x, 'events').filter((e) => e.item?.type === 'command_execution').map((e) => e.item);
      assert.deepEqual(items.map((item) => item.command), commands.flatMap((cmd, i) => Array(2).fill(missing && i < 2 ? clipped : cmd)));
      const receipt = x.state().rounds[0].verification;
      assert.deepEqual(receipt.checks.map((c) => c.command), commands);
      assert.deepEqual(receipt.checks.map((c) => c.confirmation), missing ? ['unconfirmed', 'unconfirmed', 'confirmed'] : ['confirmed', 'confirmed', 'confirmed']);
      assert.equal(receipt.label, missing ? 'partial' : 'executed');
      if (missing) {
        assert.equal(items[1].command_truncated, true);
        for (const c of receipt.checks.slice(0, 2)) assert.match(c.note, /from the delegate.*truncat/i);
        assert.match(r.out, /unconfirmed.*truncat/i);
      }
    }
  });

  await test('agy: run_command keeps the working directory for reruns', () => {
    const command = 'npm test';
    const commands = [{ command, cwd: '/backend', exit_code: 1 }, { command, cwd: '/frontend', exit_code: 0 }];
    const checks = [{ command, outcome: 'failed', note: '' }, { command, outcome: 'passed', note: '' }];
    const x = setup([{ commands, reply: review({ checks }) }]);
    const result = x.run(start('code'));
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(x.state().rounds[0].verification.checks.map((c) => c.event.cwd), ['/backend', '/frontend']);
    assert.match(result.out, /^Decision: .*verification: executed · 1 check failed: npm test$/m);
  });

  await test('agy: killed and cancelled commands cannot claim an exit from their output', () => {
    const preview = "The tool's output was truncated due to being too long. You can find the full output in a file at file:///tmp/output.txt.\n\nHere is a preview with the middle of the output truncated:\n";
    const commands = [
      { command: 'killed', rawOutput: 'Command was killed.\n\nCommand output:\nCommand exited with code 0.' },
      { command: 'cancelled', state: 'CANCELLED', rawOutput: 'Command exited with code 0.' },
      { command: 'no-header', rawOutput: 'Created At: now\nCommand output:\nCommand exited with code 0.' },
      { command: 'failure', rawOutput: preview + 'Created At: now\nCompleted At: now\nCommand exited with code 3.\n\nCommand output:\nCommand exited with code 0.' },
      { command: 'success', rawOutput: 'Command exited with code 0.\n\nCommand output:\nok' },
    ];
    const checks = commands.map(({ command }) => ({ command, outcome: command === 'failure' ? 'failed' : 'passed', note: '' }));
    const x = setup([{ commands, reply: review({ checks }) }]);
    assert.equal(x.run(start('code')).code, 0);
    const items = eventsOf(x, 'events').filter((e) => e.type === 'item.completed' && e.item?.type === 'command_execution').map((e) => e.item);
    assert.deepEqual(items.map((item) => item.exit_code), [null, null, null, 3, 0]);
    assert.ok(items.slice(0, 3).every((item) => item.status !== 'completed'));
    assert.deepEqual(x.state().rounds[0].verification.checks.map((c) => c.confirmation), ['unconfirmed', 'unconfirmed', 'unconfirmed', 'confirmed', 'confirmed']);
  });

  await test('agy: keep paid reviews and audits with missing or malformed severity', () => {
    const issue = review().issues[0];
    const issues = [{ ...issue, severity: 'unknown' }, { ...issue, id: 'C2', severity: undefined }];
    const x = setup([{ reply: review() }, { response: JSON.stringify(review({ issues })) }]);
    assert.equal(x.run(start('code')).code, 0);
    const next = x.run(['reply', '--session', x.state().id, '--responses', '-'], feedback);
    assert.equal(next.code, 0, next.err);
    assert.deepEqual(Object.values(x.state().issues).map(i => i.severity), ['high', 'medium']);

    const findings = [' High ', null].map((severity, i) => ({ ...audit.findings[0], id: `A${i + 1}`, severity }));
    const y = setup([{ reply: { ...audit, findings } }]);
    const result = y.run(start('audit'), 'Inspect');
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(y.state().findings.map(f => f.severity), ['high', 'medium']);
  });

  await test('agy: a successful audit keeps its answer and reports soft denials', () => {
    const denial = [{ action: 'command', display_name: 'Optional lookup' }];
    const x = setup([{ reply: audit, denied_actions: denial }]);
    const r = x.run(start('audit'), 'Inspect');
    assert.equal(r.code, 0, r.err);
    const s = x.state();
    assert.equal(s.audit.summary, audit.summary);
    assert.deepEqual(s.rounds[0].agyResult.denied_actions, denial);
    for (const out of [r.out, x.run(['status', '--session', s.id]).out, x.run(['report', '--session', s.id]).out]) assert.match(out, /denied.*Optional lookup/i);
    const y = setup([{ reply: audit, status: 'ERROR', denied_actions: denial }]);
    const failure = y.run(start('audit'), 'Inspect');
    assert.equal(failure.code, 1);
    assert.match(failure.err, /Optional lookup/);
    assert.match(failure.err, /Check the allowed tools in agy's settings/);
    assert.doesNotMatch(failure.err, /danger-full-access|globalPermissionGrants/);
  });

  await test('agy: a read-only MCP denial names the last failed call and offers valid ways to start again', () => {
    const call = (step_index, server, tool) => ({
      step_index, step_type: 'tool', state: 'ACTIVE', tool_name: 'call_mcp_tool',
      tool_info: { parameters: { ServerName: server, ToolName: tool } },
    });
    for (const kind of ['audit', 'plan']) {
      const x = setup([{
        updates: [
          call(50, 'other-server', 'older-error'), { step_index: 50, state: 'ERROR' },
          call(63, 'audit-server', 'read-records'), { step_index: 63, state: 'ERROR' },
          call(64, 'other-server', 'successful-call'), { step_index: 64, state: 'DONE' },
        ],
        denied_actions: [{ action: 'mcp', display_name: 'McpTool' }],
        response: '', stderr: 'jetski: no output produced\n', exitCode: 1,
      }]);
      const r = x.run(start(kind, kind === 'plan' ? ['--sandbox', 'read-only'] : []), 'Inspect');
      assert.equal(r.code, 1, r.err);
      const state = x.state();
      assert.equal(state.phase, 'codex-failed');
      const problem = state.pending.error;
      assert.match(problem, /agy denied mcp\(audit-server\/read-records\)/);
      assert.match(problem, kind === 'audit' ? /read-only audit.*could not ask for approval/ : /read-only turn.*could not ask for approval/);
      assert.match(problem, /Always Allow.*Antigravity/);
      assert.match(problem, /userSettings\.globalPermissionGrants\.allow in ~\/\.gemini\/config\/config\.json/);
      assert.match(problem, /forbid MCP in the task/);
      assert.match(problem, kind === 'audit' ? /start a new audit with --engine codex/i : /start a new session with --engine codex/i);
      assert.doesNotMatch(problem, /older-error|successful-call|McpTool|danger-full-access|agy's settings/);
      assert.ok(r.err.includes(problem));
    }
    const x = setup([{
      updates: [call(63, 'audit-server', 'clipped…'), { step_index: 63, state: 'ERROR' }],
      denied_actions: [{ action: 'mcp', display_name: 'McpTool' }],
      response: '',
    }]);
    assert.equal(x.run(start('audit'), 'Inspect').code, 1);
    const problem = x.state().pending.error;
    assert.match(problem, /agy denied an MCP tool.*mcp\(<server>\/<tool>\)/);
    assert.doesNotMatch(problem, /clipped…/);
  });

  await test('agy: malformed receipt fields leave build and review decisions intact', () => {
    const valid = { command: 'node --test', outcome: 'passed', note: '' };
    const x = setup([{ reply: { ...build, checks: [valid, {}], gaps: [false, 'external service'] }, commands: [{ command: valid.command }] }]);
    const r = x.run(start('build'), "# Implement\n## Owner's request\n> Keep this feature.\n");
    assert.equal(r.code, 0, r.err);
    const s = x.state();
    assert.equal(s.phase, 'awaiting-review');
    assert.equal(s.rounds[0].verification.checks[0].confirmation, 'confirmed');
    assert.deepEqual(s.rounds[0].verification.gaps, ['(1 malformed check dropped)', 'external service', '(1 malformed gap dropped)']);
    assert.equal(x.run(['discard', '--session', s.id]).code, 0);
    const y = setup([{ response: JSON.stringify(review({ checks: 'bad', gaps: {} })) }]);
    const reviewed = y.run(start('plan'));
    assert.equal(reviewed.code, 0, reviewed.err);
    assert.deepEqual(y.state().rounds[0].verification.gaps, ['(malformed checks ignored: expected an array)', '(malformed gaps ignored: expected an array)']);
  });

  await test('agy: nested session artifacts are excluded while neighboring subject files stay covered', () => {
    for (const git of [false, true]) {
      const x = setup([{ reply: audit, write: git ? { 'session-data/subject.txt': 'changed' } : {} }]);
      if (!git) fs.rmSync(path.join(x.cwd, '.git'), { recursive: true });
      const nested = path.join(x.cwd, 'session-data', 'sessions');
      fs.mkdirSync(nested, { recursive: true });
      fs.symlinkSync(nested, x.home, 'dir');
      fs.writeFileSync(path.join(x.cwd, 'session-data', 'subject.txt'), 'original');
      if (git) {
        const refused = x.run(start('audit'), 'Inspect');
        assert.equal(refused.code, 2, refused.err);
        assert.ok(refused.err.includes(nested));
        assert.equal(x.modelCalls(), 0);
        assert.deepEqual(fs.readdirSync(nested), []);
        fs.writeFileSync(path.join(x.cwd, '.gitignore'), '/session-data/sessions/\n');
      }
      const r = x.run(start('audit'), 'Inspect');
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(x.state().rounds[0].readOnlyViolations, git ? [{ path: 'session-data/subject.txt', change: 'changed' }] : []);
    }
  });

  await test('agy: running audits refuse report and failed audit metadata names the engine once', () => {
    const x = setup([{ response: 'incomplete' }]);
    assert.equal(x.run(start('audit'), 'Inspect').code, 1);
    const s = x.state();
    const dir = path.join(x.home, s.id);
    for (const phase of ['queued', 'awaiting-codex', 'codex-failed']) {
      fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ ...s, phase }));
      const report = x.run(['report', '--session', s.id]);
      if (phase === 'codex-failed') {
        assert.equal(report.code, 0, report.err);
        assert.equal(report.out.match(/Engine: agy/g)?.length, 1);
      } else {
        assert.equal(report.code, 2, report.out);
        assert.match(report.err, /has no report yet/);
        assert.equal(fs.existsSync(path.join(dir, 'report.md')), false);
      }
    }
  });

  await test('agy auth: credential errors from the catalog stop before a turn and stale log entries are ignored', () => {
    for (const [where, diagnostic] of [['LOG', 'Print mode: auth timed out'], ['STDERR', 'Print mode: auth timed out']]) {
      const x = setup([{ reply: review() }]);
      const r = x.run(start('plan'), '', { FAKE_AGY_MODELS_FAIL: '1', [`FAKE_AGY_MODELS_${where}`]: diagnostic });
      assert.notEqual(r.code, 0);
      assert.match(r.err, /agy.*(?:credential|authentication).*HOME/i);
      assert.doesNotMatch(r.err, /check the network or VPN/);
      assert.equal(fs.existsSync(x.callsFile), false, 'a failed credential probe must not launch the turn');
      assert.equal(x.modelCalls(), 1);
    }
    const x = setup([{ reply: review() }]);
    fs.writeFileSync(path.join(x.agyHome, 'cli.log'), 'Print mode: auth timed out\n');
    const r = x.run(start('plan'), '', { FAKE_AGY_MODELS_FAIL: '1' });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /agy models unavailable/);
    // agy 1.5.10 logs this as a warning wherever it keeps secrets in a file; it is not a failed sign-in.
    const y = setup([{ reply: review() }]);
    const fallback = y.run(start('plan'), '', { FAKE_AGY_MODELS_FAIL: '1', FAKE_AGY_MODELS_LOG: 'OS credential manager unavailable (keyring locked); falling back to file-based secret storage' });
    assert.equal(fallback.code, 0, fallback.err);
    assert.match(fallback.out, /agy models unavailable/);
    assert.doesNotMatch(fallback.out + fallback.err, /authentication failed/);
  });

  await test('agy auth: the file-storage warning never turns a later failure into a sign-in error', () => {
    const warning = 'OS credential manager unavailable (exec: security not found); falling back to file-based secret storage';
    // Before any step: the warning alone does not make an ordinary exit a sign-in failure.
    const early = setup([{ cliLog: warning, exitCode: 1, noResult: true, noInit: true, noUserInput: true }]);
    assert.equal(early.run(start('plan')).code, 1);
    assert.doesNotMatch(early.state().pending.error, /authentication failed/);
    assert.match(early.state().pending.error, /agy exited with code 1/);
    // After work began: a fatal MCP denial is named, even with the warning in the shared log.
    const late = setup([{
      cliLog: warning,
      updates: [
        { step_index: 63, step_type: 'tool', state: 'ACTIVE', tool_name: 'call_mcp_tool', tool_info: { parameters: { ServerName: 'db', ToolName: 'query' } } },
        { step_index: 63, state: 'ERROR' },
      ],
      denied_actions: [{ action: 'mcp', display_name: 'McpTool' }],
      response: '', stderr: 'jetski: no output produced\n', exitCode: 1,
    }]);
    assert.equal(late.run(start('audit'), 'Inspect').code, 1);
    assert.match(late.state().pending.error, /agy denied mcp\(db\/query\)/);
    assert.doesNotMatch(late.state().pending.error, /authentication failed/);
    // A sign-in timeout on stderr still wins once work began.
    const timeout = setup([{ reply: review(), status: 'ERROR', stderr: 'Error: authentication timed out.\n', exitCode: 1 }]);
    assert.equal(timeout.run(start('plan')).code, 1);
    assert.match(timeout.state().pending.error, /agy authentication failed/);
  });

  await test('agy auth: turn errors distinguish credential access from an MCP wait or generic exit', () => {
    // A real sign-in failure stops agy before its first step; only then is the shared cli.log read.
    for (const detail of [{ cliLog: 'Print mode: auth timed out', noInit: true, noUserInput: true }, { stderr: 'Error: authentication timed out.' }]) {
      const x = setup([{ ...detail, exitCode: 1, noResult: true }]);
      const r = x.run(start('plan'));
      assert.equal(r.code, 1, r.err);
      assert.match(x.state().pending.error, /agy.*(?:credential|authentication).*HOME/i);
      assert.doesNotMatch(x.state().pending.error, /MCP servers|VPN/);
      assert.equal(x.calls().length, 1);
    }
  });

  await test('agy auth: a catalog probe or turn needing browser login never reaches the desktop opener', () => {
    for (const probe of [true, false]) {
      const x = setup([{ login: true }]);
      const bin = path.join(x.agyHome, 'bin');
      fs.mkdirSync(bin);
      const marker = path.join(x.agyHome, 'desktop-opener-called');
      fs.writeFileSync(path.join(bin, process.platform === 'darwin' ? 'open' : 'xdg-open'), '#!/bin/sh\n: > "$FAKE_DESKTOP_MARKER"\n', { mode: 0o700 });
      const r = x.run(start('plan'), '', { FAKE_AGY_MODELS_LOGIN: probe ? '1' : '', FAKE_DESKTOP_MARKER: marker, PATH: bin + path.delimiter + x.env.PATH });
      assert.notEqual(r.code, 0);
      assert.equal(fs.existsSync(marker), false);
      assert.match(r.err, /agy authentication failed.*real HOME/i);
      assert.equal(fs.existsSync(x.callsFile), !probe);
    }
  });

  await test('agy settings: a UTF-8 BOM preserves validation and unreadable settings have a distinct note', () => {
    const x = setup([]);
    const settings = path.join(x.agyHome, 'settings.json');
    fs.writeFileSync(settings, '\uFEFF{"model":"gemini-4-carbon-high"}');
    const r = x.run(start('plan', ['--effort', 'low']));
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /gemini-4-carbon.*no "low"/);
    for (const missing of [false, true]) {
      const y = setup([{ reply: review() }]);
      const file = path.join(y.agyHome, 'settings.json');
      if (missing) fs.unlinkSync(file);
      else fs.writeFileSync(file, '{ invalid');
      const bypass = y.run(start('plan', ['--effort', 'low']));
      assert.equal(bypass.code, 0, bypass.err);
      assert.match(y.state().codex.modelCheckNote, missing ? /missing/ : /unreadable|cannot read/);
    }
  });

  await test('DIFFTWICE_MODEL and DIFFTWICE_EFFORT apply to the default engine only', () => {
    const codexModel = { DIFFTWICE_MODEL: 'gpt-6-luna', DIFFTWICE_EFFORT: 'ultra' };
    const x = setup([{ reply: review() }]);
    const r = x.run(start('plan'), '', codexModel);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /DIFFTWICE_MODEL and DIFFTWICE_EFFORT set the default for codex, not for agy/);
    assert.match(r.out, /^Model: gemini-3\.8-flash-high \(config\)/m);
    // The same variables still choose the model once agy is the default engine.
    const y = setup([{ reply: review() }]);
    const chosen = y.run(start('plan'), '', { DIFFTWICE_ENGINE: 'agy', DIFFTWICE_MODEL: 'gemini-4-carbon-high' });
    assert.equal(chosen.code, 0, chosen.err);
    assert.doesNotMatch(chosen.err, /set the default|sets the default/);
    assert.match(chosen.out, /^Model: gemini-4-carbon-high · high/m);
    // And the other way round: an agy model does not stop Codex.
    const z = setup([{ reply: review() }]);
    const codex = z.run(['start', '--engine', 'codex', '--kind', 'plan', '--subject', 'plan.md'], '',
      { DIFFTWICE_ENGINE: 'agy', CODEX_DUET_MODEL: 'gemini-4-carbon-high', DIFFTWICE_MODEL: undefined });
    assert.equal(codex.code, 0, codex.err);
    assert.match(codex.err, /CODEX_DUET_MODEL sets the default for agy, not for codex/);
    assert.ok(!z.calls()[0].args.includes('gemini-4-carbon-high'));
  });

  await test('agy: finish preserves a conventional subject and credits the implementing engine', () => {
    const x = setup([{ reply: build, write: { 'implemented.txt': 'agy wrote this\n' } }]);
    const r = x.run(start('build'), "# feat: implement with agy\n## Owner's request\n> Implement a file.\n");
    assert.equal(r.code, 0, r.err);
    const st = x.state();
    const approval = x.run(['review', '--session', st.id, '--issues', '-'], JSON.stringify({ verdict: 'approve', summary: 'approved', issues: [], request_check: { status: 'matches', notes: 'checked' } }));
    assert.equal(approval.code, 0, approval.err);
    const f = x.run(['finish', '--session', st.id]);
    assert.equal(f.code, 0, f.err);
    assert.equal(x.git('log', '-1', '--format=%s', st.subject.branch).trim(), 'feat: implement with agy');
    assert.match(x.git('log', '-1', '--format=%b', st.subject.branch), /Implemented by agy, reviewed by Claude in 1 round\(s\)/);
  });

  await test('agy models: measured family/level choices resolve to the slug the CLI runs', () => {
    for (const [options, slug, effort] of [
      [['--model', 'gemini-3.8-flash', '--effort', 'high'], 'gemini-3.8-flash-high', 'high'],
      [['--model', 'gemini-4-hydrogen', '--effort', 'xhigh'], 'gemini-4-hydrogen-xhigh', 'xhigh'],
      [['--model', 'gemini-3.8-flash-low', '--effort', 'low'], 'gemini-3.8-flash-low', 'low'],
      [['--effort', 'low'], 'gemini-3.8-flash-low', 'low'],
      [['--model', 'GeMiNi-3.8-FlAsH-LoW'], 'gemini-3.8-flash-low', 'low'],
      [['--model', 'gEmInI 3.8 fLaSh (LoW)'], 'gemini-3.8-flash-low', 'low'],
      [['--model', 'GEMINI-4-CARBON', '--effort', 'high'], 'gemini-4-carbon-high', 'high'],
    ]) {
      const x = setup([{ reply: review(), model: slug }]);
      const r = x.run(start('plan', options));
      assert.equal(r.code, 0, r.err);
      assert.equal(x.state().rounds[0].codexModel.model, slug);
      assert.equal(x.state().rounds[0].codexModel.effort, effort);
      assert.ok(r.out.includes(`Model: ${slug}`), r.out);
      assert.equal(x.modelCalls(), 1);
    }
    for (const options of [
      ['--model', 'gemini-3.8-flash-low', '--effort', 'high'],
      ['--model', 'gemini-3.8-flash-low', '--effort', 'max'],
      ['--model', 'Gemini 3.8 Flash (Low)', '--effort', 'high'],
    ]) {
      const x = setup([]);
      const r = x.run(start('plan', options));
      assert.equal(r.code, 2, r.err);
      assert.match(r.err, /gemini-3\.8-flash-low.*(?:fixes|fixed).*low.*family.*gemini-3\.8-flash/);
      assert.equal(fs.existsSync(x.home), false);
    }
    for (const options of [['--effort', 'max'], ['--model', 'gemini-3.8-flash', '--effort', 'max']]) {
      const x = setup([]);
      const r = x.run(start('plan', options));
      assert.equal(r.code, 2, r.err);
      assert.match(r.err, /gemini-3\.8-flash.*max.*available: low, medium, high/);
      assert.equal(fs.existsSync(x.home), false);
    }
    const unavailable = setup([{ reply: review() }]);
    const conflict = unavailable.run(start('plan', ['--model', 'gemini-3.8-flash-low', '--effort', 'high']), '', { FAKE_AGY_MODELS_FAIL: '1' });
    assert.equal(conflict.code, 2, conflict.err);
    assert.match(conflict.err, /already fixes level.*low.*family/);
    assert.equal(fs.existsSync(unavailable.home), false);
  });

  await test('agy models: config family and explicit level keep separate sources and family-only uses this turn’s transcript', () => {
    for (const configured of ['Gemini 3.8 Flash (High)', 'gemini-3.8-flash-high']) {
      const x = setup([{ reply: review(), model: 'gemini-3.8-flash-low' }]);
      fs.writeFileSync(path.join(x.agyHome, 'settings.json'), JSON.stringify({ model: configured }));
      const r = x.run(start('plan', ['--effort', 'low']));
      assert.equal(r.code, 0, r.err);
      const m = x.state().rounds[0].codexModel;
      assert.equal(m.model, 'gemini-3.8-flash-low');
      assert.equal(m.family, 'gemini-3.8-flash');
      assert.deepEqual(m.fromConfig, ['family']);
      assert.match(r.out, /Model: gemini-3\.8-flash-low · family gemini-3\.8-flash \(config\) · low/);
      assert.equal(x.modelCalls(), 1);
      assert.equal(Object.hasOwn(eventsOf(x, 'agy')[0].init, 'model'), false);
      for (const args of [['status', '--session', x.state().id], ['report', '--session', x.state().id], ['list']]) {
        const displayed = x.run(args);
        assert.equal(displayed.code, 0, displayed.err);
      }
      assert.equal(x.modelCalls(), 1, 'read-only session commands must not fetch the catalog');
    }
    const x = setup([{ reply: review(), model: 'gemini-4-hydrogen-medium' }, { reply: review(), noFullTranscript: true, noTranscript: true }]);
    const r = x.run(start('plan', ['--model', 'gemini-4-hydrogen']));
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Model: gemini-4-hydrogen-medium/);
    assert.equal(x.state().rounds[0].codexModel.model, 'gemini-4-hydrogen-medium');
    assert.equal(x.calls()[0].args.includes('--effort'), false);
    const args = x.calls()[0].args;
    assert.equal(args[args.indexOf('--model') + 1], 'gemini-4-hydrogen');
    assert.equal(eventsOf(x, 'agy')[0].init.model, 'gemini-4-hydrogen');
    const next = x.run(['reply', '--session', x.state().id, '--responses', '-'], feedback);
    assert.equal(next.code, 0, next.err);
    assert.equal(x.state().rounds[1].codexModel.model, 'gemini-4-hydrogen', 'a previous planner response is not an observation of this turn');
  });

  await test('agy models: switching model alone drops the previous effort for slugs and families', () => {
    for (const [model, actual] of [['gemini-3.8-flash-low', 'gemini-3.8-flash-low'], ['gemini-4-hydrogen', 'gemini-4-hydrogen-medium']]) {
      const x = setup([{ reply: review() }, { reply: review(), model: actual }]);
      assert.equal(x.run(start('plan', ['--model', 'gemini-4-carbon', '--effort', 'high'])).code, 0);
      const r = x.run(['reply', '--session', x.state().id, '--responses', '-', '--model', model], feedback);
      assert.equal(r.code, 0, r.err);
      assert.equal(x.calls()[1].args.includes('--effort'), false);
      assert.equal(x.state().codex.effort, null);
      assert.equal(x.state().rounds[1].codexModel.model, actual);
    }
  });

  await test('agy models: plain reply, review and retry reuse the session catalog and resolved choice', () => {
    for (const cmd of ['reply', 'review', 'retry']) {
      const answer = cmd === 'review' ? build : review();
      const x = setup([cmd === 'retry' ? { noResult: true, exitCode: 1 } : { reply: answer }, { reply: answer }]);
      const r = x.run(start(cmd === 'review' ? 'build' : 'plan', ['--model', 'gemini-3.8-flash', '--effort', 'high']), "# Implement\n## Owner's request\n> Keep the input\n");
      assert.equal(r.code, cmd === 'retry' ? 1 : 0, r.err);
      const args = cmd === 'review' ? ['--issues', '-'] : cmd === 'reply' ? ['--responses', '-'] : [];
      const s = x.state();
      const next = x.run([cmd, '--session', s.id, ...args], cmd === 'review' ? JSON.stringify(review()) : feedback, { FAKE_AGY_MODELS_FAIL: '1' });
      assert.equal(next.code, 0, next.err);
      assert.equal(x.modelCalls(), 1);
      assert.equal(x.state().rounds.at(-1).codexModel.model, 'gemini-3.8-flash-high');
      assert.doesNotMatch(next.out, /catalog unavailable|models unavailable/);
      if (cmd === 'review') {
        assert.equal(x.run(['discard', '--session', s.id]).code, 0);
        assert.equal(x.modelCalls(), 1);
      }
    }
  });

  await test('agy models: standalone levels and unresolved defaults are passed through with an honest note', () => {
    for (const model of ['gemini-pro-orchestrator', 'GEMINI-PRO-ORCHESTRATOR-ARGON', 'Gemini Pro Orchestrator Argon']) {
      const slug = model.toLowerCase().includes('argon') ? 'gemini-pro-orchestrator-argon' : 'gemini-pro-orchestrator';
      const x = setup([{ reply: review(), model: slug }]);
      const r = x.run(start('plan', ['--model', model, '--effort', 'max']));
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /standalone.*(?:skipped|not probed)/i);
      assert.equal(x.state().rounds[0].codexModel.model, slug);
      assert.equal(x.state().rounds[0].codexModel.effort, 'max');
    }
    const standalone = setup([{ reply: review(), model: 'gemini-pro-orchestrator' }]);
    assert.equal(standalone.run(start('plan', ['--model', 'gemini-pro-orchestrator'])).code, 0);
    assert.equal(standalone.state().rounds[0].codexModel.effort, null);
    assert.equal(standalone.state().codex.modelCheckNote, null);
    for (const configured of [null, 'not in the catalog']) {
      const x = setup([{ reply: review() }]);
      fs.writeFileSync(path.join(x.agyHome, 'settings.json'), JSON.stringify(configured ? { model: configured } : {}));
      const r = x.run(start('plan', ['--effort', 'max']));
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /model check skipped/i);
      assert.equal(x.state().rounds[0].codexModel.model, configured);
      assert.equal(x.state().rounds[0].codexModel.effort, 'max');
      assert.equal(x.modelCalls(), 1);
    }
    for (const options of [['--effort', 'low'], ['--model', 'gemini-3.8-flash', '--effort', 'low']]) {
      const x = setup([{ reply: review() }]);
      const r = x.run(start('plan', options), '', { FAKE_AGY_MODELS_FAIL: '1' });
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /agy models unavailable.*model check skipped/);
      assert.equal(x.state().rounds[0].codexModel.model, options.includes('--model') ? 'gemini-3.8-flash' : 'Gemini 3.8 Flash (High)');
      assert.equal(x.modelCalls(), 1);
    }
  });

  await test('agy models: reply/review/retry level switches replace a fixed slug level and refuse unsupported ones', () => {
    for (const cmd of ['reply', 'review', 'retry']) {
      const x = setup([cmd === 'retry' ? { noResult: true, exitCode: 1, model: 'gemini-3.8-flash-low' } : { reply: cmd === 'review' ? build : review(), model: 'gemini-3.8-flash-low' }, { reply: cmd === 'review' ? build : review(), model: 'gemini-3.8-flash-high' }]);
      const r = x.run(start(cmd === 'review' ? 'build' : 'plan', ['--model', 'gemini-3.8-flash-low']), "# Implement\n## Owner's request\n> Preserve inputs\n");
      assert.equal(r.code, cmd === 'retry' ? 1 : 0, r.err);
      const s = x.state();
      const file = path.join(x.home, s.id, 'state.json');
      const before = fs.readFileSync(file, 'utf8');
      const args = [cmd, '--session', s.id, ...(cmd === 'reply' ? ['--responses', '-'] : cmd === 'review' ? ['--issues', '-'] : [])];
      const input = JSON.stringify(cmd === 'review' ? review() : { responses: [{ id: 'C1', action: 'fixed', note: 'fixed' }] });
      const rejected = x.run([...args, '--effort', 'max'], input);
      assert.equal(rejected.code, 2, rejected.err);
      assert.match(rejected.err, /available: low, medium, high/);
      assert.equal(fs.readFileSync(file, 'utf8'), before);
      const explicitConflict = x.run([...args, '--model', 'gemini-3.8-flash-low', '--effort', 'high'], input);
      assert.equal(explicitConflict.code, 2, explicitConflict.err);
      assert.equal(fs.readFileSync(file, 'utf8'), before);
      const switched = x.run([...args, '--effort', 'high'], input);
      assert.equal(switched.code, 0, switched.err);
      assert.equal(x.state().codex.model, 'gemini-3.8-flash');
      assert.equal(x.state().codex.effort, 'high');
      assert.equal(x.state().rounds.at(-1).codexModel.model, 'gemini-3.8-flash-high');
      const call = x.calls()[1].args;
      assert.equal(call[call.indexOf('--model') + 1], 'gemini-3.8-flash');
      assert.equal(call[call.indexOf('--effort') + 1], 'high');
      assert.equal(x.modelCalls(), 4, 'one catalog fetch per start/switch invocation');
      if (cmd === 'review') assert.equal(x.run(['discard', '--session', s.id]).code, 0);
    }
    const x = setup([{ reply: review(), model: 'gemini-3.8-flash-low' }, { reply: review() }]);
    assert.equal(x.run(start('plan', ['--model', 'gemini-3.8-flash-low'])).code, 0);
    const r = x.run(['reply', '--session', x.state().id, '--effort', 'high', '--responses', '-'], JSON.stringify({ responses: [{ id: 'C1', action: 'fixed', note: 'fixed' }] }), { FAKE_AGY_MODELS_FAIL: '1' });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /agy models unavailable.*model check skipped/);
    const args = x.calls()[1].args;
    assert.equal(args[args.indexOf('--model') + 1], 'gemini-3.8-flash');
    assert.equal(x.state().rounds.at(-1).codexModel.model, 'gemini-3.8-flash');
    assert.equal(x.modelCalls(), 2);
  });

  await test('agy: all modes share the runner, model display, findings/issues and command receipts', () => {
    for (const kind of ['plan', 'code', 'file', 'build', 'audit']) {
      const reply = kind === 'build' ? build : kind === 'audit' ? audit : review({ checks: build.checks });
      const x = setup([{ reply, commands: [{ command: 'node --test', exit_code: 0 }] }]);
      const r = x.run(start(kind), kind === 'build' ? "# Implement\n## Owner's request\n> Change a file\n" : 'Inspect this directory');
      assert.equal(r.code, 0, r.err);
      const s = x.state();
      assert.equal(s.engine, 'agy');
      const { result } = eventsOf(x, 'agy').find(e => e.event === 'result');
      assert.equal(s.rounds[0].threadId, result.conversation_id);
      assert.deepEqual(s.rounds[0].usage, result.usage);
      assert.ok(result.usage.cache_read_tokens > 0);
      if (kind !== 'build' && kind !== 'audit') assert.deepEqual(s.issues.C1.choices.codex, { round: 1, text: 'Validate the input' });
      assert.match(r.out, /agy/);
      assert.match(r.out, /Model: gemini-3\.8-flash-high \(config\)/);
      assert.match(r.out, kind === 'audit' ? /A1.*Audit finding/ : kind === 'build' ? /agy implemented/ : /C1.*Check input/);
      if (['code', 'build'].includes(kind)) assert.equal(s.rounds[0].verification.label, 'executed');
      const c = x.calls()[0];
      assert.match(c.prompt, /agy 1\.5\.9\+.*keychain.*Google sign-in/is);
      assert.equal(c.home, process.env.HOME);
      assert.equal(c.cwd, kind === 'build' ? s.subject.worktree : x.cwd);
      assert.deepEqual(c.args.slice(0, 6), ['--input-format', 'stream-json', '--output-format', 'stream-json', '--json-schema', path.join(HERE, '..', 'schemas', `${kind === 'build' || kind === 'audit' ? kind : 'review'}.schema.json`)]);
      assert.ok(c.args.includes('--disable-slash-commands'));
      assert.equal(c.args.at(-1), '-p=');
      assert.equal(c.input.trim().split('\n').length, 1);
      assert.deepEqual(JSON.parse(c.input), { event: 'user', message: { role: 'user', content: c.prompt } });
      const events = fs.readFileSync(path.join(x.home, s.id, 'round-1.events.jsonl'), 'utf8');
      assert.match(events, /"type":"item.completed","item":\{"id":"step_2","type":"command_execution"/);
      const command = events.split('\n').filter(Boolean).map(JSON.parse).find((e) => e.type === 'item.completed' && e.item?.type === 'command_execution');
      assert.equal(command.item.exit_code, 0);
      assert.ok(command._at);
      assert.ok(fs.existsSync(path.join(x.home, s.id, 'round-1.agy.jsonl')));
      if (kind === 'build') assert.equal(x.run(['discard', '--session', s.id]).code, 0);
    }
  });

  await test('agy: model/effort validation precedes session creation; unavailable catalog is reported', () => {
    for (const choice of [['--model', 'nope'], ['--effort', 'extreme'], ['--engine', 'nope']]) {
      const x = setup([]);
      const r = x.run(start('plan', choice));
      assert.equal(r.code, 2, r.err);
      assert.equal(fs.existsSync(x.home), false);
      assert.match(r.err, choice[0] === '--model' ? /available:.*gemini-3.8-flash-low.*gemini-4-carbon-high/ : /codex, agy|low, medium, high, xhigh, max/);
    }
    const x = setup([{ reply: review() }]);
    const r = x.run(start('plan', ['--model', 'gemini-3.8-flash', '--effort', 'high']), '', { FAKE_AGY_MODELS_FAIL: '1' });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /agy models.*(?:skipped|unavailable)|(?:skipped|unavailable).*agy models/i);
    const a = x.calls()[0].args;
    assert.equal(a[a.indexOf('--model') + 1], 'gemini-3.8-flash');
    assert.equal(a[a.indexOf('--effort') + 1], 'high');
  });

  await test('agy: sandbox mapping, outside directories and session engine immutability', () => {
    for (const sandbox of ['inherit', 'workspace-write', 'danger-full-access', 'read-only']) {
      const x = setup([{ reply: review() }, { reply: review({ verdict: 'approve', issues: [] }) }]);
      const external = path.join(root, `external-${serial}.md`);
      fs.writeFileSync(external, 'outside document');
      const r = x.run(['start', '--kind', 'file', '--subject', external, '--sandbox', sandbox], '', { DIFFTWICE_ENGINE: 'agy' });
      assert.equal(r.code, 0, r.err);
      const a = x.calls()[0].args;
      assert.equal(a[a.indexOf('--add-dir') + 1], root);
      assert.equal(a.includes('--sandbox'), ['read-only', 'workspace-write'].includes(sandbox));
      assert.equal(a.includes('--dangerously-skip-permissions'), sandbox === 'danger-full-access');
      assert.equal(a.includes('--settings'), ['read-only', 'workspace-write'].includes(sandbox));
      if (a.includes('--settings')) {
        const settings = JSON.parse(a[a.indexOf('--settings') + 1]);
        assert.equal(settings.toolPermission, 'proceed-in-sandbox');
        assert.equal(settings.enableTerminalSandbox, true);
        if (sandbox === 'read-only') assert.deepEqual(settings.permissions, { allow: ['read_file(*)'], deny: ['write_file(*)'] });
      }
      const sid = x.state().id;
      for (const cmd of ['reply', 'retry', 'review']) {
        const rr = x.run([cmd, '--session', sid, '--engine', 'codex', ...(cmd === 'reply' ? ['--responses', '-'] : cmd === 'review' ? ['--issues', '-'] : [])], JSON.stringify(cmd === 'review' ? review() : { responses: [] }));
        assert.equal(rr.code, 2);
        assert.match(rr.err, /engine.*agy|agy.*engine/);
      }
      const rr = x.run(['reply', '--session', sid, '--engine', 'agy', '--responses', '-'], JSON.stringify({ changes: 'fixed', responses: [{ id: 'C1', action: 'fixed', note: 'fixed' }] }));
      assert.equal(rr.code, 0, rr.err);
      assert.equal(x.calls()[1].args[x.calls()[1].args.indexOf('--conversation') + 1], x.state().codex.threadId);
    }
  });

  await test('agy: large document reviews and retries can read the saved round directory', () => {
    const x = setup([{ status: 'ERROR', error: 'API unavailable' }, { reply: review() }]);
    const external = path.join(root, `large-${serial}.md`);
    fs.writeFileSync(external, 'x'.repeat(150_001));
    const r = x.run(['start', '--kind', 'file', '--engine', 'agy', '--sandbox', 'read-only', '--subject', external]);
    assert.equal(r.code, 1, r.err);
    const st = x.state();
    const copy = st.pending.snapshot.docs[0].snap;
    fs.writeFileSync(external, 'new contents');
    const retry = x.run(['retry', '--session', st.id]);
    assert.equal(retry.code, 0, retry.err);
    for (const { prompt, args } of x.calls()) {
      assert.ok(prompt.includes(copy));
      const dirs = args.flatMap((arg, i) => arg === '--add-dir' ? [args[i + 1]] : []);
      assert.deepEqual(dirs, [path.dirname(copy)]);
    }
    assert.equal(fs.readFileSync(copy, 'utf8').length, 150_001);
  });

  await test('agy: audit and read-only review detect writes, removals and additions without undoing them', () => {
    for (const kind of ['audit', 'plan']) {
      const x = setup([{ reply: kind === 'audit' ? audit : review(), write: { 'a.js': 'changed', 'new.txt': 'new' }, remove: ['plan.md'] }]);
      const r = x.run(start(kind, kind === 'plan' ? ['--sandbox', 'read-only'] : []), 'Inspect');
      assert.equal(r.code, 0, r.err);
      const s = x.state();
      assert.deepEqual(s.rounds[0].readOnlyViolations, [{ path: 'a.js', change: 'changed' }, { path: 'new.txt', change: 'added' }, { path: 'plan.md', change: 'removed' }]);
      assert.equal(s.readOnlyViolations.length, 3);
      if (kind === 'plan') {
        assert.deepEqual(s.rounds[0].turnChanges, [{ path: 'plan.md', change: 'removed' }]);
        assert.equal(r.out.match(/plan\.md \(removed\)|removed: "plan\.md"/g).length, 1);
      }
      for (const output of [r.out, x.run(['status', '--session', s.id]).out]) {
        assert.match(output, kind === 'plan' ? /WARNING.*read-only violations: 3.*a\.js.*new\.txt.*report.md/i : /WARNING.*read-only.*a\.js.*new\.txt.*plan\.md/i);
      }
      assert.match(x.run(['report', '--session', s.id]).out, /WARNING.*read-only.*a\.js.*new\.txt.*plan\.md/i);
      assert.equal(fs.readFileSync(path.join(x.cwd, 'new.txt'), 'utf8'), 'new');
      assert.match(x.calls()[0].prompt, /read-only/);
      assert.doesNotMatch(x.calls()[0].prompt, /shell sandbox is read-only/i);
    }
  });

  await test('agy: generated files do not hide edits or duplicate the read-only warning', () => {
    const write = { 'src/pay.js': 'changed' };
    for (let i = 0; i < 13; i++) write['coverage/' + i] = 'report';
    const x = setup([{ reply: review({ verdict: 'approve', issues: [] }), write }]);
    for (const dir of ['src', '.codex']) fs.mkdirSync(path.join(x.cwd, dir));
    fs.writeFileSync(path.join(x.cwd, 'src/pay.js'), 'before');
    fs.writeFileSync(path.join(x.cwd, '.codex/config.toml'), '');
    const r = x.run(start('code', ['--sandbox', 'read-only']), '', { FIXTURE_DECISIONS: '{"1":"done"}' });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /--engine codex --untrusted/);
    for (const out of [r.out, x.run(['status']).out, x.run(['verify']).out]) {
      assert.match(out, /changed: "src\/pay.js"[^]*added: "coverage\/"/);
      assert.doesNotMatch(out, /coverage\/\d+ \(added\)/);
    }
    assert.match(r.out, /read-only violations: 14.*report.md/);
  });

  await test('agy: failures explain errors/denials/missing answers and retry resumes each conversation', () => {
    const failures = [
      [{ exitCode: 1, noResult: true }, /agy exited with code 1/],
      [{ exitCode: 2, noResult: true }, /agy exited with code 2/],
      [{ exitCode: 3, noResult: true, stderr: 'I1114 01:07:22.04 noise\nAGY_ERROR: {"short_error":"deadline hit","retryable":false,"reason":"print_timeout"}\n' }, /deadline hit.*retryable.*false/],
      [{ status: 'ERROR', error: 'API unavailable' }, /API unavailable/],
      [{ response: 'No answer' }, /structured.*(?:answer|output)/],
      [{ response: 'Denied', denied_actions: [{ action: 'command', display_name: 'Bash' }] }, /Bash.*headless.*cannot ask/],
      [{ reply: review(), finished_reason: 'print_timeout' }, /print_timeout/],
    ];
    for (const [failure, message] of failures) {
      const x = setup([failure, { reply: review() }]);
      const r = x.run(start('plan'));
      assert.equal(r.code, 1, r.err);
      const s = x.state();
      assert.equal(s.phase, 'codex-failed');
      assert.match(s.pending.error, message);
      assert.doesNotMatch(r.err, /I1114/);
      const retry = x.run(['retry', '--session', s.id]);
      assert.equal(retry.code, 0, retry.err);
      assert.ok(x.calls()[1].args.includes('--conversation'));
      assert.match(x.calls()[1].prompt, /interrupted_turn/);
    }
  });

  await test('agy: linked and legacy checks share the receipt and a new snapshot copy counts as a rerun', () => {
    const checks = [{ command: 'node repro.mjs', outcome: 'failed', issue: 'C1', note: 'Invalid input passed validation.' },
      { command: 'npm test', outcome: 'failed', note: 'Suite failed.' }];
    const rerun = { command: 'node repro.mjs', outcome: 'passed', issue: 'C1', note: '' };
    const issues = [{ ...review().issues[0], status: 'resolved' }];
    const x = setup([
      { reply: review({ checks }), commands: checks.map(({ command }) => ({ command, exit_code: 1, cwd: '/tmp/difftwice-review.abc12345/tree' })) },
      { reply: review({ verdict: 'approve', issues, checks: [rerun] }),
        commands: [{ command: rerun.command, exit_code: 0, cwd: '/tmp/difftwice-review.def67890/tree' }] },
    ]);
    const result = x.run(start('code'));
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(x.state().rounds[0].verification.checks.map(c => c.issue), ['C1', undefined]);
    const done = x.run(['reply', '--session', x.state().id, '--responses', '-'], feedback);
    assert.equal(done.code, 0, done.err);
    assert.equal(x.state().rounds[1].verification.checks[0].issue, 'C1');
    assert.equal(x.state().issues.C1.recheck.state, 'passed');
    assert.match(done.out, /Failed checks after the fixes: C1 passed/);
  });

  await test('agy: JSON response fallback is schema checked; joined agent deltas and tool events normalize', () => {
    // Conversations started on 0.16.2 can still return the old shape.
    const reply = review({ request_check: { status: 'matches', notes: 'checked' },
      checks: [{ command: 'node --test', outcome: 'failed', note: 'failed' }] });
    delete reply.issues[0].choice;
    const text = 'A streamed message';
    const x = setup([{ response: `Some prose\n${JSON.stringify(reply)}`, commands: [{ command: 'node --test', exit_code: 7 }, { command: 'denied', state: 'ERROR', noOutput: true }], updates: [
      { step_index: 8, step_type: 'agent_response', state: 'ACTIVE', text_delta: 'A streamed ' },
      { step_index: 8, step_type: 'agent_response', state: 'DONE', text_delta: 'message' },
      { step_index: 9, step_type: 'tool', state: 'ACTIVE', tool_name: 'call_mcp_tool', tool_info: { parameters: { ServerName: 'server', ToolName: 'lookup' } } },
      { step_index: 9, step_type: 'tool', state: 'DONE' },
      { step_index: 10, step_type: 'tool', state: 'DONE', tool_name: 'search_web', tool_info: { parameters: { query: 'a query' } } },
    ] }]);
    const r = x.run(start('code'));
    assert.equal(r.code, 0, r.err);
    const s = x.state();
    assert.equal(s.rounds[0].verification.label, 'executed');
    const events = fs.readFileSync(path.join(x.home, s.id, 'round-1.events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(events.some((e) => e.type === 'item.completed' && e.item?.type === 'agent_message' && e.item.text === text));
    assert.ok(events.some((e) => e.type === 'item.completed' && e.item?.type === 'mcp_tool_call' && e.item.server === 'server' && e.item.tool === 'lookup'));
    assert.ok(events.some((e) => e.item?.type === 'web_search' && e.item.query === 'a query'));
    assert.ok(events.some((e) => e.item?.command === 'denied' && e.item.status === 'declined' && e.item.exit_code === null));
    const invalid = setup([{ response: '{"verdict":"approve","issues":[]}' }]);
    assert.equal(invalid.run(start('plan')).code, 1);
    assert.equal(invalid.state().phase, 'codex-failed');
  });

  await test('agy: timeout/cancel before real work adds the MCP/VPN hint; fresh retry resets conversation', async () => {
    for (const cancel of [false, true]) {
      const x = setup([{ hang: true }, { reply: review() }]);
      let r;
      if (!cancel) r = x.run(start('plan'), '', { DIFFTWICE_TIMEOUT_MS: '500' });
      else r = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [TWICE, ...start('plan')], { cwd: x.cwd, env: x.env });
        let out = '', err = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        child.stdin.end();
        const until = Date.now() + 5000;
        const timer = setInterval(() => {
          if (fs.existsSync(x.callsFile)) { clearInterval(timer); child.kill('SIGTERM'); }
          else if (Date.now() > until) { clearInterval(timer); child.kill('SIGTERM'); reject(new Error('fake did not start')); }
        }, 25);
        child.on('close', (code) => { clearInterval(timer); resolve({ code, out, err }); });
      });
      assert.equal(r.code, 1, r.err);
      assert.match(x.state().pending.error, /agy mcp list.*network.*VPN/);
      const rr = x.run(['retry', '--session', x.state().id, '--fresh']);
      assert.equal(rr.code, 0, rr.err);
      assert.equal(x.calls()[1].args.includes('--conversation'), false);
    }
  });

  await test('agy: build review, approval, verify and finish share the existing workflow', () => {
    const x = setup([
      { reply: build, write: { 'a.js': 'export const a = 4;\n' }, commands: [{ command: 'node --test' }] },
      { reply: { ...build, responses: [{ id: 'C1', action: 'fixed', note: 'fixed a.js', choice: '' }] }, write: { 'a.js': 'export const a = 5;\n' }, commands: [{ command: 'node --test' }] },
    ]);
    const r = x.run(start('build'), "# Implement input\n## Owner's request\n> Change a\n");
    assert.equal(r.code, 0, r.err);
    const sid = x.state().id;
    const revise = x.run(['review', '--engine', 'agy', '--session', sid, '--issues', '-'], JSON.stringify(review()));
    assert.equal(revise.code, 0, revise.err);
    assert.equal(x.calls()[1].args[x.calls()[1].args.indexOf('--conversation') + 1], x.state().codex.threadId);
    assert.match(revise.out, /agy on your issues/);
    const [first, second] = x.state().rounds;
    assert.equal(second.threadId, first.threadId);
    assert.deepEqual(second.usage, eventsOf(x, 'agy', 2).find(e => e.event === 'result').result.usage);
    assert.ok(second.usage.cache_read_tokens > first.usage.cache_read_tokens);
    assert.equal(x.run(['verify', '--session', sid]).code, 1);
    const approve = x.run(['review', '--session', sid, '--issues', '-'], JSON.stringify(review({ verdict: 'approve', issues: [{ ...review().issues[0], status: 'resolved' }] })));
    assert.equal(approve.code, 0, approve.err);
    assert.equal(x.state().phase, 'done');
    assert.equal(x.run(['verify', '--session', sid]).code, 0);
    assert.match(x.run(['list', '--all']).out, /agy/);
    const report = x.run(['report', '--session', sid]);
    assert.match(report.out, /agy conversation/);
    assert.doesNotMatch(report.out, /Codex/);
    const finish = x.run(['finish', '--session', sid]);
    assert.equal(finish.code, 0, finish.err);
    assert.equal(x.state().phase, 'finished');
    assert.match(x.git('show', '-s', '--format=%B', x.state().subject.branch), /Implemented by agy/);
    assert.equal(x.modelCalls(), 1, 'review, verify, list, report and finish reuse saved model information');
    assert.equal(x.calls().length, 2, 'an approving review needs no agy process');
  });

  await test('agy: a build timeout and retry warn about another process in the worktree', async () => {
    const x = setup([{ reply: build }, { hang: true }, { reply: build }]);
    const first = x.run(start('build'), "# Build\n## Owner's request\n> Change a\n");
    assert.equal(first.code, 0, first.err);
    const { id, cwd } = x.state();
    const writer = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', '--', 'private-arg'], { cwd, stdio: 'ignore' });
    const exited = new Promise(resolve => writer.once('exit', resolve));
    try {
      const line = new RegExp(`^  ${writer.pid} node(?:js)?$`, 'm');
      const failed = x.run(['review', '--session', id, '--issues', '-'], JSON.stringify(review()), { DIFFTWICE_TIMEOUT_MS: '500' });
      assert.equal(failed.code, 1, failed.err);
      assert.match(failed.err, line);
      assert.match(x.state().pending.error, /500 ms/);
      const retried = x.run(['retry', '--session', id]);
      assert.equal(retried.code, 0, retried.err);
      assert.match(retried.out, line);
      assert.doesNotMatch(failed.err + retried.out, /private-arg/);
      process.kill(writer.pid, 0);
    } finally {
      writer.kill();
      await exited;
    }
  });

  await test('agy: later-round fresh retry creates and keeps a new conversation', () => {
    const x = setup([{ reply: review() }, { hang: true }, { reply: review() }, { reply: review({ verdict: 'approve', issues: [] }) }]);
    assert.equal(x.run(start('plan', ['--brief', '-']), "## Owner's request\n> Keep every input\n").code, 0);
    const original = x.state().codex.threadId;
    const sid = x.state().id;
    const input = JSON.stringify({ changes: 'fixed', responses: [{ id: 'C1', action: 'fixed', note: 'fixed' }] });
    const interrupted = x.run(['reply', '--session', sid, '--responses', '-'], input, { DIFFTWICE_TIMEOUT_MS: '500' });
    assert.equal(interrupted.code, 1);
    const retry = x.run(['retry', '--session', sid, '--fresh']);
    assert.equal(retry.code, 0, retry.err);
    assert.equal(x.calls()[2].args.includes('--conversation'), false);
    assert.match(x.calls()[2].prompt, /Keep every input/);
    assert.match(x.calls()[2].prompt, /Evidence/);
    const fresh = x.state().codex.threadId;
    assert.notEqual(fresh, original);
    const saved = x.run(['reply', '--session', sid, '--responses', '-'], input);
    assert.equal(saved.code, 0, saved.err);
    assert.match(saved.out, /Continue the review or end here/);
    assert.equal(x.calls().length, 3);
    const continued = x.run(['reply', '--session', sid, '--max-rounds', '10']);
    assert.equal(continued.code, 0, continued.err);
    assert.equal(x.calls()[3].args[x.calls()[3].args.indexOf('--conversation') + 1], fresh);
  });

  await test('agy: retry --fresh sends each current file once in round 2', () => {
    const x = setup([{ reply: review() }, { noResult: true, exitCode: 1 }, { reply: review({ verdict: 'approve', issues: [] }) }]);
    const first = x.run(start('file', ['--subject', 'a.js']));
    assert.equal(first.code, 0, first.err);
    const sid = x.state().id;
    fs.writeFileSync(path.join(x.cwd, 'a.js'), 'export const a = 3;\n');
    assert.equal(x.run(['reply', '--session', sid, '--responses', '-'], feedback).code, 1);
    const retry = x.run(['retry', '--session', sid, '--fresh']);
    assert.equal(retry.code, 0, retry.err);
    const { args, prompt } = x.calls()[2];
    assert.equal(args.includes('--conversation'), false);
    assert.deepEqual(prompt.match(/<subject_file [^>]+>[\s\S]*?<\/subject_file>/g), [
      '<subject_file path="plan.md">\n# Plan\nRead the inputs.\n</subject_file>',
      '<subject_file path="a.js">\nexport const a = 3;\n</subject_file>',
    ]);
  });

  await test('agy: fresh or deleted-DB build recovery restores the spec and the current review', () => {
    for (const fresh of [true, false]) {
      const x = setup([{ reply: build }, { hang: true }, { reply: build }]);
      assert.equal(x.run(start('build'), "# Implement\n## Owner's request\n> Preserve all rows\n").code, 0);
      const sid = x.state().id;
      assert.equal(x.run(['review', '--session', sid, '--issues', '-'], JSON.stringify(review()), { DIFFTWICE_TIMEOUT_MS: '500' }).code, 1);
      if (!fresh) fs.rmSync(path.join(x.agyHome, 'conversations', `${x.state().pending.threadId}.db`));
      const r = x.run(['retry', '--session', sid, ...(fresh ? ['--fresh'] : [])]);
      assert.equal(r.code, 0, r.err);
      const call = x.calls()[2];
      assert.equal(call.args.includes('--conversation'), false);
      assert.match(call.prompt, /Preserve all rows/);
      assert.match(call.prompt, /<review_issues>\n- C1/);
      assert.ok(call.prompt.includes(x.state().subject.worktree));
      assert.equal(x.run(['discard', '--session', sid]).code, 0);
    }
  });

  await test('agy: read-only detection also covers failed attempts and non-git directories', () => {
    const x = setup([{ response: 'missing JSON', write: { 'new.txt': 'kept' } }, { reply: audit }]);
    fs.rmSync(path.join(x.cwd, '.git'), { recursive: true });
    const r = x.run(start('audit'), 'Inspect');
    assert.equal(r.code, 1);
    const s = x.state();
    assert.deepEqual(s.pending.readOnlyViolations, [{ path: 'new.txt', change: 'added' }]);
    for (const output of [r.err, x.run(['status', '--session', s.id]).out, x.run(['report', '--session', s.id]).out]) assert.match(output, /WARNING.*read-only.*new\.txt/i);
    assert.equal(x.run(['retry', '--session', s.id]).code, 0);
    assert.equal(x.state().readOnlyViolations[0].path, 'new.txt');
  });

  await test('agy: fresh review recovery still checks responses after the entire diff was reverted', () => {
    const x = setup([{ reply: review() }, { hang: true }, { reply: review({ verdict: 'approve', issues: [] }) }]);
    assert.equal(x.run(start('code')).code, 0);
    fs.writeFileSync(path.join(x.cwd, 'a.js'), 'export const a = 1;\n');
    fs.rmSync(path.join(x.cwd, 'plan.md'));
    const sid = x.state().id;
    const r = x.run(['reply', '--session', sid, '--responses', '-'], JSON.stringify({ responses: [{ id: 'C1', action: 'fixed', note: 'reverted everything' }] }), { DIFFTWICE_TIMEOUT_MS: '500' });
    assert.equal(r.code, 1);
    const retry = x.run(['retry', '--session', sid, '--fresh']);
    assert.equal(retry.code, 0, retry.err);
    assert.match(x.calls()[2].prompt, /reverted everything/);
    assert.equal(x.state().phase, 'done');
  });

  await test('agy: no-op read-only turns ignore Git-ignored and non-git node_modules files', () => {
    for (const inGit of [false, true]) {
      const x = setup([{ reply: audit, write: { 'node_modules/a.txt': 'ignored', 'ignored.txt': 'ignored' } }]);
      if (inGit) fs.writeFileSync(path.join(x.cwd, '.gitignore'), 'node_modules/\nignored.txt\n');
      else fs.rmSync(path.join(x.cwd, '.git'), { recursive: true });
      const r = x.run(start('audit'), 'Inspect');
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(x.state().rounds[0].readOnlyViolations, inGit ? [] : [{ path: 'ignored.txt', change: 'added' }]);
    }
  });

  await test('agy: spawn failure is retryable and process cleanup also reaps descendants', () => {
    const x = setup([{ reply: review() }]);
    const bin = path.join(x.cwd, 'no-agy');
    const missing = x.run(start('plan'), '', { DIFFTWICE_AGY_BIN: bin });
    assert.equal(missing.code, 2);
    assert.match(missing.err, /no-agy.*--engine codex.*doctor/);
    assert.ok(missing.err.includes(`Run "${TWICE}" doctor.`));
    assert.deepEqual(x.ids(), []);
    // An executable with a missing interpreter passes preflight but fails at spawn.
    fs.writeFileSync(bin, '#!/no-such-agy-interpreter\n', { mode: 0o755 });
    const failed = x.run(start('plan'), '', { DIFFTWICE_AGY_BIN: bin });
    assert.equal(failed.code, 1);
    assert.match(x.state().pending.error, /cannot run.*no-agy.*ENOENT.*doctor/);
    assert.ok(failed.err.includes(`Run "${TWICE}" doctor.`), failed.err);
    assert.equal(x.run(['retry', '--session', x.state().id]).code, 0);
    for (const [hang, descendant] of [[true, 'stdout'], [true, 'quiet'], [false, 'stdout'], [false, 'quiet']]) {
      const y = setup([{ reply: review(), hang, descendant, ignoreTerm: true, commands: [{ command: 'node --test', completed: false }] }]);
      const r = y.run(start('plan'), '', { DIFFTWICE_TIMEOUT_MS: '500' });
      assert.equal(r.code, hang ? 1 : 0, r.err);
      if (hang) assert.doesNotMatch(y.state().pending.error, /MCP servers/);
      const pids = fs.readFileSync(`${y.callsFile}.pids`, 'utf8').trim().split('\n').map(Number);
      for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    }
  });

  await test('compatibility: an old state without engine remains Codex even with agy as the default', () => {
    const x = setup([{ reply: review() }, { reply: review({ verdict: 'approve', issues: [] }) }]);
    const r = x.run(['start', '--kind', 'plan', '--subject', 'plan.md']);
    assert.equal(r.code, 0, r.err);
    const s = x.state();
    delete s.engine;
    fs.writeFileSync(path.join(x.home, s.id, 'state.json'), JSON.stringify(s));
    const refused = x.run(['retry', '--session', s.id, '--engine', 'agy']);
    assert.equal(refused.code, 2);
    assert.match(refused.err, /engine codex/);
    const rr = x.run(['reply', '--session', s.id, '--responses', '-'], JSON.stringify({ responses: [{ id: 'C1', action: 'fixed', note: 'fixed' }] }), { DIFFTWICE_ENGINE: 'agy' });
    assert.equal(rr.code, 0, rr.err);
    assert.match(rr.out, /Codex verdict/);
    assert.deepEqual(x.calls()[1].args.slice(0, 3), ['exec', 'resume', s.codex.threadId]);
  });

  await test('agy: Codex and agy turns use the same queue slots', async () => {
    const x = setup([{ hang: true }]);
    const y = setup([{ reply: review() }]);
    const shared = { DIFFTWICE_HOME: x.home, DIFFTWICE_MAX_PARALLEL: '1', DIFFTWICE_QUEUE_POLL_MS: '25' };
    const launch = (fixture, args, extra) => {
      const child = spawn(process.execPath, [TWICE, ...args], { cwd: fixture.cwd, env: { ...fixture.env, ...shared, ...extra } });
      let err = '';
      child.stderr.on('data', (data) => { err += data; });
      child.stdout.resume();
      child.stdin.end();
      const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, err })));
      return { child, done };
    };
    const wait = async (condition) => {
      const until = Date.now() + 5000;
      while (!condition()) {
        assert.ok(Date.now() < until, 'queue condition timed out');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const a = launch(x, start('plan'), {});
    let b;
    try {
      await wait(() => fs.existsSync(x.callsFile));
      b = launch(y, ['start', '--engine', 'codex', '--kind', 'plan', '--subject', 'plan.md'], {});
      await wait(() => x.ids().some((id) => JSON.parse(fs.readFileSync(path.join(x.home, id, 'state.json'), 'utf8')).phase === 'queued'));
      assert.equal(fs.existsSync(y.callsFile), false);
      a.child.kill('SIGTERM');
      assert.equal((await a.done).code, 1);
      const result = await b.done;
      assert.equal(result.code, 0, result.err);
      assert.equal(y.calls().length, 1);
    } finally {
      a.child.kill('SIGTERM');
      b?.child.kill('SIGTERM');
      await a.done;
      if (b) await b.done;
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'difftwice-agy-'));
  try {
    await agyTests(async (name, fn) => { await fn(); console.log(`ok - ${name}`); }, tmp);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
