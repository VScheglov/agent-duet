import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { codexSetup, stderrCause } from '../scripts/codex.mjs';
import { inspectFiles, looksSecret } from '../scripts/secrets.mjs';
import { assertRunnerCommands } from './answers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const runner = path.resolve(here, '../scripts/difftwice.mjs');
const bin = path.join(here, 'fake-codex.mjs');
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
// Only the header and first encoded line of disposable gpg and openssl exports.
const firstLine = 'lQOYBGssMksBCADXr4O63V0s2AqSypAyLLgRyjAOKiXcCykcFp7lsJfs8zoUYxiK';
const encryptedLine = '9tlMMQSxqrezEP0AT3AMtg0sCI4klzj85uNsY1Uu7KUSfe8j+Z5wqHs2MQteNjF3';
const gpgPrefix = '-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n' + firstLine;
const pemPrefix = '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n'
  + 'DEK-Info: AES-256-CBC,6C49F1B37EB654C67126B181992FDBD2\n\n' + encryptedLine;
const testKey = '-----BEGIN PRIVATE KEY-----\n' + firstLine + '\n-----END PRIVATE KEY-----';
const code = ['start', '--kind', 'code'];
const build = ['start', '--kind', 'build', '--subject', '-'];
const spec = "# Fixture\n\n## Owner's request\n> Add a file.";
const issue = { id: 'C1', status: 'open', severity: 'high', title: 'Fix', path: 'a', line: 1, quote: 'submitted' };
const request_check = { status: 'matches', notes: 'Checked' };
const revise = { verdict: 'revise', issues: [issue], request_check };
const approve = { verdict: 'approve', issues: [], request_check };
const fixed = { responses: [{ id: 'C1', action: 'fixed', note: 'fixed' }] };
const closed = { ...approve, issues: [{ ...issue, status: 'resolved' }] };
const answer = ['reply', '--responses', '-'];
const review = ['review', '--issues', '-'];
const instructions = output => output.replace(/^BEGIN DATA (\S+)\n[^]*?^END DATA \1$/gm, '');

export function fixture() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'duet-safety-')));
  const repo = path.join(dir, 'repo');
  const home = path.join(dir, 'home');
  const script = path.join(dir, 'script');
  const log = path.join(dir, 'log');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:DIFFTWICE_|AGENT_DUET_|CODEX_DUET_|FAKE_|CODEX_API_KEY|OPENAI_BASE_URL)/.test(k))),
    DIFFTWICE_HOME: home, CODEX_HOME: dir, DIFFTWICE_CODEX_BIN: bin, DIFFTWICE_AGY_BIN: path.join(here, 'fake-agy.mjs'),
    DIFFTWICE_AGY_HOME: path.join(dir, 'agy'), FAKE_CODEX_STATE: log, FAKE_CODEX_SCRIPT: script, FAKE_CODEX_SETUP: '{}',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  };
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim();
  const file = name => path.join(repo, name);
  write(file('a'), 'original\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'base');
  write(file('a'), 'submitted\n');
  fs.mkdirSync(home);
  const states = () => fs.readdirSync(home).filter(name => /^\d/.test(name)).map(name => path.join(home, name, 'state.json'));
  const state = () => json(states()[0]);
  const run = (args, input = '', status = 0, cwd = repo) => {
    const result = spawnSync(process.execPath, [runner, ...args], { cwd, env, encoding: 'utf8',
      input: typeof input === 'string' ? input : JSON.stringify(input) });
    assert.equal(result.status, status, result.stderr + result.stdout);
    assertRunnerCommands(result.stdout);
    return result.stdout + result.stderr;
  };
  const calls = () => fs.existsSync(log) ? json(log).calls : [];
  return { dir, repo, file, git, script, home, env, calls, state, states, run };
}

const sub = 'modules/lib';
function addSubmodule({ dir, git }, nested = false) {
  const source = path.join(dir, 'source');
  git('init', '-q', '-b', 'main', source);
  write(path.join(source, 'lib.js'), 'original');
  write(path.join(source, '.gitignore'), '*.log\n');
  git('-C', source, 'add', '.');
  git('-C', source, 'commit', '-qm', 'library');
  if (nested) {
    const child = path.join(dir, 'child');
    git('clone', '-q', source, child);
    git('-C', source, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', child, 'nested');
    git('-C', source, 'commit', '-qm', 'nested submodule');
  }
  git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source, sub);
  git('commit', '-qm', 'add submodule');
  return source;
}

function merge(out) {
  execFileSync('sh', ['-c', out.match(/^Merge: (git .*)$/m)[1]]);
}

export async function safeguardTests(test) {
  const scenario = (name, fn) => test(name, async () => {
    const x = fixture();
    try { await fn(x); } finally { fs.rmSync(x.dir, { recursive: true, force: true }); }
  });

  await scenario('the executable runner keeps its quoted path, including through a symlink', ({ dir, repo, env, script }) => {
    const alias = path.join(dir, 'linked skill');
    fs.symlinkSync(path.dirname(here), alias, 'dir');
    const cli = path.join(alias, 'scripts', 'difftwice.mjs');
    fs.accessSync(runner, fs.constants.X_OK);
    assert.ok(read(runner).startsWith('#!/usr/bin/env node\n'));
    write(script, [{ reply: revise }, { reply: revise }]);
    for (const file of [runner, cli]) {
      const output = execFileSync(file, code, { cwd: repo, env, encoding: 'utf8' });
      assertRunnerCommands(output);
      assert.ok(output.includes(`\n"${file}" reply --session `), output);
    }
  });

  await scenario('Codex setup: literal trust, profiles, overrides and malformed answers', async ({ dir, repo, git, file }) => {
    const before = { ...process.env };
    const link = path.join(dir, 'tree');
    git('worktree', 'add', '-q', '--detach', link);
    fs.mkdirSync(path.join(link, 'sub'));
    const setup = async (config, extra = {}) => {
      process.env.FAKE_CODEX_SETUP = JSON.stringify({ config, account: null, ...extra });
      return codexSetup(bin, path.join(link, 'sub'));
    };
    try {
      delete process.env.CODEX_API_KEY;
      delete process.env.OPENAI_BASE_URL;
      assert.deepEqual(await setup({ projects: { [repo]: { trust_level: 'untrusted' } }, secret: 'private' }),
        { version: '0.179.0', signIn: 'missing', mode: 'workspace-write', source: 'untrusted' });
      assert.equal((await setup({ projects: { [file('a')]: {}, [repo + '/']: { trust_level: 'trusted' } } })).source, 'none');
      assert.equal((await setup({ default_permissions: ':workspace' })).mode, 'workspace-write');
      assert.equal((await setup({ default_permissions: ':workspace', sandbox_mode: 'read-only' })).mode, null);
      assert.equal((await setup({ default_permissions: 'local' })).mode, null);
      assert.equal((await setup({ model_provider: 'local' }, { requiresOpenaiAuth: false })).signIn, 'other');
      assert.equal((await setup({ model_providers: { openai: { base_url: 'local' } } })).signIn, 'other');
      assert.equal((await setup({}, { requiresOpenaiAuth: false })).signIn, 'other');
      const from = (type, more) => ({ name: { type, dotCodexFolder: 'private', ...more } });
      const chosen = { model: 'a', model_reasoning_effort: 'high' };
      const defaults = async (model, effort) => (await setup(chosen, { origins: { model, model_reasoning_effort: effort } })).defaults;
      assert.equal(await defaults(from('user'), from('user', { profile: null })), undefined);
      assert.deepEqual(await defaults(from('project'), from('user', { profile: 'work' })),
        { model: { value: 'a', source: '.codex/config.toml' }, effort: { value: 'high', source: 'config.toml' } });
      assert.deepEqual(await defaults(from('system'), null), { model: { value: 'a', source: 'Codex' } });
      process.env.CODEX_API_KEY = 'test';
      assert.equal((await setup({})).signIn, 'other');
      assert.equal(await setup({}, { error: 'private' }), null);
      assert.equal(await setup({}, { exit: true }), null);
      assert.equal(await setup({}, { version: 'bad' }), null);
      assert.equal(stderrCause('Error: first\nError: last\nwarn: later'), 'last');
      assert.equal(stderrCause('second\nwarning: third\n2026-01-01T12:00Z text'), 'second');
      assert.equal(stderrCause('x'.repeat(500)).length, 300);
    } finally {
      for (const k of ['CODEX_API_KEY', 'FAKE_CODEX_SETUP', 'OPENAI_BASE_URL']) {
        if (k in before) process.env[k] = before[k]; else delete process.env[k];
      }
    }
  });

  await scenario('doctor checks sign-in before the cache and does not expose config', ({ env, run, calls }) => {
    env.FAKE_CODEX_SETUP = JSON.stringify({ account: null, config: { mcp_servers: { private: 'do-not-print' } } });
    for (const engine of ['codex', 'agy']) {
      env.DIFFTWICE_ENGINE = engine;
      const result = run(['doctor', '--json'], '', engine === 'agy' ? 0 : 1);
      assert.doesNotMatch(result, /do-not-print/);
      const checks = Object.fromEntries(JSON.parse(result).checks.map(c => [c.id, c]));
      assert.equal(checks.codex.values.signedIn, false);
      assert.equal(checks.codex.status, engine === 'codex' ? 'fail' : 'warn');
      assert.equal(checks.codex.next.key, 'login');
      if (engine === 'codex') {
        assert.equal(checks.engine.values.modeSource, 'none');
        assert.equal(checks.engine.next.key, 'readOnly');
        assert.match(run(['doctor'], '', 1), /codex login[^]*sandbox inherit \(default\) → read-only.*--sandbox workspace-write/);
      }
    }
    assert.equal(calls().length, 0);
  });

  await scenario('Node 20 rejects only turn commands before any engine call', ({ env, dir, run, calls }) => {
    write(path.join(dir, 'old.cjs'), "Object.defineProperty(process.versions, 'node', { value: '20.1.0' });");
    env.NODE_OPTIONS = '--require=' + JSON.stringify(path.join(dir, 'old.cjs'));
    for (const command of ['start', 'reply', 'review', 'retry']) assert.match(run([command], '', 2), /20.1.0.*22.*No model/);
    assert.equal(calls().length, 0);
    assert.match(run(['doctor'], '', 1), /fail Node 20/);
    assert.match(run(['list']), /no sessions/);
  });

  await scenario('build refuses read-only, old unknown trust and signed-out starts without leaving work', ({ env, git, states, run, script }) => {
    const refs = git('show-ref');
    const trees = git('worktree', 'list');
    for (const config of [{ sandbox_mode: 'read-only' }, { default_permissions: ':read-only' }]) {
      env.FAKE_CODEX_SETUP = JSON.stringify({ config });
      assert.match(run(build, spec, 2), /config.toml.*owner's choice/);
    }
    env.FAKE_CODEX_SETUP = '{"version":"0.168.0"}';
    assert.match(run(build, spec, 2), /Update Codex/);
    env.DIFFTWICE_SANDBOX = 'read-only';
    assert.match(run(build, spec, 2), /DIFFTWICE_SANDBOX/);
    delete env.DIFFTWICE_SANDBOX;
    assert.match(run([...build, '--engine', 'agy', '--sandbox', 'read-only'], spec, 2), /owner's choice/);
    env.FAKE_CODEX_SETUP = '{}';
    const fail = 'Error: Not logged in. Run `codex login` or set CODEX_API_KEY.\nWarning: codex exec --trust';
    write(script, [{ fail }, { fail }]);
    for (const args of [code, build]) {
      assert.match(run(args, spec, 1), /codex login.*same command/);
      assert.deepEqual(states(), []);
      assert.equal(git('show-ref'), refs);
      assert.equal(git('worktree', 'list'), trees);
    }
  });

  for (const trust of ['none', 'trusted', 'untrusted', 'config']) {
    await scenario(`build access on start, retry and resume: ${trust}`, ({ repo, env, run, script, state, calls }) => {
      const config = trust === 'config' ? { sandbox_mode: 'danger-full-access' } : { projects: { [repo]: { trust_level: trust } } };
      env.FAKE_CODEX_SETUP = JSON.stringify({ config });
      write(script, [
        { write: { result: 'paid' }, turnFailed: 'unexpected status 401 Unauthorized: expired' },
        { reply: { request_check } }, { reply: { ...fixed, request_check } },
      ]);
      assert.match(run(build, spec, 1), /codex login.*retry/);
      assert.equal(state().pending.errorKind, 'signed-out');
      assert.equal(read(path.join(state().cwd, 'result')), 'paid');
      const retry = run(['retry']);
      assert.equal(retry.includes('This build got write access'), trust === 'none');
      run(review, revise);
      for (const [i, call] of calls().entries()) {
        assert.equal(call.args.includes('sandbox_mode="workspace-write"'), trust !== 'config');
        assert.equal(call.args.includes('-s'), i === 0 && trust !== 'config');
        assert.equal(call.threadId, calls()[0].threadId);
      }
    });
  }

  await scenario('a missing setup answer is retried and applied read-only wins on every build turn', ({ env, script, run, calls, state }) => {
    env.FAKE_CODEX_SETUP = '{"exit":true}';
    write(script, [{ sandbox: 'read-only', reply: { request_check } }, { sandbox: 'read-only', reply: fixed }]);
    assert.match(run(build, spec), /Another turn will not help.*--sandbox workspace-write/);
    assert.ok(!calls()[0].args.includes('-s'));
    env.FAKE_CODEX_SETUP = '{}';
    assert.match(run(review, revise), /ran read-only and could not write.*next review or retry asks/);
    assert.ok(calls()[1].args.includes('sandbox_mode="workspace-write"'));
    assert.equal(state().rounds[1].mode, 'read-only');
  });

  await scenario('older inherit builds are repaired on review and retry, refusal preserves state', ({ env, run, script, state, states, calls }) => {
    write(script, [{ reply: { request_check } }, { turnFailed: 'Quota exceeded' }, { reply: fixed }]);
    run(build, spec);
    const legacy = () => {
      const st = state();
      delete st.codex.requestWrite;
      delete st.codex.setup;
      write(states()[0], st);
      return st;
    };
    for (const [args, input] of [[review, revise], [['retry'], '']]) {
      const before = legacy();
      env.FAKE_CODEX_SETUP = '{"config":{"sandbox_mode":"read-only"}}';
      const refusal = run(args, input, 2);
      assert.match(refusal, /owner's choice.*change sandbox_mode in config.toml/);
      assert.doesNotMatch(refusal, /--sandbox/);
      assert.deepEqual(state(), before);
      env.FAKE_CODEX_SETUP = '{}';
      if (args === review) {
        assert.match(run(args, input, 1), /raise the cap.*retry/);
        assert.equal(state().pending.errorKind, 'usage-limit');
        assert.equal(state().pending.review.issues[0].id, 'C1');
      } else run(args);
      assert.ok(calls().at(-1).args.includes('sandbox_mode="workspace-write"'));
    }
  });

  await scenario('live status, review summary and report use the applied mode', async ({ run, repo, env, calls, states, script }) => {
    write(script, [{ sandbox: 'workspace-write', delayMs: 1200, reply: approve }]);
    const child = spawn(process.execPath, [runner, ...code], { cwd: repo, env });
    const done = once(child, 'close');
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    for (let i = 0; i < 200 && !calls().length; i++) await sleep(20);
    const status = run(['status']);
    assert.equal((await done)[0], 0);
    for (const text of [status, output, run(['report'])]) assert.match(text, /sandbox: inherit → workspace-write/);
    assert.equal(json(states()[0]).rounds[0].mode, 'workspace-write');
    assert.match(calls()[0].prompt, /cannot write files.*node --test/);
    assert.doesNotMatch(calls()[0].prompt, /snapshot-copy/);
    assert.doesNotMatch(output, /could only read/);
  });

  await scenario('untrusted code uses a clean directory even on resume from a linked checkout', ({ env, script, git, repo, dir, run, calls, state }) => {
    env.DIFFTWICE_SANDBOX = 'danger-full-access';
    const tree = path.join(dir, 'linked tree');
    git('worktree', 'add', '-q', '--detach', tree);
    write(path.join(tree, 'a'), 'submitted\n');
    const sub = path.join(tree, 'sub');
    fs.mkdirSync(sub);
    write(script, [{ reply: revise }, { reply: closed }]);
    assert.match(run([...code, '--untrusted', '--sandbox', 'inherit'], '', 2), /requires read-only/);
    assert.match(run([...code, '--untrusted', '--engine', 'agy'], '', 2), /agy cannot be kept/);
    assert.match(run([...build, '--untrusted'], spec, 2), /for reviews/);
    write(path.join(dir, 'config.toml'), 'default_permissions = "local"');
    const refusal = run([...code, '--untrusted'], '', 2);
    assert.match(refusal, /Remove default_permissions/);
    assert.doesNotMatch(refusal, /--sandbox inherit/);
    fs.unlinkSync(path.join(dir, 'config.toml'));
    const output = run([...code, '--untrusted'], '', 0, sub);
    assert.match(output, /sandbox: read-only, untrusted code/);
    assert.equal(state().issues.C1.quoteCheck.mark, 'ok');
    run(answer, fixed, 0, sub);
    run(['verify'], '', 0, sub);
    for (const call of calls()) {
      assert.notEqual(call.cwd, tree);
      assert.notEqual(call.cwd, repo);
      assert.deepEqual(fs.readdirSync(call.cwd), []);
      assert.ok(call.prompt.includes("git -C '" + tree + "'"));
      assert.ok(call.prompt.includes("cd '" + tree + "' &&"));
      assert.match(call.prompt, /empty folder.*AGENTS.md.*part of the subject/);
      assert.ok(call.args.includes('sandbox_mode="read-only"'));
    }
    assert.equal(calls()[0].args[2], calls()[0].cwd);
    assert.deepEqual(calls()[1].args.slice(0, 5), ['exec', '-C', calls()[1].cwd, 'resume', calls()[0].threadId]);
    assert.notEqual(calls()[1].cwd, calls()[0].cwd);
  });

  await scenario('untrusted documents and audits probe and run outside the project', ({ env, repo, dir, script, run, calls }) => {
    const probe = path.join(dir, 'probes');
    env.FAKE_CODEX_SETUP = JSON.stringify({ probe });
    write(script, [{ reply: approve }, { reply: approve }, { reply: { summary: 'OK', findings: [] } }]);
    for (const kind of ['file', 'plan', 'audit']) {
      const result = run(['start', '--kind', kind, '--subject', 'a', '--untrusted']);
      assert.match(result, /sandbox: read-only, untrusted code/);
      const call = calls().at(-1);
      assert.notEqual(call.cwd, repo);
      assert.equal(JSON.parse(read(probe).trim().split('\n').at(-1)).cwd, call.cwd);
      assert.ok(call.prompt.includes("cd '" + repo + "' &&"));
      assert.deepEqual(fs.readdirSync(call.cwd), []);
    }
  });

  await scenario('read-only alone warns about branch settings and inherited read-only gives advice once', ({ file, run, script }) => {
    write(file('.codex/config.toml'), '# local');
    write(script, [{ reply: revise }, { reply: closed }, { reply: approve }]);
    assert.match(run(code), /could only read.*--sandbox workspace-write/);
    assert.doesNotMatch(run(answer, fixed), /could only read/);
    assert.match(run([...code, '--sandbox', 'read-only']), /\.codex\/config.toml.*--untrusted/);
  });

  for (const undo of [false, true]) {
    await scenario(`review edits are named and checked on reply (undo=${undo})`, ({ file, script, run, state, calls }) => {
      write(file('app/[id].js'), 'before\n');
      write(file('app/i.js'), 'untouched\n');
      write(script, [{ write: { 'app/[id].js': 'after\n', a: 'submitted\n' }, reply: revise }, { reply: closed }]);
      const summary = run(code);
      assert.deepEqual(state().rounds[0].turnChanges, [{ path: 'app/[id].js', change: 'changed' }]);
      for (const output of [summary, run(['status']), run(['report'])]) assert.ok(output.includes('app/[id].js'));
      if (undo) execFileSync('sh', ['-c', summary.match(/^git -C .* apply --whitespace=nowarn -R .*$/m)[0]]);
      assert.equal(read(file('app/i.js')), 'untouched\n');
      run(answer, fixed);
      assert.equal(calls()[1].prompt.includes('<changes_during_review>'), !undo);
      if (!undo) assert.match(calls()[1].prompt, /<changes_during_review>[^]*app\/\[id\].js/);
    });
  }

  for (const kind of ['file', 'code']) {
    await scenario(`${kind} retry --fresh keeps edits from a failed first attempt separate from owner edits`, ({ run, file, script, state, calls }) => {
      write(file('other'), 'before');
      write(script, [{ write: { a: 'after\n' }, turnFailed: 'You’ve hit your usage limit' }, { reply: approve }]);
      const failure = run(kind === 'code' ? code : ['start', '--kind', 'file', '--subject', 'a'], '', 1);
      assert.match(failure, /changed: "a"[^]*limit resets/);
      assert.equal(state().pending.turnChanges[0].path, 'a');
      write(file('other'), 'owner');
      const output = run(['retry', '--fresh']);
      assert.match(calls()[1].prompt, /<changes_during_review>[^]*"a"/);
      assert.equal(state().rounds[0].turnChanges.length, 1);
      assert.match(output, /The verdict covers these files:[^]*changed: "a"/);
      assert.doesNotMatch(output, /Approval does not cover| apply |Restore: cp/);
      if (kind === 'code') run(['verify']);
      assert.equal(read(file('other')), 'owner');
    });
  }

  await scenario('coverage added in an approving round needs cleanup and verify, no new turn', ({ run, file, script, state, calls }) => {
    write(script, [{ write: { 'coverage/results': 'generated', a: 'edit\n' }, reply: approve }]);
    const output = run(code);
    assert.equal(state().rounds[0].turnChanges[1].path, 'coverage/');
    assert.match(run(['verify'], '', 1), /No new round.*reply only/);
    execFileSync('sh', ['-c', output.match(/^git -C .* apply --whitespace=nowarn -R .*$/m)[0]]);
    fs.rmSync(file('coverage'), { recursive: true });
    assert.match(run(['verify']), /matches the approved tree/);
    assert.equal(calls().length, 1);
  });

  for (const unreviewed of [false, true]) {
    await scenario('finish keeps ignored work outside the branch, unreviewed=' + unreviewed, ({ run, state, script, git, file, states }) => {
      write(file('web/lib/stats.js'), 'old');
      write(file('.gitignore'), 'lib/\n*.log\n.env\ndist/\n');
      git('add', '.gitignore');
      git('commit', '-qm', 'ignore rules');
      write(script, [{ write: { b: 'work', 'web/lib/stats.js': 'median()', '.env': 'token',
        'package.json': '{}', 'dist/index': 'small', 'src/test/resources/access.log': 'source',
        'reports/.gitignore': '*\n!.gitignore\n', 'reports/answer': 'requested' }, reply: { request_check } }]);
      const summary = run(build, spec);
      assert.match(summary, /finish will keep them in the session folder/);
      assert.match(summary, /".env" \(possible secret\)/);
      for (const out of [summary, run(['status'])]) {
        assert.match(instructions(out), /If the work needs one of the files Git ignores, have the delegate move it or change \.gitignore/);
        assert.match(instructions(out), /Never do that for a possible secret/);
        assert.doesNotMatch(instructions(out), /web\/lib|\.env/);
      }
      assert.match(summary, /web\/lib\/.*\(1 file\)[^]*dist\//);
      assert.match(summary, /src\/test\/resources\/access.log/);
      assert.doesNotMatch(summary, /add -f|can be rebuilt/);
      const dir = path.dirname(states()[0]);
      write(path.join(dir, 'ignored', 'older'), 'prior');
      if (!unreviewed) run(review, approve);
      const finish = run(unreviewed ? ['finish', '--unreviewed'] : ['finish']);
      for (const out of [finish, run(['report']), run(['status', '--session', state().id])]) {
        assert.ok(out.includes('Previously kept in ' + path.join(dir, 'ignored')));
        assert.match(out, /Git ignores these files.*Kept in .*ignored-2:/);
        assert.match(out, /web\/lib\//);
      }
      assert.match(finish, /merge --no-overwrite-ignore /);
      assert.equal(read(path.join(dir, 'ignored/older')), 'prior');
      for (const [name, text] of [['web/lib/stats.js', 'median()'], ['.env', 'token'], ['dist/index', 'small'],
        ['src/test/resources/access.log', 'source'], ['reports/answer', 'requested']]) {
        assert.equal(read(path.join(dir, 'ignored-2', name)), text);
      }
      assert.equal(read(file('web/lib/stats.js')), 'old');
      assert.doesNotMatch(git('ls-tree', '-r', '--name-only', state().subject.branch), /stats.js|\.env|access.log|dist\/index/);
      assert.ok(!fs.existsSync(state().cwd));
    });
  }

  await scenario('secret names and contents stop before Git can write a blob', ({ file, script, git, run, states, calls, repo }) => {
    write(script, [{ reply: approve }]);
    for (const [name, content] of [['.env.local', 'SECRET=private'], ['a.key', testKey]]) {
      write(file(name), content);
      for (const intent of [false, true]) {
        if (intent) git('add', '-N', name);
        const oid = git('hash-object', name);
        assert.match(run(code, '', 2), /Possible secrets[^]*--allow-secrets/);
        assert.notEqual(spawnSync('git', ['cat-file', '-e', oid], { cwd: repo }).status, 0);
        assert.deepEqual(states(), []);
        assert.equal(calls().length, 0);
      }
      git('reset', '-q', '--', name);
      fs.rmSync(file(name));
    }
    write(file('.env'), 'token');
    git('add', '.env');
    assert.match(run(code, '', 2), /Staged.*git -C .* rm --cached -f -- '.env'/);
    git('rm', '--cached', '--', '.env');
    write(file('.gitignore'), '.env\n');
    run(code);
  });

  await scenario('armored and passphrase-protected keys stop before submission', ({ file, run, calls, states }) => {
    write(file('export.asc'), gpgPrefix);
    write(file('server.pem'), pemPrefix);
    write(file('private.key'), gpgPrefix.replace('\n\n', '\nVersion: GnuPG\n\n'));
    const out = run(code, '', 2);
    for (const name of ['export.asc', 'server.pem', 'private.key']) assert.ok(out.includes(name));
    assert.deepEqual(states(), []);
    assert.deepEqual(calls(), []);
    assert.equal(looksSecret('example.md', '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n' + 'x'.repeat(60)), null);
    assert.equal(looksSecret('secrets.yaml', 'kind: Secret\ndata: {{ .Values.key }}'), null);
    assert.equal(looksSecret('secret.yml', 'kind: Secret\ndata: ENC[AES256_GCM,data:...]'), null);
    assert.equal(looksSecret('secrets.yml', '$ANSIBLE_VAULT;1.1;AES256\n1234'), null);
    assert.equal(looksSecret('secrets.yml', 'token: plaintext\nprotected: |\n  $ANSIBLE_VAULT;1.1;AES256'), 'name');
  });

  const vault = 'api_key: !vault |\n  $ANSIBLE_VAULT;1.1;AES256\n  1234\n';
  await scenario('key headers near long imports and template-only secrets are safe', () => {
    const example = "const header = '-----BEGIN PRIVATE KEY-----';\n"
      + "import verify from 'project/components/authentication/credentials/verify';";
    assert.equal(looksSecret('client.js', example), null);
    for (const value of ['{{ .Values.token }}', 'ENC[AES256_GCM,data:...]']) {
      const manifest = 'kind: Secret\nstringData:\n  token: ' + value + '\n';
      assert.equal(looksSecret('secret.yaml', manifest), null);
      assert.equal(looksSecret('secret.yaml', manifest + '  password: visible\n'), 'name');
    }
    assert.equal(looksSecret('secrets.yml', vault), 'name');
  });

  await test('inline vault text never excuses a readable neighbour', () => {
    for (const other of ['password: !unsafe visible', 'pass: $6$salt$hash', 'tokens:\n  - visible',
      'access: {key: visible}', 'url: redis://user:pass@host', 'psk: visible']) {
      assert.equal(looksSecret('secrets.yml', vault + other), 'name', other);
      assert.equal(looksSecret('secrets.yml', other + '\n' + vault), 'name', other);
    }
  });

  await test('a mixed Secret cannot hide plain values behind a template or SOPS marker', () => {
    const enc = 'ENC[AES256_GCM,data:...]';
    const template = '"{{ .Values.key }}"';
    assert.equal(looksSecret('secrets.yml', 'psk: visible\nadmin: ' + enc), 'name');
    assert.equal(looksSecret('secrets.yml', 'admin: visible\n# {{ note }}'), 'name');
    assert.equal(looksSecret('secrets.yml', 'admin: ' + enc + '\nsops:\n  key_name: account'), null);
    assert.equal(looksSecret('secrets.yml', 'admin: ' + template + '\npsk: ' + template), null);
    const inline = 'kind: Secret\nstringData: {api_key: ' + template + ', psk: ';
    assert.equal(looksSecret('secrets.yml', inline + 'visible}'), 'name');
    assert.equal(looksSecret('secrets.yml', inline + enc + '}'), null);
    assert.equal(looksSecret('secrets.yml', 'kind: Secret\ndata:\n{{- if .Values.admin }}\n  admin: visible\n{{- end }}'), 'name');
  });

  await test('Secret data is checked apart from SOPS metadata, comments and other documents', () => {
    const neighbours = '---\nkind: ExternalSecret\nspec:\n  remoteRef:\n    key: db\n'
      + '---\nkind: ServiceAccount\nsecrets:\n  - secretName: app\n';
    for (const field of ['data', 'stringData']) {
      for (const value of ['{{ .Values.token }}', 'ENC[AES256_GCM,data:...]']) {
        const manifest = 'kind: Secret\n' + field + ':\n  # password: example\n  token: ' + value + '\n';
        const meta = 'sops:\n  azure_kv:\n    - key_name: account\n';
        assert.equal(looksSecret('secrets.yaml', manifest + meta + neighbours), null);
        assert.equal(looksSecret('secrets.yaml', neighbours + '---\n' + manifest), null);
        const config = 'kind: ConfigMap\ndata:\n  key: config\n---\n';
        assert.equal(looksSecret('secrets.yaml', config + manifest), null);
        for (const clear of ['password: visible', 'psk: visible', 'url: redis://user:pass@host', 'key: visible # {{ template }}',
          'private: |\n    visible', 'password: $6$salt$hash']) {
          assert.equal(looksSecret('secrets.yaml', config + manifest + '  ' + clear), 'name', clear);
        }
      }
    }
  });

  await test('a 100 KB Secret key with a long run of dashes is quick to check', () => {
    const text = 'kind: Secret\ndata:\n  key: ENC[...]\n  ' + '-'.repeat(100 * 1024 - 64) + 'keykeykey';
    const start = performance.now();
    looksSecret('secrets.yml', text);
    assert.ok(performance.now() - start < 500);
  });

  await test('passwords in neighbouring manifests, annotations and templated Secret keys are checked', () => {
    const secret = 'kind: Secret\nstringData:\n  key: {{ .Values.key }}\n';
    const check = doc => looksSecret('templates/secrets.yaml', secret + '---\n' + doc);
    for (const doc of ['kind: ConfigMap\ndata:\n  DB_PASSWORD: hunter2', 'kind: HelmRelease\nspec:\n  token: visible',
      'kind: Secret\nmetadata:\n  annotations:\n    example.org/token: visible', 'kind: Secret\ndata:\n  {{ $key }}: hunter2',
      'kind: Secret\nmetadata: {annotations: {token: visible}}', 'kind: ConfigMap\ndata: {key: config, профиль_token: visible}',
      'kind: ConfigMap\ndata:\n  "db.passwd": visible', 'kind: HelmRelease\nspec:\n  passphrase: visible',
      'kind: ConfigMap\ndata:\n  DB_PASSWORD: |-\n    visible', 'kind: Secret\rdata:\r  id: visible',
      'kind: ConfigMap\ndata:\n  admin-pass: visible']) assert.equal(check(doc), 'name', doc);
    for (const doc of ['kind: ExternalSecret\nspec:\n  remoteRef:\n    key: db', 'kind: ServiceAccount\nsecrets:\n  - name: token',
      'kind: SecretStore\nspec:\n  key: config', 'kind: ConfigMap\ndata:\n  key: config',
      'kind: ConfigMap\ndata: {password: "{{ .Values.password }}", token: ENC[AES256_GCM,data:...]}',
      'kind: SealedSecret\nspec:\n  encryptedData:\n    password: ciphertext', 'kind: ConfigMap\ndata:\n  password: ENC[...]',
      'kind: ConfigMap\ndata:\n  DB_PASSWORD: |-\n    {{ .Values.password }}\n  key: config',
      'kind: HelmRelease\nspec:\n  token: {{ .Values.token }}']) assert.equal(check(doc), null, doc);
  });

  await test('template lines never switch off the check of a Secret, and keys beside it count', () => {
    const secret = 'kind: Secret\nstringData:\n  a: "{{ .a }}"\n';
    const stops = ['{% if prod %}\n  stripe-secret: visible\n{% endif %}\n', '{{- /*\nNote: rotate this\n*/ -}}\n  stripe-secret: visible\n',
      '{{- /*\nNote: {{ .Values.apiKey }}\n*/ -}}\n  stripe-secret: visible\n',
      '{{- /*\n#### 90 days */}}\n  stripe-secret: visible\n{{- /* end */}}\n',
      '  # Start with {{\n  stripe-secret: visible\n  # End with }}\n',
      '  password: {% raw %}visible{% endraw %}\n', '---\nkind: ConfigMap\ndata:\n  AWS_SECRET_ACCESS_KEY: visible\n',
      '---\nkind: HelmRelease\nspec:\n  client_secret: visible\n'];
    const passes = ['{% for k in keys %}\n  {{ k }}: "{{ v }}"\n{% endfor %}\n', '  {{- /*\nNote: rotate this\n*/ -}}\n  b: {{ .b }}\n',
      '---\nkind: ConfigMap\ndata:\n  clientSecret: "$oidc.okta.clientSecret"\n',
      '  b: {{ include "x" (dict\n    "a" .b\n  ) }}\n', '---\nkind: ConfigMap\ndata:\n  clientSecret: $oidc.okta.clientSecret\n'];
    for (const text of stops) assert.equal(looksSecret('secrets.yaml', secret + text), 'name', text);
    for (const text of passes) assert.equal(looksSecret('secrets.yaml', secret + text), null, text);
    assert.equal(looksSecret('secrets.yaml', 'open: "{{"\npassword: visible\nclose: "}}"\n'), 'name');
    assert.equal(looksSecret('secrets.yml', '\uFEFF$ANSIBLE_VAULT;1.1;AES256\n6162\n'), null);
  });

  await test('neither a template in a comment nor an ExternalSecret excuses a neighbouring password', () => {
    const config = 'kind: ConfigMap\ndata:\n  DB_PASSWORD: hunter2';
    assert.equal(looksSecret('secrets.yaml', config + ' # {{ example }}\n'), 'name');
    assert.equal(looksSecret('secrets.yaml', 'kind: ExternalSecret\n---\n' + config), 'name');
  });

  await test('Secret block indicators, JSON punctuation and SOPS field names are not clear values', () => {
    for (const text of ['kind: Secret\nstringData:\n  config: |\n    {\n      "token": "{{ .Values.token }}"\n    }',
      'kind: Secret\nstringData:\n  config: |2-\n    {{ .Values.config }}',
      'alice@example.com: ENC[...]', 'пользователь: ENC[...]', '"user name": ENC[...]']) {
      assert.equal(looksSecret('secrets.yml', text), null, text);
      assert.equal(looksSecret('secrets.yml', text.replace(/\{\{.*\}\}|ENC\[.*\]/, 'visible') + '\n# ENC[...]'), 'name', text);
    }
  });

  await test('long Secret comments with a carriage return and padded passwords are quick to check', () => {
    for (const text of ['kind: Secret\ndata:\n  key: ENC[...]' + ' #'.repeat(51000) + '\rend',
      'kind: ConfigMap\ndata:\n  password:' + ' '.repeat(102000) + '{{ .Values.password }}']) {
      const start = performance.now();
      looksSecret('secrets.yaml', text);
      assert.ok(performance.now() - start < 500);
    }
  });

  await scenario('secret samples, the read cap and the file cap', ({ file, repo }) => {
    for (const [name, text] of [['.env.local.example', 'abc'], ['debug.keystore', ''], ['.npmrc', '//:_authToken=${NPM_TOKEN}'],
      ['file.pem', '-----BEGIN CERTIFICATE-----'], ['presentation.key', 'keynote'], ['secrets.yml', 'ENC[...]']]) {
      assert.equal(looksSecret(name, text), null);
    }
    const names = Array.from({ length: 2000 }, (_, i) => String(i));
    for (const name of names) write(file(name), '');
    write(file('0'), ' '.repeat(102400) + '\n-----BEGIN PRIVATE KEY-----');
    write(file('.env'), 'test');
    assert.deepEqual(inspectFiles(repo, [...names, '.env']), { hits: [{ file: '.env', reason: 'name' }], skipped: 1 });
  });

  await scenario('reply checks only new files and leaves state untouched on refusal', ({ run, state, script, file }) => {
    write(script, [{ reply: revise }, { reply: closed }]);
    write(file('.env'), 'test');
    assert.match(run([...code, '--allow-secrets']), /Sent with --allow-secrets: ".env"/);
    const before = state();
    write(file('id_rsa'), 'private');
    const refused = run(answer, fixed, 2);
    assert.match(refused, /id_rsa/);
    assert.doesNotMatch(refused, /"\.env"/);
    assert.deepEqual(state(), before);
    run([...answer, '--allow-secrets'], fixed);
    const report = run(['report']);
    assert.match(report, /Round 1\. Sent with --allow-secrets: "\.env"/);
    assert.match(report, /Round 2\. Sent with --allow-secrets: "id_rsa"/);
  });

  await scenario('a secret arriving in the queue leaves no new session, state or snapshot ref', async x => {
    const { env, git, repo, home, file, script, states, state, run, calls } = x;
    env.DIFFTWICE_QUEUE_POLL_MS = '30';
    const barrier = path.join(home, '.queue', '000-barrier');
    write(script, [{ reply: revise }]);
    for (const args of [code, answer]) {
      const before = states().length ? state() : null;
      const refs = git('show-ref');
      write(barrier, String(process.pid));
      const child = spawn(process.execPath, [runner, ...args], { cwd: repo, env });
      const done = once(child, 'close');
      child.stdin.end(JSON.stringify(fixed));
      let error = '';
      child.stderr.on('data', chunk => { error += chunk; });
      try {
        for (let i = 0; i < 250 && !states().some(f => fs.existsSync(f) && json(f).phase === 'queued'); i++) await sleep(20);
        assert.equal(state().phase, 'queued');
        write(file('.env'), 'private');
      } finally {
        fs.unlinkSync(barrier);
        await done;
      }
      assert.equal(child.exitCode, 2, error);
      assert.match(error, /Possible secrets.*[^]*\.env/);
      assert.equal(git('show-ref'), refs);
      assert.deepEqual(states().map(json), before ? [before] : []);
      fs.unlinkSync(file('.env'));
      if (!before) run(code);
    }
    assert.equal(calls().length, 1);
  });

  await scenario('a sign-in failure on a later round preserves answers and the useful stderr line', ({ script, run, state, calls }) => {
    const fail = 'Error: Not logged in. Run `codex login` or set CODEX_API_KEY.\nWarning: codex exec --trust';
    write(script, [{ reply: revise }, { fail }, { reply: closed }]);
    run(code);
    assert.match(run(answer, fixed, 1), /codex login.*retry/);
    const { pending } = state();
    assert.equal(pending.errorKind, 'signed-out');
    assert.equal(pending.error, 'codex exited with code 1: Not logged in. Run codex login or set CODEX_API_KEY.');
    assert.equal(pending.payload.responses[0].note, 'fixed');
    assert.ok(run(['status']).includes(pending.error));
    run(['retry']);
    assert.match(calls()[2].prompt, /note: fixed/);
  });

  await scenario('provider authentication failures do not suggest codex login', ({ run, state, script, env }) => {
    env.FAKE_CODEX_SETUP = '{"config":{"model_provider":"local"},"requiresOpenaiAuth":false,"account":null}';
    write(script, [{ fail: 'Error: 401 Unauthorized' }]);
    const output = run(code, '', 1);
    assert.match(output, /API key.*retry/);
    assert.doesNotMatch(output, /codex login/);
    assert.equal(state().pending.errorKind, undefined);
  });

  await scenario('a linked checkout changing HEAD and a same-content rewrite leave no changes', ({ git, run, file, script, state }) => {
    git('worktree', 'add', '--detach', '-q', file('other'));
    write(script, [{ commitIn: 'other', write: { a: 'submitted\n' }, reply: approve }]);
    run(code);
    assert.equal(state().rounds[0].turnChanges, undefined);
    assert.equal(state().rounds[0].changeWarning, undefined);
  });

  await scenario('undo restores deleted binary files, respects later edits and can be reversed', ({ file, run, script }) => {
    const bytes = Buffer.from([0, 255, 128, 5]);
    fs.writeFileSync(file('binary'), bytes);
    write(script, [{ write: { binary: null, a: 'result\n' }, reply: approve }]);
    const output = run(code);
    const undo = output.match(/^git -C .* apply --whitespace=nowarn -R .*$/m)[0];
    const redo = output.match(/^git -C .* apply --whitespace=nowarn '.*$/m)[0];
    write(file('a'), 'later\n');
    assert.notEqual(spawnSync('sh', ['-c', undo]).status, 0);
    assert.equal(read(file('a')), 'later\n');
    write(file('a'), 'result\n');
    execFileSync('sh', ['-c', undo]);
    assert.deepEqual(fs.readFileSync(file('binary')), bytes);
    execFileSync('sh', ['-c', redo]);
    assert.equal(fs.existsSync(file('binary')), false);
  });

  await scenario('a retry keeps earlier patches and never undoes edits between attempts', ({ file, script, run, state }) => {
    write(file('other'), 'before\n');
    write(script, [{ write: { a: 'failed\n' }, turnFailed: 'out of credits' },
      { write: { other: 'second attempt\n' }, turnFailed: 'spend cap' }, { reply: approve }]);
    run(code, '', 1);
    write(file('other'), 'owner\n');
    run(['retry'], '', 1);
    assert.equal(state().pending.turnChanges.length, 2);
    const out = run(['retry']);
    const commands = out.match(/^git -C .* apply --whitespace=nowarn -R .*$/gm);
    assert.equal(commands?.length, 2, out);
    for (const command of commands) execFileSync('sh', ['-c', command]);
    assert.equal(read(file('a')), 'submitted\n');
    assert.equal(read(file('other')), 'owner\n');
  });

  await scenario('failed attempts retain bounded file lists and survive a refused retry', ({ file, run, script, state, calls }) => {
    const files = Object.fromEntries(Array.from({ length: 104 }, (_, i) => ['new-' + i, 'content']));
    write(script, [{ write: files, turnFailed: 'out of credits' }, { reply: approve }]);
    assert.match(run(code, '', 1), /and 94 more/);
    const before = state();
    assert.equal(before.pending.turnChanges.length, 100);
    assert.equal(before.pending.turnChangesTotal, 104);
    write(file('.env.test'), 'test');
    assert.match(run(['retry', '--fresh'], '', 2), /\.env.test/);
    assert.deepEqual(state(), before);
    run(['retry', '--fresh', '--allow-secrets']);
    assert.equal(state().rounds[0].turnChangesTotal, 104);
    assert.match(calls()[1].prompt, /changes_during_review/);
  });

  await scenario('finish keeps ignored files left by a commit hook', ({ run, file, states, script }) => {
    write(script, [{ write: { '.gitignore': '*.local\n', b: 'work' }, reply: { request_check } }]);
    run(build, spec);
    run(review, approve);
    const hook = file('.git/hooks/post-commit');
    write(hook, '#!/bin/sh\necho generated > important.local\n');
    fs.chmodSync(hook, 0o755);
    assert.match(run(['finish']), /Kept in [^]*important.local/);
    assert.equal(read(path.join(path.dirname(states()[0]), 'ignored/important.local')), 'generated\n');
  });

  await scenario('committed secrets require rotation and can be excluded from a branch review', ({ file, script, git, run }) => {
    write(file('secret.tfvars'), 'secret');
    git('add', 'secret.tfvars');
    git('commit', '-qm', 'change');
    const args = [...code, '--base', 'HEAD~'];
    assert.match(run(args, '', 2), /Committed.*history.*Replace.*git -C .* rm --cached -f/);
    git('rm', '--cached', '--', 'secret.tfvars');
    write(file('.gitignore'), 'secret.tfvars\n');
    write(script, [{ reply: approve }]);
    run(args);
  });

  await scenario('a missing setup reply times out, reaps the process group and still allows review', ({ run, env, dir, script }) => {
    const probe = path.join(dir, 'probe');
    env.FAKE_CODEX_SETUP = JSON.stringify({ probe, hang: true });
    write(script, [{ reply: approve }]);
    run(code);
    assert.throws(() => process.kill(-json(probe).pid, 0), { code: 'ESRCH' });
  });

  await scenario('runner diffs never use a textconv driver', ({ file, script, git, run, calls }) => {
    write(file('.gitattributes'), 'a diff=decrypt\n');
    git('config', 'diff.decrypt.textconv', 'echo decrypted');
    write(script, [{ reply: approve }]);
    run(code);
    assert.match(calls()[0].prompt, /--no-textconv[^]*\+submitted/);
    assert.doesNotMatch(calls()[0].prompt, /decrypted/);
  });

  await scenario('Plus and Pro usage messages with a credits link still advise waiting', ({ run, script, state }) => {
    const link = 'visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 8:35 PM.';
    write(script, [
      { turnFailed: 'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), ' + link },
      { turnFailed: 'You’ve hit your usage limit. ' + link[0].toUpperCase() + link.slice(1) },
      { turnFailed: 'Out of credits.' },
    ]);
    for (const args of [code, ['retry']]) {
      assert.match(run(args, '', 1), /After the limit resets/);
      assert.equal(state().pending.errorKind, 'usage-limit');
      assert.match(run(answer, fixed, 2), /After the limit resets/);
    }
    run(['retry'], '', 1);
    assert.match(run(['status']), /Out of credits\. The round is saved\. Add credits/);
  });

  await scenario('stderr includes Codex diagnostics without trust warnings', ({ run, script }) => {
    const messages = [
      ['Error: loading config.toml:\nconfig.toml:2:16: extra =, expected nothing', /loading config.toml: config.toml:2:16: extra =/],
      ['Error: loading rules:\nmy.rules: line 5: syntax error', /loading rules: my.rules: line 5: syntax error/],
      ['error: unexpected argument --new\nFor more information, try --help', /code 1: unexpected argument --new/],
      ['2026-12-23T12:05:01.100Z  WARN codex_core::mcp_connection_manager: authentication required; sign in to the MCP server\nError: failed to initialize required MCP server', /authentication required; sign in to the MCP server/],
      ['Error: loading config.toml:\nconfig.toml:14:4: invalid string\n 14 | GITHUB_TOKEN = "private-example\n    |     ^^^', /config.toml:14:4: invalid string/],
    ];
    write(script, messages.map(([fail]) => ({ fail: fail + '\nWarning: project not trusted\nRun codex exec --trust' })));
    for (const [i, [, expected]] of messages.entries()) {
      const out = run(i ? ['retry'] : code, '', 1);
      assert.match(out, expected);
      assert.match(out, /codex stderr \(tail\)/);
      assert.doesNotMatch(out, /Warning: project|--trust|GITHUB_TOKEN|private-example|\^\^\^/);
    }
  });

  await scenario('type errors never repeat config credentials in stderr or the saved cause', ({ run, script, states }) => {
    const failures = ['invalid type: string "GITHUB_TOKEN=ghp_fixture", expected a map',
      'invalid value: string "Authorization: Bearer private-example", expected a map'];
    write(script, failures.map(message => ({ fail: 'Error: config.toml:2: ' + message })));
    for (const [i, args] of [code, ['retry']].entries()) {
      const out = run(args, '', 1);
      assert.match(out, /config.toml:2: invalid (type|value): \(hidden\), expected a map/);
      const state = states()[0];
      for (const text of [out, read(state), read(path.join(path.dirname(state), 'round-1.stderr.txt')),
        run(['status']), run(answer, fixed, 2)]) {
        assert.doesNotMatch(text, /GITHUB_TOKEN|ghp_fixture|Authorization|private-example/);
        assert.ok(text.includes(failures[i].split(':')[0] + ': (hidden)'));
      }
    }
  });

  await scenario('provider value errors keep the parameter and supported values in status', ({ run, script, state }) => {
    const message = "Invalid value: 'ultra'. Supported values are: 'none', 'minimal', 'high'. Parameter: reasoning.effort";
    write(script, [{ turnFailed: message }, { fail: 'Error: ' + message }]);
    for (const args of [code, ['retry']]) {
      assert.ok(run(args, '', 1).includes(message));
      assert.ok(state().pending.error.includes(message));
      assert.ok(run(['status']).includes(message));
    }
  });

  await scenario('account forecasts are advisory, provider authentication decides the 401 hint', ({ run, env, script, state }) => {
    env.FAKE_CODEX_SETUP = JSON.stringify({ account: null });
    write(script, [{ reply: revise }, { turnFailed: '401 Unauthorized' }, { reply: { request_check } }]);
    run(code);
    env.FAKE_CODEX_SETUP = JSON.stringify({ config: { model_provider: 'company' }, requiresOpenaiAuth: true, account: null });
    fs.rmSync(path.join(env.CODEX_HOME, 'sessions'), { recursive: true });
    assert.match(run(answer, fixed, 1), /codex login/);
    assert.equal(state().pending.errorKind, 'signed-out');
    run(build, spec);
  });

  await scenario('profiles and older Codex versions give usable read-only advice', ({ run, env, script }) => {
    write(script, [{ reply: approve }, { reply: approve }]);
    for (const [setup, expected] of [[{ config: { default_permissions: ':read-only' } }, /":workspace"/],
      [{ version: '0.168.0' }, /0\.169\.0/]]) {
      env.FAKE_CODEX_SETUP = JSON.stringify(setup);
      for (const output of [run(['doctor']), run(build, spec, 2), run(code)]) {
        assert.match(output, expected);
        assert.doesNotMatch(output, /--sandbox workspace-write/);
      }
    }
    env.FAKE_CODEX_SETUP = '{"config":{"sandbox_mode":"read-only"}}';
    assert.match(run(['doctor']), /A build needs that flag too, because sandbox_mode in config.toml is read-only/);
    const explicit = run([...build, '--sandbox', 'read-only'], spec, 2);
    assert.match(explicit, /read-only was passed.*leave out --sandbox/);
  });

  await scenario('completed setup answers survive noise, exit 1 or a lingering server', ({ env, run, script, dir }) => {
    const probe = path.join(dir, 'setup');
    write(script, [{ reply: approve }, { reply: approve }]);
    for (const extra of [{ noise: true, exitAfter: 1 }, { linger: true }]) {
      env.FAKE_CODEX_SETUP = JSON.stringify({ ...extra, probe });
      assert.match(run(code), /inherit → read-only/);
      const pid = JSON.parse(read(probe).trim().split('\n').at(-1)).pid;
      assert.throws(() => process.kill(-pid, 0), { code: 'ESRCH' });
    }
  });

  await scenario('SIGINT during setup cleans up the session and the probe', async ({ env, dir, repo, calls, states }) => {
    const probe = path.join(dir, 'setup');
    env.FAKE_CODEX_SETUP = JSON.stringify({ hang: true, probe });
    const child = spawn(process.execPath, [runner, ...code], { cwd: repo, env });
    const done = once(child, 'close');
    let err = '';
    child.stderr.on('data', chunk => { err += chunk; });
    for (let n = 0; n < 300 && !fs.existsSync(probe); n++) await sleep(20);
    child.kill('SIGINT');
    assert.equal((await done)[0], 1);
    assert.match(err, /cancelled while checking Codex/);
    assert.deepEqual(states(), []);
    assert.deepEqual(calls(), []);
    assert.throws(() => process.kill(-json(probe).pid, 0), { code: 'ESRCH' });
  });

  await scenario('untrusted refuses session storage in .git from a subfolder or linked tree', ({ env, file, run, dir, git, calls }) => {
    env.DIFFTWICE_HOME = file('.git/difftwice');
    const linked = path.join(dir, 'linked');
    git('worktree', 'add', '-q', '--detach', linked);
    fs.mkdirSync(file('sub'));
    for (const cwd of [file('sub'), linked]) {
      assert.match(run([...code, '--untrusted'], '', 2, cwd), /outside any Git repository/);
    }
    assert.deepEqual(calls(), []);
  });

  await scenario('untrusted works above the state folder and tolerates MCP logs and cleanup', ({ dir, run, calls, script }) => {
    write(script, [{ write: { '.DS_Store': 'metadata', log: 'MCP' }, reply: revise },
      { turnFailed: 'out of credits' }, { reply: closed }]);
    run(['start', '--kind', 'file', '--subject', 'repo/a', '--untrusted'], '', 0, dir);
    run(answer, fixed, 1, dir);
    assert.equal(read(path.join(calls()[0].cwd, 'log')), 'MCP');
    fs.rmSync(calls()[0].cwd, { recursive: true });
    fs.rmdirSync(calls()[1].cwd);
    run(['retry'], '', 0, dir);
    assert.equal(new Set(calls().map(c => c.cwd)).size, 3);
    assert.deepEqual(calls()[2].args.slice(0, 5), ['exec', '-C', calls()[2].cwd, 'resume', calls()[0].threadId]);
  });

  await scenario('writable project config is checked in the build tree and read-only turns are repaired', ({ env, run, script, calls }) => {
    const config = { sandbox_mode: 'workspace-write' };
    env.FAKE_CODEX_SETUP = JSON.stringify({ config, worktreeConfig: {} });
    write(script, [{ reply: { request_check } }, { sandbox: 'read-only', reply: { request_check } }, { reply: fixed }]);
    run(build, spec);
    assert.ok(calls()[0].args.includes('-s'));
    env.FAKE_CODEX_SETUP = JSON.stringify({ config });
    const id = /difftwice (\d+-\d+-\w+)/.exec(run(build, spec))[1];
    assert.ok(!calls()[1].args.includes('-s'));
    run([...review, '--session', id], revise);
    assert.ok(calls()[2].args.includes('sandbox_mode="workspace-write"'));
  });

  await scenario('trust for a .bare layout requires the parent .git pointer, even on old Git', ({ env, dir, run, git }) => {
    const parent = path.join(dir, 'bare');
    const bare = path.join(parent, '.bare');
    git('clone', '--quiet', '--bare', '.', bare);
    const tree = path.join(parent, 'main');
    git('--git-dir=' + bare, 'worktree', 'add', '--detach', '-q', tree);
    env.FAKE_CODEX_SETUP = JSON.stringify({ config: { projects: { [parent]: { trust_level: 'trusted' } } } });
    const engine = () => JSON.parse(run(['doctor', '--json'], '', 0, tree)).checks.find(c => c.id === 'engine');
    assert.equal(engine().values.modeSource, 'none');
    write(path.join(parent, '.git'), 'gitdir: .bare\n');
    assert.equal(engine().values.modeSource, 'trusted');
    const wrapper = path.join(dir, 'git');
    write(wrapper, '#!/bin/sh\nif [ "$*" = "worktree list --porcelain -z" ]; then exit 129; fi\nPATH="$ORIGINAL" exec git "$@"\n');
    fs.chmodSync(wrapper, 0o755);
    env.ORIGINAL = env.PATH;
    env.PATH = dir + path.delimiter + env.PATH;
    assert.equal(engine().values.modeSource, 'trusted');
  });

  await scenario('private keys override sample names and ordinary templates pass', () => {
    for (const name of ['nginx/ssl/default.key', 'tls/api.default.svc.key', 'example.pem', 'notes.txt', 'test.md']) {
      assert.equal(looksSecret(name, testKey), 'text', name);
    }
    for (const name of ['certs/dist.p12', 'ios_dist.p12', 'dist.pfx']) assert.equal(looksSecret(name, ''), 'name', name);
    for (const [file, text] of [
      ['.envrc', 'use flake\n'], ['.env.vault', 'vault'], ['.env.encrypted', 'opaque'], ['.env.tpl', 'op://secret'],
      ['locales/en/credentials.json', '{"title":"Credentials"}'], ['k8s/secret.yaml', 'kind: SealedSecret'],
      ['secret.yml', 'kind: ExternalSecret'], ['examples.md', '-----BEGIN RSA PRIVATE KEY-----'],
      ['example.rst', '-----BEGIN PRIVATE KEY-----'], ['.npmrc', '//registry:_authToken=\nnext=true'],
    ]) assert.equal(looksSecret(file, text), null, file);
    for (const field of ['private_key', 'client_secret', 'access_key', 'token', 'password']) {
      assert.ok(looksSecret('credentials-app.json', JSON.stringify({ [field]: 'value' })));
    }
    assert.equal(looksSecret('.envrc', 'export TOKEN=abc'), 'text');
  });

  await scenario('sparse checkout inspects names and key contents from the index', ({ file, git, run, calls }) => {
    write(file('infra/prod.tfvars'), 'secret');
    write(file('infra/default.key'), '-----BEGIN PRIVATE KEY-----\n' + firstLine.repeat(2500));
    git('add', 'infra');
    git('commit', '-qm', 'infra');
    git('sparse-checkout', 'init', '--cone');
    git('sparse-checkout', 'set', 'src');
    assert.ok(!fs.existsSync(file('infra/default.key')));
    const output = run([...code, '--base', 'HEAD~'], '', 2);
    assert.match(output, /default.key/);
    assert.match(output, /prod.tfvars/);
    const rm = output.match(/git -C .*? rm --cached -f --sparse -- 'infra\/prod.tfvars'/);
    assert.ok(rm, output);
    execFileSync('sh', ['-c', rm[0]]);
    assert.equal(git('ls-files', 'infra/prod.tfvars'), '');
    assert.deepEqual(calls(), []);
  });

  await scenario('moving a known key is safe and staged cleanup works from a subfolder after edits', ({ file, git, run, calls, script }) => {
    write(file('test/server.key'), testKey);
    git('add', 'test');
    git('commit', '-qm', 'fixture');
    git('mv', 'test', 'tests');
    write(script, [{ reply: approve }]);
    write(file("new folder/[id].env"), 'staged');
    git('add', 'new folder');
    write(file("new folder/[id].env"), 'edited');
    const sub = file('tests');
    const out = run(code, '', 2, sub);
    assert.doesNotMatch(out, /server.key/);
    const command = out.match(/git -C .*? rm --cached -f -- '.*?'/)[0];
    assert.match(command, /:\(literal\)/);
    execFileSync('sh', ['-c', command], { cwd: sub });
    assert.equal(read(file('new folder/[id].env')), 'edited');
    write(file('.gitignore'), 'new folder/*.env\n');
    run(code, '', 0, sub);
    assert.doesNotMatch(calls()[0].prompt, /BEGIN PRIVATE KEY/);
  });

  await scenario('allowed names follow submitted versions and not files outside a resumed snapshot', ({ file, run, script, calls }) => {
    write(file('.env'), 'first');
    write(script, [{ fail: 'startup failed' }, { turnFailed: 'out of credits' }, { reply: approve }]);
    run([...code, '--allow-secrets'], '', 1);
    assert.match(run(['retry'], '', 1), /Sent with --allow-secrets: ".env"/);
    write(file('.env.local'), 'later');
    const out = run(['retry', '--allow-secrets']);
    for (const output of [out, run(['report'])]) {
      assert.match(output, /Sent with --allow-secrets: ".env"/);
      assert.doesNotMatch(output, /\.env\.local/);
    }
    assert.doesNotMatch(calls()[2].prompt, /\.env\.local/);
  });

  await scenario('a queued resume honors explicitly allowed paths without submitting them', async ({ env, repo, file, home, run, state, script }) => {
    write(script, [{ turnFailed: 'quota exceeded' }, { reply: approve }]);
    run(code, '', 1);
    write(file('.env'), 'new');
    const barrier = path.join(home, '.queue', '000-barrier');
    write(barrier, String(process.pid));
    env.DIFFTWICE_QUEUE_POLL_MS = '25';
    const child = spawn(process.execPath, [runner, 'retry', '--allow-secrets'], { env, cwd: repo });
    const done = once(child, 'close');
    try {
      for (let n = 0; n < 300 && state().phase !== 'queued'; n++) await sleep(20);
      assert.equal(state().phase, 'queued');
    } finally { fs.unlinkSync(barrier); await done; }
    assert.equal(child.exitCode, 0);
    assert.equal(state().rounds[0].snapshot.allowedSecrets, undefined);
  });

  await scenario('finish skips caches, links and only large output beside its own project', ({ script, file, state, states, run }) => {
    write(script, [{ reply: { request_check }, write: {
      '.gitignore': 'dist/\nout/*\ntarget/\nnode_modules/\ncache/\n.venv\n.rspec_status\ndata\nbin/\npackages/\n',
      'package.json': '{}', 'dist/index': 'ok', 'out/one': 'a', 'out/two': 'b', 'node_modules/pkg/code': 'ok', 'cache/CACHEDIR.TAG': 'ok',
      '.husky/_/.gitignore': '*\n', '.husky/_/h': 'generated', '.rspec_status': 'ok', 'bin/cli.js': 'source',
      'packages/.gitignore': '*\n!.gitignore\n', 'packages/answer': 'keep', 'rust/Cargo.toml': '', 'rust/target/file': 'x',
    } }]);
    run(build, spec);
    const cwd = state().cwd;
    write(file('data/owner'), 'untouched');
    for (const link of ['data', '.venv']) fs.symlinkSync(file('data'), path.join(cwd, link));
    fs.truncateSync(path.join(cwd, 'dist/index'), 10 * 1024 * 1024 + 1);
    fs.truncateSync(path.join(cwd, 'out/two'), 10 * 1024 * 1024);
    fs.truncateSync(path.join(cwd, 'rust/target/file'), 10 * 1024 * 1024);
    run(review, approve);
    const out = run(['finish']);
    assert.match(out, /Not kept because of its size: "dist\/" \(1 file, 10 MB\)/);
    assert.match(out, /Not kept because of its size: "out\/" \(2 files, 10 MB\)/);
    assert.match(out, /Links not kept.*\.venv.*data/);
    assert.doesNotMatch(out, /node_modules|\.husky|cache\/|\.rspec_status/);
    const saved = path.join(path.dirname(states()[0]), 'ignored');
    for (const p of ['dist', 'out', 'data', '.venv', 'node_modules', '.husky', 'cache']) assert.ok(!fs.existsSync(path.join(saved, p)), p);
    for (const p of ['bin/cli.js', 'packages/answer', 'rust/target/file']) assert.ok(fs.existsSync(path.join(saved, p)), p);
    assert.equal(read(file('data/owner')), 'untouched');
  });

  await scenario('finish keeps all ignored entries while limiting the printed list', ({ run, script, state, states }) => {
    write(script, [{ reply: { request_check }, write: { '.gitignore': '*.log\n', b: 'work' } }]);
    run(build, spec);
    const { cwd } = state();
    for (let n = 0; n < 300; n++) write(path.join(cwd, 'file-' + n + '.log'), 'x');
    for (const out of [run(['finish', '--unreviewed']), run(['report'])]) assert.match(out, /and 280 more/);
    assert.equal(fs.readdirSync(path.join(path.dirname(states()[0]), 'ignored')).length, 300);
  });

  for (const cause of ['rename', 'remove']) {
    await scenario('finish restores ignored files and the branch on failed ' + cause, ({ run, script, state, env, dir, git }) => {
      write(script, [{ reply: { request_check }, write: { '.gitignore': '*.log\n', '1.log': 'first', '2.log': 'second', b: 'work' } }]);
      run(build, spec);
      run(review, approve);
      const { cwd, subject } = state();
      const preload = path.join(dir, 'fail.cjs');
      if (cause === 'rename') {
        write(preload, "const fs = require('fs'), rename = fs.renameSync;\n" +
          "fs.renameSync = (a,b) => {if (b.endsWith('/ignored/2.log')) throw Error('cannot move ' + a); return rename(a,b)};");
        env.NODE_OPTIONS = '--require=' + JSON.stringify(preload);
      } else {
        const wrapper = path.join(dir, 'git');
        write(wrapper, '#!/bin/sh\nif [ "$1 $2" = "worktree remove" ]; then echo "refused removal" >&2; exit 1; fi\nPATH="$ORIGINAL" exec git "$@"\n');
        fs.chmodSync(wrapper, 0o755);
        env.ORIGINAL = env.PATH;
        env.PATH = dir + path.delimiter + env.PATH;
      }
      const out = run(['finish'], '', 1);
      assert.match(out, cause === 'rename' ? /cannot move .*2.log/ : /refused removal/);
      assert.equal(read(path.join(cwd, '1.log')), 'first');
      assert.equal(read(path.join(cwd, '2.log')), 'second');
      assert.ok(!fs.existsSync(path.join(env.DIFFTWICE_HOME, state().id, 'ignored')));
      assert.equal(git('rev-parse', subject.branch), subject.base);
    });
  }

  await scenario('partial cleanup and later edits suppress a patch that could undo approved work', ({ run, file, script }) => {
    write(file('b'), 'submitted\n');
    write(script, [{ write: { a: 'changed\n', b: 'new\n' }, reply: approve }]);
    assert.match(run(code), / apply --whitespace=nowarn -R /);
    write(file('a'), 'submitted\n');
    for (const result of [run(['status']), run(['verify'], '', 1)]) {
      assert.match(result, /changed: "b"/);
      assert.doesNotMatch(result, /changed: "a"| apply --whitespace/);
    }
    write(file('b'), 'submitted\n');
    const status = run(['status']);
    assert.match(status, /Nothing to do/);
    assert.doesNotMatch(status, /Approval does not cover| apply --whitespace/);
    run(['verify']);
  });

  await scenario('retrying an undelivered prompt resubmits the changes for approval', ({ run, calls, script }) => {
    write(script, [{ write: { a: 'after\n' }, threadOnly: true, turnFailed: 'spend cap' }, { reply: approve }]);
    run(code, '', 1);
    const out = run(['retry']);
    assert.match(calls()[1].prompt, /changes_during_review/);
    assert.match(out, /The verdict covers these files:[^]*changed: "a"/);
    assert.doesNotMatch(out, /Approval does not cover| apply /);
    run(['verify']);
  });

  await scenario('a missing interrupted index is never treated as an empty project', ({ run, states, state, script, calls }) => {
    write(script, [{ turnFailed: 'quota exceeded' }, { reply: approve }]);
    run(code, '', 1);
    const st = state();
    st.pending.comparing = 'round-1.attempt-1';
    write(states()[0], st);
    const out = run(['retry']);
    assert.match(out, /WARNING: Could not check whether files changed/);
    assert.match(out, /Run verify after DONE/);
    assert.doesNotMatch(out, /added:|Undo what/);
    for (const result of [run(['status']), run(['verify'])]) {
      assert.match(result, /matches the approved tree/);
      assert.doesNotMatch(result, /Could not check whether files changed/);
    }
    assert.doesNotMatch(calls()[1].prompt, /changes_during_review/);
  });

  await scenario('SIGKILL before the verdict leaves the baseline, and a delayed comparison never advises undo', async ({ run, states, state, file, dir, repo, env, calls, script, home }) => {
    write(script, [{ reply: approve }, { reply: approve }]);
    const preload = path.join(dir, 'kill.cjs');
    write(preload, [
      "const fs = require('node:fs');",
      "const rename = fs.renameSync;",
      "fs.renameSync = (a, b) => {",
      "  if (b.endsWith('/state.json') && JSON.parse(fs.readFileSync(a)).phase === 'done') process.kill(process.pid, 'SIGKILL');",
      "  return rename(a, b);",
      "};",
    ].join('\n'));
    const res = spawnSync(process.execPath, ['--require', preload, runner, ...code], { cwd: repo, env });
    assert.equal(res.signal, 'SIGKILL');
    const index = path.join(path.dirname(states()[0]), state().pending.comparing + '.index');
    assert.ok(fs.existsSync(index));
    write(file('a'), 'later edit by the owner\n');
    // A second snapshot is refused in the queue before we can recover the comparison.
    const before = state();
    const barrier = path.join(home, '.queue', '000-barrier');
    write(barrier, String(process.pid));
    env.DIFFTWICE_QUEUE_POLL_MS = '25';
    const retry = spawn(process.execPath, [runner, 'retry', '--fresh'], { cwd: repo, env });
    const done = once(retry, 'close');
    try {
      for (let n = 0; n < 300 && state().phase !== 'queued'; n++) await sleep(20);
      assert.equal(state().phase, 'queued');
      write(file('.env'), 'new secret');
    } finally { fs.unlinkSync(barrier); await done; }
    assert.equal(retry.exitCode, 2);
    assert.deepEqual(state(), before);
    assert.ok(fs.existsSync(index));
    fs.unlinkSync(file('.env'));
    const out = run(['retry']);
    assert.match(out, /runner was killed/);
    assert.match(out, /Some may be your own work/);
    assert.doesNotMatch(out, /No new round/);
    assert.match(calls()[1].prompt, /files in changes_during_review changed after the review started/);
    assert.match(out, /changes.patch/);
    assert.doesNotMatch(out, / apply |added: "a"/);
    assert.match(calls()[1].prompt, /runner was killed[^]*not part of your verdict/);
    assert.equal(read(file('a')), 'later edit by the owner\n');
  });

  await scenario('SIGTERM during a slow post-turn filter preserves the paid answer', async ({ env, repo, git, file, dir, state, script, calls, run }) => {
    const ready = path.join(dir, 'filter-ready');
    write(file('.gitattributes'), 'a filter=slow\n');
    git('config', 'filter.slow.clean', 'read line; if [ "$line" = after ]; then touch "' + ready + '"; sleep 20; fi; echo "$line"');
    write(script, [{ write: { a: 'after\n' }, reply: approve }]);
    const child = spawn(process.execPath, [runner, ...code], { cwd: repo, env });
    const done = once(child, 'close');
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    for (let n = 0; n < 400 && !fs.existsSync(ready); n++) await sleep(20);
    const now = Date.now();
    child.kill('SIGTERM');
    const [exit] = await done;
    assert.ok(fs.existsSync(ready));
    assert.equal(exit, 0, out);
    assert.ok(Date.now() - now < 5000);
    assert.equal(state().phase, 'done');
    assert.match(out, /WARNING: Could not check whether files changed/);
    assert.match(run(['retry'], '', 2), /nothing to retry/);
    assert.equal(calls().length, 1);
  });

  await scenario('the reply uses the submitted files even if the owner edits while queued', async ({ env, repo, file, home, run, state, script, calls }) => {
    write(script, [{ write: { a: 'formatter\n' }, reply: revise }, { reply: closed }]);
    run(code);
    write(file('a'), 'submitted\n');
    const barrier = path.join(home, '.queue', '000-barrier');
    write(barrier, String(process.pid));
    env.DIFFTWICE_QUEUE_POLL_MS = '25';
    const child = spawn(process.execPath, [runner, ...answer], { env, cwd: repo });
    const done = once(child, 'close');
    child.stdin.end(JSON.stringify(fixed));
    try {
      for (let n = 0; n < 300 && state().phase !== 'queued'; n++) await sleep(20);
      assert.equal(state().phase, 'queued');
      write(file('a'), 'after queue\n');
    } finally { fs.unlinkSync(barrier); await done; }
    assert.equal(child.exitCode, 0);
    assert.doesNotMatch(calls()[1].prompt, /changes_during_review/);
    assert.equal(state().rounds[1].turnChanges, undefined);
  });

  await scenario('multiple patches undo and redo in opposite orders despite whitespace settings', ({ script, run, file, git, calls }) => {
    git('config', 'apply.whitespace', 'fix');
    write(file('a'), 'before  \n');
    write(script, [{ write: { a: 'one  \n' }, turnFailed: 'spend cap' }, { write: { a: 'two  \n' }, turnFailed: 'quota exceeded' }, { reply: approve }]);
    run(code, '', 1);
    run(['retry'], '', 1);
    const out = run(['retry']);
    assert.match(calls()[1].prompt, /not part of your verdict/);
    const commands = out.match(/^git -C .* apply .*$/gm);
    assert.equal(commands?.length, 4, out);
    for (const [i, command] of commands.entries()) {
      execFileSync('sh', ['-c', command]);
      assert.equal(read(file('a')), ['one  \n', 'before  \n', 'one  \n', 'two  \n'][i]);
    }
  });

  await scenario('clean-equivalent rewrites and nested worktree-only folders are invisible', ({ script, run, state, file }) => {
    write(file('.gitattributes'), 'a text eol=lf\n');
    write(script, [{ write: { a: 'submitted\r\n' }, linked: '.claude/worktrees/new', reply: approve }]);
    run(code);
    assert.equal(state().rounds[0].turnChanges, undefined);
    assert.equal(state().rounds[0].changeWarning, undefined);
  });

  await scenario('a directory replacing a file is named before suggesting restoration', ({ script, run, state }) => {
    write(script, [{ write: { a: null, 'a/b': 'generated\n' }, reply: approve }]);
    const out = run(code);
    assert.deepEqual(state().rounds[0].turnChanges, [{ path: 'a', change: 'removed' }, { path: 'a/', change: 'added' }]);
    assert.match(out, /added: "a\/"[^]*Move the replacement directory/);
    assert.doesNotMatch(out, / apply /);
  });

  await scenario('a fresh private index reuses snapshot objects and tolerates a stale lock', ({ env, file, git, run, script, state, states }) => {
    write(file('.gitattributes'), 'large filter=probe\n');
    write(file('large'), 'unique\n');
    fs.utimesSync(file('large'), 1, 1);
    git('config', 'filter.probe.clean', 'if [ -n "$GIT_OBJECT_DIRECTORY" ]; then echo unexpected >> "$CODEX_HOME/added"; fi; cat');
    write(script, [{ turnFailed: 'quota exceeded' }, { write: { a: 'review\n' }, reply: approve }]);
    run(code, '', 1);
    const base = path.join(path.dirname(states()[0]), 'round-1.attempt-1.index');
    write(base + '.lock', 'stale');
    run(['retry']);
    assert.equal(fs.existsSync(path.join(env.CODEX_HOME, 'added')), false);
    assert.equal(state().rounds[0].turnChanges[0].path, 'a');
    assert.equal(fs.existsSync(base + '.lock'), false);
  });

  await scenario('150 changes are bounded in state and the prompt and all count during verify', ({ file, run, calls, state, script }) => {
    const files = {};
    for (let n = 0; n < 150; n++) {
      write(file('src/' + n), 'before');
      files['src/' + n] = 'formatted';
    }
    write(script, [{ write: files, turnFailed: 'quota exceeded' }, { reply: approve }]);
    run(code, '', 1);
    const done = run(['retry']);
    assert.match(done, /and 140 more/);
    assert.equal(state().rounds[0].turnChanges.length, 100);
    assert.equal(state().rounds[0].turnChangesTotal, 150);
    assert.match(calls()[1].prompt, /and 50 more files changed the same way/);
    assert.match(run(['verify'], '', 1), /No new round is needed/);
  });

  await scenario('document comparison commands pair the right copies with quoted paths', ({ run, script, file }) => {
    write(file('doc 2'), 'second');
    write(file("doc'3"), 'third');
    write(script, [{ write: { a: 'after', "doc'3": 'changed' }, reply: approve }]);
    const out = run(['start', '--kind', 'file', '--subject', 'a', '--subject', 'doc 2', '--subject', "doc'3"]);
    assert.match(out, /Compare: diff .*\.0.before.*\/a'/);
    assert.match(out, /Compare: diff .*\.2.before/);
    for (const [, command] of out.matchAll(/^Restore: (cp .*?)$/gm)) execFileSync('sh', ['-c', command]);
    assert.equal(read(file("doc'3")), 'third');
    assert.equal(read(file('doc 2')), 'second');
    assert.equal(read(file('a')), 'submitted\n');
  });

  for (const kind of ['code', 'build']) {
    await scenario(kind + ': incomplete commands preserve the advice for the owner', ({ run, state, states, script }) => {
      write(script, [{ turnFailed: 'quota exceeded' }]);
      run(kind === 'code' ? code : build, spec, 1);
      const commands = kind === 'code' ? [[answer, fixed]] : [[review, approve], [['finish'], '']];
      const st = state();
      for (const [args, data] of commands) assert.match(run(args, data, 2), /raise the cap or quota/);
      st.pending.errorKind = 'stopped';
      st.pending.error = 'stopped on request.';
      write(states()[0], st);
      for (const [args, data] of commands) assert.match(run(args, data, 2), /on request\. Wait for the owner's word/);
      delete st.pending.errorKind;
      for (const error of [undefined, 'cancelled.']) {
        st.pending.error = error;
        write(states()[0], st);
        assert.match(run(['status']), /did not complete(: cancelled)?\. Run: /);
      }
    });
  }

  await scenario('finish retries moving a file inside a read-only directory', ({ run, state, states, script }) => {
    write(script, [{ reply: { request_check }, write: { '.gitignore': '*.tmp\n', 'private/item.tmp': 'value' } }]);
    run(build, spec);
    const dir = path.join(state().cwd, 'private');
    fs.chmodSync(dir, 0o555);
    try {
      assert.match(run(['finish', '--unreviewed']), /Kept in /);
      assert.equal(read(path.join(path.dirname(states()[0]), 'ignored/private/item.tmp')), 'value');
    } finally { if (fs.existsSync(dir)) fs.chmodSync(dir, 0o700); }
  });

  await scenario('a resumed snapshot omits edits already undone before the retry', ({ run, script, file, calls }) => {
    write(script, [{ write: { a: 'formatted\n' }, turnFailed: 'spend cap' }, { reply: approve }]);
    run(code, '', 1);
    write(file('a'), 'submitted\n');
    const out = run(['retry']);
    assert.doesNotMatch(calls()[1].prompt, /changes_during_review/);
    for (const result of [out, run(['status']), run(['verify'])]) {
      assert.match(result, /Nothing to do/);
      assert.doesNotMatch(result, / apply |Undo what/);
    }
  });

  await scenario('a failed comparison add cannot leave a temporary pack or remove a concurrent one', ({ file, env, dir, script, run, states }) => {
    const original = file('.git/objects/pack/tmp_pack_existing');
    write(original, 'unrelated');
    const wrapper = path.join(dir, 'git');
    write(wrapper, '#!/bin/sh\n' +
      'if [ "$1" = add ] && [ -n "$GIT_OBJECT_DIRECTORY" ]; then\n' +
      '  mkdir -p "$GIT_OBJECT_DIRECTORY/pack"\n' +
      '  touch "$GIT_OBJECT_DIRECTORY/pack/tmp_pack_incomplete" "$GIT_INDEX_FILE.lock"\n' +
      '  exit 1\nfi\nPATH="$ORIGINAL" exec git "$@"\n');
    fs.chmodSync(wrapper, 0o755);
    env.ORIGINAL = env.PATH;
    env.PATH = dir + path.delimiter + env.PATH;
    write(script, [{ reply: approve }]);
    assert.match(run(code), /WARNING: Could not check whether files changed/);
    const base = path.join(path.dirname(states()[0]), 'round-1.attempt-1');
    assert.equal(read(original), 'unrelated');
    assert.ok(!fs.existsSync(file('.git/objects/pack/tmp_pack_incomplete')));
    assert.ok(!fs.existsSync(base + '.index.lock'));
    assert.ok(!fs.existsSync(base + '.objects'));
  });

  for (const [kind, added, ignored, rules] of [
    ['link', 'data', 'data/owner', 'data/'], ['file', 'local.txt', 'local.txt', 'local.txt'],
    ['child', 'src/config', 'src/config/only.tmp', '*.tmp'], ['parent', 'hidden/child', 'hidden', '/hidden'],
  ]) {
    await scenario('merge protects ignored owner content at a ' + kind + ' path', ({ file, git, run, state, script }) => {
      write(file('src/input'), 'tracked');
      git('add', 'src/input');
      git('commit', '-qm', 'tracked parent');
      write(file('.git/info/exclude'), rules + '\n');
      write(file(ignored), 'owner');
      // Keep the path visible on the branch even when the owner excludes it locally.
      const writes = { '.gitignore': '!local.txt\n!hidden\n' };
      if (kind !== 'link') writes[added] = 'branch';
      write(script, [{ reply: { request_check }, write: writes, ...(kind === 'link' ? { link: [file('data'), added] } : {}) }]);
      const summary = run(build, spec);
      const { subject } = state();
      const check = (out, stopped = false) => {
        const advice = instructions(out);
        assert.match(advice, stopped ? /finish stopped\. The branch adds or changes/ : /finish will stop\. The branch adds or changes/);
        assert.ok(out.includes(JSON.stringify(added)), out);
        if (!stopped) assert.ok(!advice.includes(JSON.stringify(added)), advice);
        assert.match(advice, /Git would replace them when you merge\. Have the delegate leave the paths out\. Only if/);
      };
      check(summary);
      check(run(['status']));
      for (const out of [run(review, approve), run(['status'])]) {
        check(out);
        assert.match(out, /Finish is blocked/);
        assert.doesNotMatch(out, /Ready\. Ask the owner/);
      }
      for (const args of [['finish'], ['finish', '--unreviewed']]) check(run(args, '', 2), true);
      assert.equal(read(file(ignored)), 'owner');
      assert.equal(git('rev-parse', subject.branch), subject.base);
      fs.renameSync(file(ignored.split('/').slice(0, kind === 'child' ? 2 : 1).join('/')), file('saved'));
      assert.match(run(['finish']), /merge --no-overwrite-ignore/);
    });
  }

  await scenario('a copy of a known secret still exposes its text', ({ file, git, run, calls }) => {
    write(file('.env'), 'TOKEN=fixture');
    git('add', '.env');
    git('commit', '-qm', 'previous');
    write(file('services/api/.env'), read(file('.env')));
    assert.match(run(code, '', 2), /Possible secrets[^]*services\/api\/\.env/);
    assert.deepEqual(calls(), []);
  });

  await scenario('secret checks distinguish examples, references and nested Kubernetes kinds', () => {
    for (const [file, text] of [
      ['.env.production.encrypted', 'opaque'], ['.envrc', 'export PATH=$HOME/bin:$PATH'],
      ['.envrc', 'export TOKEN="$(gh auth token)"\nNAME=$NAME'], ['secrets.yml', '$ANSIBLE_VAULT;1.1;AES256'],
      ['note.md', '-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----'],
      ['config.example.yaml', '  -----BEGIN PRIVATE KEY-----\n  ...'],
    ]) assert.equal(looksSecret(file, text), null, file);
    for (const [file, text] of [
      ['secret.yaml', 'kind: Secret\nmetadata:\n  ownerReferences:\n    kind: SealedSecret'],
      ['secret.yaml', 'metadata:\n  kind: SealedSecret'], ['secrets.yaml', 'kind: ExternalSecret\n---\nkind: Secret'],
      ['.envrc', 'export PATH=dir\nTOKEN=abc'], ['test.js', '  "-----BEGIN RSA PRIVATE KEY-----\\n' + firstLine + '\\n"'],
      ['config.example.yaml', '  -----BEGIN PRIVATE KEY-----\n  ' + firstLine],
    ]) assert.ok(looksSecret(file, text), file);
    for (const field of ['TunnelSecret', 'secret', 'pass', 'passphrase']) {
      assert.ok(looksSecret('credentials.json', JSON.stringify({ [field]: 'example' })));
    }
  });

  await scenario('SIGTERM after turn.completed preserves the reply before process exit', async ({ dir, repo, env, calls, state, script, run }) => {
    const ready = path.join(dir, 'answer-ready');
    write(script, [{ reply: approve, waitAfterAnswer: ready }]);
    const child = spawn(process.execPath, [runner, ...code], { cwd: repo, env });
    const done = once(child, 'close');
    for (let n = 0; n < 300 && !fs.existsSync(ready); n++) await sleep(20);
    child.kill('SIGTERM');
    const [exit] = await done;
    assert.ok(fs.existsSync(ready));
    assert.equal(exit, 0);
    assert.equal(state().phase, 'done');
    assert.match(run(['retry'], '', 2), /nothing to retry/);
    assert.equal(calls().length, 1);
  });

  await scenario('untrusted refuses an ancestor marker even if git refuses discovery', ({ dir, calls, run }) => {
    write(path.join(dir, '.git'), 'unreadable repository');
    assert.match(run([...code, '--untrusted'], '', 2), /outside any Git repository/);
    assert.deepEqual(calls(), []);
  });

  await scenario('profile applied as read-only stops subsequent paid turns', ({ script, env, run, calls, state }) => {
    env.FAKE_CODEX_SETUP = JSON.stringify({ config: { default_permissions: 'local' } });
    write(script, [{ reply: { request_check }, sandbox: 'read-only' }]);
    assert.match(run(build, spec), /default_permissions.*":workspace"/);
    const before = state();
    assert.match(run(review, revise, 2), /default_permissions.*":workspace"/);
    assert.deepEqual(state(), before);
    assert.equal(calls().length, 1);
  });

  await scenario('a different trust decision for the worktree is explained', ({ script, env, run, repo }) => {
    const config = { projects: { [repo]: { trust_level: 'trusted' } } };
    env.FAKE_CODEX_SETUP = JSON.stringify({ config, worktreeConfig: {} });
    write(script, [{ reply: { request_check } }]);
    const out = run(build, spec);
    assert.match(out, /does not apply this project's trust to the new worktree/);
    assert.doesNotMatch(out, /you have not told/);
  });

  await scenario('trust for a bare .git directory uses its parent', ({ dir, git, env, run }) => {
    const parent = path.join(dir, 'parent');
    const bare = path.join(parent, '.git');
    git('clone', '--quiet', '--bare', '.', bare);
    const tree = path.join(parent, 'main');
    git('--git-dir=' + bare, 'worktree', 'add', '--detach', '-q', tree);
    env.FAKE_CODEX_SETUP = JSON.stringify({ config: { projects: { [parent]: { trust_level: 'trusted' } } } });
    const result = JSON.parse(run(['doctor', '--json'], '', 0, tree));
    assert.equal(result.checks.find(c => c.id === 'engine').values.modeSource, 'trusted');
  });

  await scenario('old failed sessions retain stopped and sign-in advice without an error kind', ({ script, states, state, run }) => {
    write(script, [{ turnFailed: 'spend cap' }]);
    run(code, '', 1);
    const st = state();
    delete st.pending.errorKind;
    for (const [error, message] of [['stopped on request (pane or difftwice.mjs stop)', /Wait for the owner's word/],
      ['401 Unauthorized', /codex login/], ['Quota exceeded', /raise the cap/]]) {
      st.pending.error = error;
      write(states()[0], st);
      assert.match(run(['status']), message);
    }
  });

  await scenario('a file replacing a directory does not hide unrelated edits', ({ script, file, run, calls }) => {
    write(file('dist/lib.js'), 'submitted');
    write(script, [{ replaceDir: 'dist', write: { a: 'lint\n' }, reply: revise }, { reply: closed }]);
    for (const out of [run(code), run(['status'])]) {
      assert.match(out, /changed: "a"/);
      assert.match(out, /removed: "dist\/lib.js"/);
      assert.match(out, /Move the replacement files.*'dist'/);
      assert.doesNotMatch(out, / apply |Could not check/);
    }
    run(answer, fixed);
    assert.match(calls()[1].prompt, /<changes_during_review>[^]*"a"/);
  });

  await scenario('a document below a replaced directory counts as removed', ({ script, run, file }) => {
    write(file('docs/plan'), 'original');
    write(script, [{ replaceDir: 'docs', reply: approve }]);
    const out = run(['start', '--kind', 'file', '--subject', 'docs/plan']);
    assert.match(out, /removed: "docs\/plan"/);
    assert.doesNotMatch(out, /Could not check|Restore: cp/);
  });

  for (const between of [false, true]) {
    await scenario('document restore spans all contiguous attempts, intervening edits=' + between, ({ script, run, file }) => {
      write(script, [{ write: { a: 'first' }, turnFailed: 'spend cap' }, { write: { a: 'second' }, turnFailed: 'quota exceeded' }, { reply: approve }]);
      run(['start', '--kind', 'file', '--subject', 'a'], '', 1);
      if (between) write(file('a'), 'owner');
      run(['retry'], '', 1);
      const out = run(['retry']);
      assert.equal(out.match(/Compare: diff/g)?.length, 1, out);
      assert.match(out, /Compare: diff .*attempt-1\.0\.before/);
      if (between) assert.doesNotMatch(out, /Restore: cp/);
      else {
        const commands = [...out.matchAll(/^Restore: (cp .*?)$/gm)];
        assert.equal(commands.length, 1);
        execFileSync('sh', ['-c', commands[0][1]]);
        assert.equal(read(file('a')), 'submitted\n');
      }
    });
  }

  await scenario('a later owner edit after cleanup needs its own review', ({ script, file, run }) => {
    write(script, [{ write: { a: 'format' }, reply: approve }]);
    run(code);
    write(file('a'), 'submitted\n');
    run(['verify']);
    write(file('a'), 'the next feature');
    for (const out of [run(['verify'], '', 1), run(['status'])]) {
      assert.match(out, /edited again later.*reply.*verify --session/);
      assert.doesNotMatch(out, /No new round|Undo what| apply /);
    }
  });

  await scenario('two attempts which cancel out are absent in status and the next prompt', ({ run, calls, script }) => {
    write(script, [{ write: { a: 'formatter' }, turnFailed: 'spend cap' }, { write: { a: 'submitted\n' }, reply: revise }, { reply: closed }]);
    run(code, '', 1);
    for (const out of [run(['retry']), run(['status'])]) {
      assert.match(out, /match the submitted version again/);
      assert.doesNotMatch(out, / apply |changed: "a"/);
    }
    run(answer, fixed);
    assert.doesNotMatch(calls()[2].prompt, /changes_during_review/);
  });

  await scenario('a reliable recent patch still works after an earlier undo', ({ run, script, file }) => {
    write(script, [{ write: { a: 'formatter' }, turnFailed: 'spend cap' }, { write: { a: 'formatter' }, reply: approve }]);
    run(code, '', 1);
    write(file('a'), 'submitted\n');
    const out = run(['retry']);
    assert.match(out, /Inspect the patch manually: .*round-1\.changes.patch/);
    const undo = out.match(/^git -C .* apply .* -R .*$/gm);
    assert.equal(undo?.length, 1, out);
    assert.match(undo[0], /attempt-2/);
    execFileSync('sh', ['-c', undo[0]]);
    run(['verify']);
  });

  await scenario('a recreated file blocks the patch that restores it', ({ run, file, script }) => {
    write(file('dist/b'), 'old');
    write(script, [{ write: { 'dist/b': null }, turnFailed: 'spend cap' }, { write: { 'dist/b': 'new' }, reply: approve }]);
    run(code, '', 1);
    for (const out of [run(['retry']), run(['verify'], '', 1)]) {
      assert.match(out, /Move the replacement files.*'dist\/b'/);
      assert.doesNotMatch(out, / apply /);
    }
  });

  await scenario('stage the approved version after restoring a reviewer edit', ({ run, script, file, git }) => {
    write(script, [{ write: { a: 'staged' }, stage: ['a'], reply: approve }]);
    run(code);
    for (const out of [run(['status']), run(['verify'], '', 1)]) {
      assert.match(out, /index still contains unapproved changes/);
      assert.doesNotMatch(out, / add -- |restore --staged/);
    }
    write(file('a'), 'submitted\n');
    for (const out of [run(['status']), run(['verify'], '', 1)]) {
      assert.match(out, /index still contains unapproved changes: "a"/);
      assert.doesNotMatch(out, /Nothing to do/);
    }
    const command = run(['status']).match(/^git -C .* add -- .*$/m)[0];
    execFileSync('sh', ['-c', command]);
    assert.equal(git('show', ':a'), 'submitted');
    assert.match(run(['verify']), /Nothing to do/);
  });

  await scenario('a nested worktree can still differ after cleanup', ({ run, script, file, git }) => {
    git('worktree', 'add', '--detach', '-q', file('other'));
    write(script, [{ commitIn: 'other', write: { a: 'formatted' }, reply: approve }]);
    run(code);
    write(file('a'), 'submitted\n');
    assert.match(run(['status']), /Still different from the approved version: "other"/);
    for (const out of [run(['status']), run(['verify'], '', 1)]) {
      assert.match(out, /differs from the approved tree/);
      assert.doesNotMatch(out, /Nothing to do/);
    }
  });

  await scenario('legacy comparisons use the submitted tree despite diff settings, discard removes indexes', ({ run, script, file, git, states }) => {
    git('config', 'diff.autoRefreshIndex', 'false');
    git('config', 'diff.context', '0');
    write(file('a'), 'one\ntwo\nthree\n');
    write(file('b'), 'same');
    write(script, [{ turnFailed: 'spend cap' }, { write: { a: 'one\nedit\nthree\n', b: 'same' }, reply: approve }]);
    run(code, '', 1);
    const dir = path.dirname(states()[0]);
    fs.unlinkSync(path.join(dir, fs.readdirSync(dir).find(f => f.endsWith('.index'))));
    const out = run(['retry']);
    assert.doesNotMatch(out, /changed: "b"|Could not check/);
    assert.match(out, /changed: "a"[^]*apply --whitespace=nowarn -R/);
    assert.ok(fs.readdirSync(dir).some(f => f.endsWith('.objects')));
    run(['discard']);
    assert.ok(!fs.readdirSync(dir).some(f => /\.(?:objects|index)$/.test(f)));
  });

  await scenario('finish removes a read-only directory after saving ignored work', ({ run, state, states, script }) => {
    write(script, [{ reply: { request_check }, write: { '.gitignore': '*.tmp\nnode_modules/\n', 'x.tmp': 'value',
      'node_modules/pkg/code': 'dependency', 'src/code': 'approved' } }]);
    run(build, spec);
    run(review, approve);
    const dirs = ['node_modules/pkg', 'src'].map(name => path.join(state().cwd, name));
    for (const dir of dirs) fs.chmodSync(dir, 0o555);
    try {
      assert.match(run(['finish']), /Kept in /);
      assert.equal(read(path.join(path.dirname(states()[0]), 'ignored/x.tmp')), 'value');
    } finally { for (const dir of dirs) if (fs.existsSync(dir)) fs.chmodSync(dir, 0o700); }
  });

  for (const kind of ['file', 'code']) {
    await scenario(kind + ': a fresh snapshot separates resubmitted edits from later and undone ones', ({ script, run, calls, file }) => {
      write(file('b'), 'submitted');
      write(file('c'), 'submitted');
      write(script, [{ write: { a: 'early', b: 'temporary' }, turnFailed: 'spend cap' }, { write: { c: 'later' }, reply: approve }]);
      run(kind === 'code' ? code : ['start', '--kind', 'file', '--subject', 'a', '--subject', 'b', '--subject', 'c'], '', 1);
      write(file('b'), 'submitted');
      const out = run(['retry', '--fresh']);
      const list = calls()[1].prompt.split('<changes_during_review>')[1].split('</changes_during_review>')[0];
      assert.match(list, /"a"/);
      assert.doesNotMatch(list, /"b"/);
      for (const result of [out, run(['status'])]) {
        assert.match(result, /verdict covers these files:[^]*changed: "a"[^]*after the files were submitted:[^]*changed: "c"/);
        assert.doesNotMatch(result, /changed: "b"|match the approved version again/);
      }
    });
  }

  await scenario('an explicit stop still takes priority after turn.completed', async ({ dir, repo, env, state, script, run }) => {
    const ready = path.join(dir, 'answer-ready');
    write(script, [{ reply: approve, waitAfterAnswer: ready }]);
    const child = spawn(process.execPath, [runner, ...code], { cwd: repo, env });
    const done = once(child, 'close');
    try {
      for (let n = 0; n < 300 && !fs.existsSync(ready); n++) await sleep(20);
      assert.ok(fs.existsSync(ready));
      assert.match(run(['stop', '--session', state().id]), /stopped round 1 on request/);
    } finally { await done; }
    assert.equal(state().pending.errorKind, 'stopped');
    assert.equal(state().phase, 'codex-failed');
  });

  await scenario('the two summary lists share a ten-name limit', ({ script, run }) => {
    const files = prefix => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [prefix + i, 'content']));
    write(script, [{ write: files('first'), turnFailed: 'spend cap' }, { write: files('second'), reply: approve }]);
    run(code, '', 1);
    const out = run(['retry', '--fresh']);
    assert.equal(out.match(/^- added: "/gm).length, 10);
    assert.match(out, /verdict covers these files:[^]*"first\d+"[^]*after the files were submitted:[^]*"second\d+"/);
  });

  await scenario('stage an approved fix to a newly added file with a literal path', ({ file, run, git, script }) => {
    write(file('b[id].js'), 'before');
    write(file('bi.js'), 'other');
    git('add', '-A');
    write(script, [{ reply: revise }, { reply: closed }]);
    run(code);
    write(file('b[id].js'), 'fixed');
    run(answer, fixed);
    write(file('bi.js'), 'later edit');
    assert.doesNotMatch(run(['verify'], '', 1), / add -- |restore --staged/);
    write(file('bi.js'), 'other');
    const out = run(['verify'], '', 1);
    assert.match(out, /This replaces what is staged for them\. If the owner staged only part of a file, ask first/);
    const command = out.match(/^git -C .* add -- .*$/m)[0];
    assert.match(command, /\:\(literal\)b\[id\]\.js/);
    assert.ok(run(['status']).includes(command));
    execFileSync('sh', ['-c', command]);
    assert.equal(git('show', ':b[id].js'), 'fixed');
    run(['verify']);
  });

  await scenario('staging advice uses the replacement symlink once instead of paths through it', ({ file, git, run, script }) => {
    write(file('vendor/ui/a'), 'first');
    write(file('vendor/ui/b'), 'second');
    git('add', 'vendor');
    write(script, [{ reply: revise }, { reply: closed }]);
    run(code);
    fs.rmSync(file('vendor/ui'), { recursive: true });
    fs.symlinkSync('../packages/ui', file('vendor/ui'));
    run(answer, fixed);
    const command = run(['verify'], '', 1).match(/^git -C .* add -- .*$/m)[0];
    assert.match(command, / add -- 'vendor\/ui'$/);
    assert.ok(run(['status']).includes(command));
    execFileSync('sh', ['-c', command]);
    assert.equal(git('show', ':vendor/ui'), '../packages/ui');
    run(['verify']);
  });

  await scenario('an owner decision without another turn still checks the staged version', ({ run, file, script, calls }) => {
    write(script, [{ write: { a: 'staged' }, stage: ['a'], reply: revise }]);
    run([...code, '--max-rounds', '1']);
    write(file('a'), 'submitted\n');
    const out = run(answer, { responses: [{ id: 'C1', action: 'owner-decided', note: 'keep as submitted' }] });
    assert.equal(calls().length, 1);
    assert.match(out, /Decision: DONE/);
    assert.match(out, /index still contains unapproved changes: "a"/);
    assert.doesNotMatch(out, /Nothing to do/);
  });

  for (const kind of ['plan', 'file']) {
    await scenario(kind + ': document restore never writes through a replacement symlink', ({ file, dir, run, script }) => {
      const target = path.join(dir, 'owner');
      write(path.join(target, 'sub/doc.md'), 'owner');
      write(file('docs/sub/doc.md'), 'submitted');
      write(script, [{ replaceDir: 'docs', link: [target, 'docs'], reply: approve }]);
      for (const out of [run(['start', '--kind', kind, '--subject', 'docs/sub/doc.md']), run(['status'])]) {
        assert.match(out, /Compare: diff .*doc\.md/);
        assert.doesNotMatch(out, /Restore: cp/);
      }
      assert.equal(read(path.join(target, 'sub/doc.md')), 'owner');
    });
  }

  await scenario('a large new dump is never read for a stamp and does not prevent a small patch', ({ file, dir, run, script, env, state }) => {
    const preload = path.join(dir, 'dump.cjs');
    write(preload, [
      "const fs = require('node:fs');",
      "if (process.argv[2] === 'exec') {",
      "  fs.writeFileSync('dump.bin', '');",
      "  fs.truncateSync('dump.bin', 51 * 1024 * 1024);",
      "} else {",
      "  const open = fs.openSync;",
      "  fs.openSync = (file, ...args) => {",
      "    if (file === process.env.DUMP_PATH) throw Error('unexpected read of the dump');",
      "    return open(file, ...args);",
      "  };",
      "}",
    ].join('\n'));
    env.NODE_OPTIONS = '--require=' + JSON.stringify(preload);
    env.DUMP_PATH = file('dump.bin');
    write(script, [{ write: { a: 'lint\n' }, reply: approve }]);
    const out = run(code);
    assert.equal(fs.statSync(env.DUMP_PATH).size, 51 * 1024 * 1024);
    assert.equal(state().phase, 'done');
    assert.match(out, /added: "dump.bin"/);
    assert.doesNotMatch(out, /Could not check|Could not save/);
    execFileSync('sh', ['-c', out.match(/^git -C .* apply --whitespace=nowarn -R .*$/m)[0]]);
    assert.equal(read(file('a')), 'submitted\n');
  });

  await scenario('replacement symlink advice stops before the target', ({ dir, file, script, run }) => {
    const target = path.join(dir, 'packages/ui');
    write(path.join(target, 'src/button.js'), 'owner');
    write(file('vendor/ui/src/button.js'), 'submitted');
    write(script, [{ replaceDir: 'vendor/ui', link: [target, 'vendor/ui'], reply: approve }]);
    for (const out of [run(code), run(['status']), run(['verify'], '', 1)]) {
      assert.match(out, /Move the replacement files.*'vendor\/ui'/);
      assert.doesNotMatch(out, /Move the replacement .*vendor\/ui\/src| apply /);
    }
    assert.equal(read(path.join(target, 'src/button.js')), 'owner');
  });

  await scenario('recreating the same contents does not count as a later edit', ({ run, script, file }) => {
    write(script, [{ write: { a: 'formatted' }, reply: approve }]);
    run(code);
    fs.unlinkSync(file('a'));
    write(file('a'), 'formatted');
    for (const out of [run(['status']), run(['verify'], '', 1)]) {
      assert.match(out, /No new round is needed/);
      assert.doesNotMatch(out, /edited again later/);
    }
  });

  await scenario('status still shows the verdict for a removed checkout', ({ run, script, repo, state, dir }) => {
    write(script, [{ reply: approve }]);
    run(code);
    fs.renameSync(repo, path.join(dir, 'gone'));
    const out = run(['status', '--session', state().id], '', 1, dir);
    assert.match(out, /Codex verdict: approve[^]*folder no longer exists/);
    const report = run(['report', '--session', state().id], '', 0, dir);
    for (const text of [out, report]) assert.doesNotMatch(text, /Could not check for local changes hidden by Git/);
  });

  for (const kind of ['code', 'file']) {
    await scenario(kind + ': stopping a fresh retry in the queue preserves the earlier snapshot',
      async ({ run, script, calls, state, repo, env, home }) => {
        write(script, [{ write: { a: 'formatted' }, turnFailed: 'spend cap' }, { reply: approve }]);
        run(kind === 'code' ? code : ['start', '--kind', 'file', '--subject', 'a'], '', 1);
        const barrier = path.join(home, '.queue', '000-barrier');
        write(barrier, String(process.pid));
        env.DIFFTWICE_QUEUE_POLL_MS = '25';
        const retry = spawn(process.execPath, [runner, 'retry', '--fresh'], { cwd: repo, env });
        const done = once(retry, 'close');
        try {
          for (let n = 0; n < 300 && state().phase !== 'queued'; n++) await sleep(20);
          assert.equal(state().phase, 'queued');
          run(['stop', '--session', state().id]);
        } finally { fs.unlinkSync(barrier); await done; }
        const out = run(['retry']);
        assert.match(calls()[1].prompt, /<changes_during_review>[^]*"a"/);
        assert.match(out, /verdict covers these files:[^]*changed: "a"/);
      });
  }

  await scenario('demo delegate declines setup without waiting for stdin', async ({ dir, env, repo }) => {
    const state = path.join(dir, 'demo-state');
    const demo = path.resolve(here, '../assets/capture/demo-codex.mjs');
    const child = spawn(process.execPath, [demo, 'app-server', '-c', 'features.plugins=false'],
      { cwd: repo, env: { ...env, DEMO_CODEX_STATE: state } });
    const timer = setTimeout(() => child.kill('SIGTERM'), 3000);
    try { assert.deepEqual(await once(child, 'close'), [1, null]); }
    finally { clearTimeout(timer); }
    assert.ok(!fs.existsSync(state));
  });

  const ignoresCase = fs.existsSync(path.join(here, 'SAFEGUARDS.MJS'));
  for (const link of [sub, 'modules', ...(ignoresCase ? ['MODULES'] : [])]) {
    await scenario('merge protects the owner when a link replaces ' + link, x => {
      const { git, file, script, run, state, calls } = x;
      addSubmodule(x);
      write(file(sub + '/lib.js'), 'owner');
      write(script, [{ replaceDir: link, link: [file(link), link], reply: { request_check } }]);
      const summary = run(build, spec);
      assert.match(summary, /finish will stop[^]*your checkout has submodules/);
      assert.ok(summary.includes(JSON.stringify(link)));
      assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*submodules/);
      assert.match(calls()[0].prompt, /submodule folders/);
      assert.equal(read(file(sub + '/lib.js')), 'owner');
      const { cwd, subject } = state();
      fs.unlinkSync(path.join(cwd, link));
      fs.mkdirSync(path.join(cwd, sub), { recursive: true });
      merge(run(['finish', '--unreviewed']));
      assert.equal(git('rev-parse', 'HEAD'), git('rev-parse', subject.branch));
      assert.equal(read(file(sub + '/lib.js')), 'owner');
    });
  }

  await scenario('a file left in an empty submodule is named and kept until the folder is emptied', x => {
    const { run, state, script, git } = x;
    const source = addSubmodule(x);
    const file = sub + '/notes';
    write(script, [{ write: { [file]: 'delegate' }, reply: { request_check } }]);
    const summary = run(build, spec);
    assert.match(summary, /finish will stop[^]*modules\/lib\/notes/);
    const { cwd, subject } = state();
    assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*modules\/lib/);
    assert.equal(read(path.join(cwd, file)), 'delegate');
    const dir = path.join(cwd, sub);
    fs.chmodSync(dir, 0o111);
    try { assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*modules\/lib/); }
    finally { if (fs.existsSync(dir)) fs.chmodSync(dir, 0o755); }
    fs.unlinkSync(path.join(cwd, file));
    // A change to just the gitlink does not replace the owner's checkout.
    git('-C', source, 'commit', '--allow-empty', '-qm', 'new version');
    const next = git('-C', source, 'rev-parse', 'HEAD');
    git('-C', cwd, 'update-index', '--cacheinfo', '160000,' + next + ',' + sub);
    run(['finish', '--unreviewed']);
    assert.equal(git('rev-parse', subject.branch + ':' + sub), next);
    assert.ok(!fs.existsSync(cwd));
  });

  await scenario('finish removes only a clean checkout of the recorded submodule', x => {
    const { run, state, script, git, file } = x;
    addSubmodule(x, true);
    write(file(sub + '/lib.js'), 'owner');
    const metadata = git('-C', sub, 'rev-parse', '--absolute-git-dir');
    const original = () => [read(file('.git/config')), read(file(sub + '/.git')), read(file(sub + '/lib.js')),
      read(path.join(metadata, 'config')), read(path.join(metadata, 'HEAD')), git('-C', sub, 'show-ref'), git('-C', sub, 'status', '--porcelain')];
    const before = original();
    write(script, [{ write: { b: 'work' }, reply: { request_check } }]);
    run(build, spec);
    run(review, approve);
    const { cwd } = state();
    git('-C', cwd, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init', '--recursive');
    for (const name of ['extra.log', 'extra.txt', 'nested/extra.log', 'nested/extra.txt']) {
      const extra = path.join(cwd, sub, name);
      write(extra, 'delegate');
      // Naming the files keeps the reader from emptying the folder, which would bring back the old version.
      for (const out of [run(['status']), run(['finish'], '', 2)]) {
        assert.match(out, /finish (?:will stop|stopped)[^]*keep the submodule folder itself/);
        assert.ok(out.includes(JSON.stringify(sub + '/' + name)));
        assert.ok(!out.includes(JSON.stringify(sub + '/nested')));
      }
      assert.equal(read(extra), 'delegate');
      fs.unlinkSync(extra);
    }
    run(['finish']);
    assert.ok(!fs.existsSync(cwd));
    assert.deepEqual(original(), before);
  });

  for (const kind of ['detached commit', 'tagged commit', 'stash']) {
    await scenario('finish protects a submodule ' + kind + ' even after restoring the recorded commit', x => {
      const { git, script, run, state } = x;
      const source = addSubmodule(x);
      write(script, [{ write: { b: 'work' }, reply: { request_check } }]);
      run(build, spec);
      run(review, approve);
      const { cwd } = state();
      git('-C', cwd, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init');
      const dir = path.join(cwd, sub);
      const inside = (...args) => git('-C', dir, ...args);
      const store = inside('rev-parse', '--absolute-git-dir');
      write(path.join(dir, 'lib.js'), 'local');
      let saved;
      if (kind === 'stash') {
        const base = inside('rev-parse', 'HEAD');
        inside('stash', 'push', '-q');
        saved = inside('rev-parse', 'refs/stash');
        inside('checkout', '-q', 'refs/stash');
        inside('checkout', '-q', base);
      } else {
        inside('commit', '-qam', 'local');
        saved = inside('rev-parse', 'HEAD');
        if (kind === 'tagged commit') {
          inside('tag', 'local');
          inside('reset', '--keep', '-q', 'HEAD^');
        } else inside('checkout', '-q', 'HEAD^');
      }
      assert.equal(inside('status', '--porcelain'), '');
      for (const out of [run(['status']), run(['finish'], '', 2)]) {
        assert.match(out, /finish (?:will stop|stopped)/);
        assert.ok(out.includes(JSON.stringify(store)));
        assert.match(out, /Push the commits if the owner approves, and drop the stashes/);
        assert.match(out, /submodule update --init -- <submodule folder>/);
      }
      assert.equal(inside('show', saved + ':lib.js'), 'local');
      if (kind === 'stash') {
        // Emptying the checkout leaves the stash in the worktree's Git directory.
        fs.rmSync(dir, { recursive: true });
        fs.mkdirSync(dir);
        const out = run(['finish'], '', 2);
        assert.match(out, /finish stopped.*modules\/lib.*stash/i);
        // The printed way out: delete the Git folder it names.
        assert.ok(store.startsWith(x.file('.git/worktrees/')) && out.includes(JSON.stringify(store)));
        fs.rmSync(store, { recursive: true });
        run(['finish']);
      } else {
        assert.equal(inside('remote', 'get-url', 'origin'), source);
        inside('push', '-q', 'origin', saved + ':refs/heads/saved');
        run(['finish']);
        assert.equal(git('-C', source, 'show', 'saved:lib.js'), 'local');
      }
    });
  }

  for (const kind of ['untouched beside a release tag', 'moved to a release tag', 'amended and pushed']) {
    await scenario('a submodule ' + kind + ' does not block finish', x => {
      const { git, script, run, state } = x;
      const source = addSubmodule(x);
      // Release tools often tag a commit that no branch contains.
      git('-C', source, 'checkout', '-q', '--detach');
      git('-C', source, 'commit', '--allow-empty', '-qm', 'release');
      git('-C', source, 'tag', 'v1');
      git('-C', source, 'checkout', '-q', 'main');
      write(script, [{ write: { b: 'work' }, reply: { request_check } }]);
      run(build, spec);
      run(review, approve);
      const { cwd, subject } = state();
      git('-C', cwd, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init');
      const dir = path.join(cwd, sub);
      const inside = (...args) => git('-C', dir, ...args);
      if (kind.startsWith('moved')) {
        inside('checkout', '-q', 'v1');
        write(path.join(dir, 'test.log'), 'output');
        assert.match(run(['finish'], '', 2), /modules\/lib\/test\.log/);
        assert.match(inside('clean', '-ndx'), /test\.log/);
        inside('clean', '-fdx');
        assert.equal(inside('rev-parse', 'HEAD'), inside('rev-parse', 'v1'));
      }
      if (kind.startsWith('amended')) {
        // The first commit is made on the detached checkout that git submodule update leaves.
        inside('commit', '--allow-empty', '-qm', 'first');
        inside('switch', '-qc', 'fix');
        // Looking at another branch in between does not leave the commit behind.
        inside('checkout', '-q', 'v1');
        inside('checkout', '-q', 'fix');
        inside('commit', '--allow-empty', '--amend', '-qm', 'second');
        inside('push', '-q', 'origin', 'fix');
        inside('checkout', '-q', 'v1');
        assert.doesNotMatch(run(['status']), /finish will stop/);
        inside('checkout', '-q', 'fix');
      }
      const version = inside('rev-parse', 'HEAD');
      assert.doesNotMatch(run(['status']), /finish will stop/);
      if (!kind.startsWith('untouched')) {
        assert.match(run(['finish']), /content is back for review/);
        run(review, approve);
      }
      run(['finish']);
      assert.equal(git('rev-parse', subject.branch + ':' + sub), version);
    });
  }

  for (const change of ['update', 'shallow update', 'addition']) {
    await scenario('a published submodule ' + change + ' goes through review and reaches the branch', x => {
      const { git, run, state, script } = x;
      const source = addSubmodule(x);
      write(script, [{ write: { b: 'work' }, reply: { request_check } }]);
      run(build, spec);
      run(review, approve);
      const { cwd, subject } = state();
      git('-C', source, 'commit', '--allow-empty', '-qm', 'next');
      const next = git('-C', source, 'rev-parse', 'HEAD');
      const file = change === 'addition' ? 'other' : sub;
      const local = ['-C', cwd, '-c', 'protocol.file.allow=always'];
      if (change === 'addition') git(...local, 'submodule', 'add', '-q', source, file);
      else {
        const shallow = change === 'shallow update';
        git(...local, '-c', 'submodule.' + sub + '.url=' + pathToFileURL(source).href,
          'submodule', 'update', '-q', '--init', '--remote', ...(shallow ? ['--depth', '1'] : []));
        assert.equal(git('-C', path.join(cwd, file), 'rev-parse', '--is-shallow-repository'), String(shallow));
      }
      assert.equal(git('-C', path.join(cwd, file), 'rev-parse', 'HEAD'), next);
      assert.doesNotMatch(run(['status']), /finish will stop/);
      assert.match(run(['finish']), /back for review/);
      assert.equal(git('rev-parse', subject.branch), subject.base);
      run(review, approve);
      run(['finish']);
      assert.equal(git('rev-parse', subject.branch + ':' + file), next);
    });
  }

  await scenario('finish checks for ignored submodule files created by a commit hook', x => {
    const { git, script, run, state, file } = x;
    addSubmodule(x);
    write(script, [{ write: { b: 'work' }, reply: { request_check } }]);
    run(build, spec);
    const { cwd, subject } = state();
    git('-C', cwd, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init');
    const hook = file('.git/hooks/post-commit');
    write(hook, '#!/bin/sh\necho work > modules/lib/generated.log\n');
    fs.chmodSync(hook, 0o755);
    assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*modules\/lib/);
    assert.equal(read(path.join(cwd, sub, 'generated.log')), 'work\n');
    assert.equal(git('rev-parse', subject.branch), subject.base);
    // Even without remote-tracking refs, the original commit is known to the base.
    fs.unlinkSync(hook);
    git('-C', path.join(cwd, sub), 'remote', 'remove', 'origin');
    fs.rmSync(path.join(cwd, sub), { recursive: true });
    fs.mkdirSync(path.join(cwd, sub));
    run(['finish', '--unreviewed']);
    assert.ok(!fs.existsSync(cwd));
  });

  await scenario('a nested repository with a commit blocks finish', ({ run, state, script, calls }) => {
    write(script, [{ linked: 'nested', reply: { request_check } }]);
    assert.match(run(build, spec), /finish will stop[^]*"nested"/);
    assert.doesNotMatch(calls()[0].prompt, /submodule folders/);
    assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*"nested"/);
    assert.equal(read(path.join(state().cwd, 'nested/a')), 'original\n');
  });

  for (const staged of [false, true]) {
    await scenario('moving a nested .git out leaves the files for review, staged=' + staged, ({ dir, file, git, script, run, state }) => {
      const hook = file('.git/hooks/post-checkout');
      write(hook, '#!/bin/sh\nset -e\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\ngit init -q web\n'
        + 'echo app > web/app\ngit -C web add app\ngit -C web commit -qm app\n');
      fs.chmodSync(hook, 0o755);
      write(script, [{ stage: staged ? ['web'] : undefined, reply: { request_check } }]);
      assert.match(run(build, spec), /finish will stop[^]*"web"/);
      fs.unlinkSync(hook);
      const { cwd, subject } = state();
      fs.renameSync(path.join(cwd, 'web/.git'), path.join(dir, 'history'));
      if (staged) {
        assert.match(run(['status']), /finish will stop[^]*"web\/app"/);
        assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*web\/app/);
        git('-C', cwd, 'restore', '--staged', '--', 'web');
        assert.equal(git('-C', cwd, 'ls-files', '--stage', '--', 'web'), '');
      }
      for (const out of [run(['status']), run(review, approve)]) assert.doesNotMatch(out, /finish will stop/);
      assert.match(run(['finish']), /back for review/);
      run(review, approve);
      run(['finish']);
      assert.equal(git('show', subject.branch + ':web/app'), 'app');
    });
  }

  await scenario('a tracked folder with its own repository keeps its history', x => {
    const { run, git, state, script, file } = x;
    const source = addSubmodule(x);
    write(file('nested/a'), 'tracked');
    git('add', 'nested');
    git('commit', '-qm', 'tracked folder');
    write(script, [{ reply: { request_check } }]);
    run(build, spec);
    const { cwd } = state();
    const nested = path.join(cwd, 'nested');
    git('-C', nested, 'init', '-q');
    git('-C', nested, 'add', '.');
    git('-C', nested, 'commit', '-qm', 'local history');
    // Even a clean copy of the exact submodule commit can hold local branches.
    fs.cpSync(source, path.join(cwd, sub), { recursive: true });
    git('-C', path.join(cwd, sub), 'branch', 'local');
    for (const out of [run(['status']), run(['finish', '--unreviewed'], '', 2)]) {
      assert.match(out, /finish (?:will stop|stopped)[^]*"nested"/);
      assert.match(out, /"modules\/lib"/);
    }
    assert.equal(git('-C', nested, 'log', '-1', '--format=%s'), 'local history');
    assert.equal(git('-C', path.join(cwd, sub), 'rev-parse', 'local'), git('-C', source, 'rev-parse', 'HEAD'));
  });

  await scenario('a broken submodule pointer can be repaired without losing the answer', x => {
    const { run, script, calls, state, git } = x;
    addSubmodule(x);
    write(script, [{ write: { [sub + '/.git']: 'gitdir: ../missing\n' }, reply: { request_check, summary: 'first answer' } }]);
    // Git words this error differently from version to version, but always names the folder.
    assert.match(run(build, spec, 1), /Git cannot read the worktree: [^]*modules\/lib[^]*answer is saved/);
    fs.unlinkSync(path.join(state().cwd, sub, '.git'));
    assert.match(run(['retry']), /first answer/);
    assert.equal(calls().length, 1);
    // A valid pointer to the owner's clean checkout must not vouch for the files here.
    const dir = path.join(state().cwd, sub);
    write(path.join(dir, '.git'), 'gitdir: ' + git('-C', sub, 'rev-parse', '--absolute-git-dir') + '\n');
    write(path.join(dir, 'notes'), 'delegate');
    assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*modules\/lib/);
    assert.equal(read(path.join(dir, 'notes')), 'delegate');
  });

  for (const fresh of [false, true]) {
    await scenario('retry after a nested repository without a commit, fresh=' + fresh, ({ dir, git, script, run, calls, state }) => {
      const empty = path.join(dir, 'empty');
      git('init', '-q', empty);
      const command = 'node --test';
      write(script, [
        { write: { 'nested/.git': 'gitdir: ' + path.join(empty, '.git') + '\n', 'nested/b': 'work' }, commands: [{ command }],
          reply: { request_check, summary: 'first answer', checks: [{ command, outcome: 'passed', note: '' }], gaps: [] } },
        { reply: { request_check, summary: 'new answer' } },
      ]);
      const failure = run(build, spec, 1);
      for (const out of [failure, run(['status'])]) assert.match(out, /nested[^]*answer is saved[^]*retry/);
      assert.equal(state().round, 0);
      assert.equal(calls().length, 1);
      if (!fresh) assert.match(run(['retry'], '', 1), /answer is saved/);
      fs.unlinkSync(path.join(state().cwd, 'nested/.git'));
      const out = run(fresh ? ['retry', '--fresh'] : ['retry']);
      assert.match(out, fresh ? /new answer/ : /first answer/);
      assert.equal(calls().length, fresh ? 2 : 1);
      const [round] = state().rounds;
      assert.equal(round.threadId, calls().at(-1).threadId);
      assert.ok(round.usage.input_tokens > 0);
      if (!fresh) assert.equal(round.verification.checks[0].confirmation, 'confirmed');
      assert.equal(git('show', round.snapshot.tree + ':nested/b'), 'work');
    });
  }

  for (const history of ['unborn', 'newer', 'older']) {
    await scenario('merge protects ignored paths from the base, history=' + history, ({ git, env, file, script, run }) => {
      const root = git('rev-parse', 'HEAD'), without = git('write-tree');
      write(file('private'), 'base');
      git('add', 'private');
      const withFile = git('write-tree');
      git('rm', '--cached', 'private');
      let base;
      if (history === 'unborn') {
        base = git('commit-tree', withFile, '-p', root, '-m', 'base');
        git('update-ref', '-d', 'refs/heads/main');
        git('read-tree', '--empty');
      } else {
        // Two independent merges of the same parents resolve the path differently.
        env.GIT_COMMITTER_DATE = history === 'newer' ? '2024-01-03T00:00Z' : '2024-01-01T00:00Z';
        const left = git('commit-tree', withFile, '-p', root, '-m', 'left');
        env.GIT_COMMITTER_DATE = '2024-01-02T00:00Z';
        const right = git('commit-tree', without, '-p', root, '-m', 'right');
        delete env.GIT_COMMITTER_DATE;
        base = git('commit-tree', withFile, '-p', left, '-p', right, '-m', 'base');
        git('update-ref', 'refs/heads/main', git('commit-tree', without, '-p', right, '-p', left, '-m', 'owner'));
        assert.deepEqual(new Set(git('merge-base', '--all', 'HEAD', base).split('\n')), new Set([left, right]));
      }
      write(file('.gitignore'), '/private\n');
      write(file('private'), 'owner');
      write(script, [{ write: { b: 'work' }, reply: { request_check } }]);
      assert.match(run([...build, '--base', base], spec), /finish will stop\. The base already has these paths[^]*"private"/);
      assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*"private".*The delegate must not remove them/);
      assert.equal(read(file('private')), 'owner');
    });
  }

  await scenario('merge protects untracked paths in a sparse checkout only', ({ git, file, script, run }) => {
    write(file('outside/local'), 'owner');
    write(script, [{ write: { 'outside/local': 'work' }, reply: { request_check } }]);
    run(build, spec);
    git('sparse-checkout', 'init', '--cone');
    git('sparse-checkout', 'set', 'src');
    assert.match(run(['status']), /finish will stop[^]*untracked files[^]*"outside\/local"/);
    assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*untracked files.*"outside\/local"/);
    git('sparse-checkout', 'disable');
    assert.doesNotMatch(run(['status']), /finish will stop/);
    run(['finish', '--unreviewed']);
    assert.equal(read(file('outside/local')), 'owner');
  });

  await scenario('merge treats brackets literally beside a tracked match', ({ file, git, run, script }) => {
    write(file('data/i.json'), 'tracked');
    git('add', 'data/i.json');
    git('commit', '-qm', 'tracked');
    write(file('.gitignore'), '/data/*.json\n');
    write(file('data/[id].json'), 'owner');
    write(script, [{ write: { 'data/[id].json': 'work' }, reply: { request_check } }]);
    assert.match(run(build, spec), /finish will stop[^]*"data\/\[id\]\.json"/);
    assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*"data\/\[id\]\.json"/);
  });

  await scenario('merge names a link in place of a parent folder', ({ file, dir, run, script }) => {
    write(file('.gitignore'), '/parent\n');
    fs.symlinkSync(dir, file('parent'));
    write(script, [{ write: { 'parent/child': 'work' }, reply: { request_check } }]);
    for (const out of [run(build, spec), run(['finish', '--unreviewed'], '', 2)]) {
      assert.match(out, /"parent\/child" \(in the way: "parent"\)/);
    }
  });

  if (ignoresCase) {
    await scenario('merge recognises the spelling on a case-insensitive disk', ({ file, script, run }) => {
      write(file('.gitignore'), '*.local\n');
      write(file('Data/notes.local'), 'owner');
      write(script, [{ write: { data: 'work' }, reply: { request_check } }]);
      assert.match(run(build, spec), /finish will stop[^]*"data"/);
      assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*"data"/);
    });
  }

  await scenario('a missing linked checkout can be put back before finish', ({ dir, git, run, state, script }) => {
    const linked = path.join(dir, 'linked');
    git('worktree', 'add', '-q', '--detach', linked);
    write(script, [{ write: { b: 'work' }, reply: { request_check } }]);
    run(build, spec, 0, linked);
    const { id } = state();
    run([...review, '--session', id], approve);
    git('worktree', 'remove', linked);
    for (const command of ['finish', 'status', 'discard']) {
      const out = run([command, '--session', id], '', 2);
      assert.ok(out.includes(linked), out);
      assert.match(out, /no longer exists.*git worktree add/);
    }
    git('worktree', 'add', '-q', '--detach', linked);
    run(['finish', '--session', id]);
    assert.equal(state().phase, 'finished');
  });

  await scenario('printed merge quotes dollars, quotes and backticks for sh', ({ repo, dir, run, script }) => {
    const special = path.join(dir, "repo $HOME ' `:`");
    fs.renameSync(repo, special);
    write(script, [{ write: { b: 'work' }, reply: { request_check } }]);
    run(build, spec, 0, special);
    merge(run(['finish', '--unreviewed'], '', 0, special));
    assert.equal(read(path.join(special, 'b')), 'work');
  });

  await scenario('staging advice restores eleven staged deletions after renames are undone on disk', ({ file, script, run, git, state }) => {
    const names = Array.from({ length: 11 }, (_, i) => 'path-' + i);
    for (const name of names) write(file(name), name);
    git('add', ...names);
    git('commit', '-qm', 'paths');
    fs.mkdirSync(file('moved'));
    git('mv', ...names, 'moved');
    for (const name of names) fs.renameSync(file('moved/' + name), file(name));
    write(script, [{ reply: approve }]);
    run(code);
    const command = run(['verify'], '', 1).match(/^git -C .* add .*$/m)[0];
    execFileSync('sh', ['-c', command]);
    assert.equal(git('write-tree'), state().approval.tree);
    assert.match(command, / add -A$/);
    run(['verify']);
  });

  for (const conflict of ['base', 'mixed', 'edited']) {
    await scenario('merge separates paths from the base and the delegate, conflict=' + conflict, ({ dir, file, git, run, script }) => {
      const feature = path.join(dir, 'feature');
      git('worktree', 'add', '-q', '-b', 'feature', feature);
      write(path.join(feature, 'config/local.json'), 'feature');
      git('-C', feature, 'add', '.');
      git('-C', feature, 'commit', '-qm', 'config on feature');
      write(file('.gitignore'), '/config/\n');
      write(file('config/local.json'), 'owner');
      if (conflict === 'mixed') write(file('config/added.json'), 'other');
      const edits = conflict === 'edited' ? { 'config/local.json': 'changed' } : { 'config/added.json': 'delegate' };
      write(script, [{ write: { b: 'work', ...edits }, reply: { request_check } }]);
      for (const out of [run([...build, '--base', 'feature'], spec), run(['status']), run(['finish', '--unreviewed'], '', 2)]) {
        assert.match(out, /The base already has these paths[^]*"config\/local.json"[^]*The delegate must not remove them/);
        if (conflict === 'mixed') {
          assert.match(out, /The branch adds or changes these paths[^]*"config\/added.json"[^]*Have the delegate leave the paths out/);
        } else assert.doesNotMatch(out, /Have the delegate leave the paths out/);
      }
      assert.equal(read(file('config/local.json')), 'owner');
      assert.equal(git('show', 'feature:config/local.json'), 'feature');
    });
  }

  for (const unborn of [false, true]) {
    await scenario('merge checks a build on unrelated history, unborn=' + unborn, ({ file, git, run, script }) => {
      const base = git('rev-parse', 'HEAD');
      if (unborn) git('update-ref', '-d', 'refs/heads/main');
      else git('update-ref', 'refs/heads/main', git('commit-tree', 'HEAD^{tree}', '-m', 'independent root'));
      write(file('.gitignore'), '/local.txt\n');
      write(file('local.txt'), 'owner');
      write(script, [{ write: { 'local.txt': 'delegate' }, reply: { request_check } }]);
      assert.match(run([...build, '--base', base], spec), /finish will stop\. The branch adds or changes/);
      assert.match(run(['finish', '--unreviewed'], '', 2), /finish stopped.*"local.txt"/);
      fs.renameSync(file('local.txt'), file('saved'));
      assert.match(run(['finish', '--unreviewed']), /merge --no-overwrite-ignore/);
      assert.equal(read(file('saved')), 'owner');
    });
  }

  await scenario('merge lists only ten conflicting paths in summaries and finish', ({ file, run, script }) => {
    write(file('.gitignore'), '/dist/\n');
    const files = {};
    for (let i = 0; i < 13; i++) {
      const name = 'dist/file-' + String(i).padStart(2, '0');
      write(file(name), 'owner');
      files[name] = 'delegate';
    }
    write(script, [{ write: files, reply: { request_check } }]);
    for (const out of [run(build, spec), run(['status']), run(['finish', '--unreviewed'], '', 2)]) {
      const list = out.split('your checkout has ignored files there:')[1].split('Git would replace them')[0];
      assert.equal(list.match(/"dist\/file-/g).length, 10);
      assert.match(list, /"dist\/file-09" and 3 more/);
    }
  });

  await scenario('merge protects an ignored file the owner stopped tracking', ({ file, git, run, script }) => {
    write(file('local.txt'), 'owner');
    git('add', 'local.txt');
    git('commit', '-qm', 'tracked');
    write(script, [{ write: { 'local.txt': 'delegate' }, reply: { request_check } }]);
    run(build, spec);
    git('rm', '--cached', 'local.txt');
    git('commit', '-qm', 'untracked');
    write(file('.git/info/exclude'), '/local.txt\n');
    const summary = run(review, approve);
    assert.match(summary, /finish will stop\. The base already has these paths[^]*"local.txt"[^]*must not remove/);
    assert.doesNotMatch(summary, /Have the delegate leave/);
    assert.match(run(['finish'], '', 2), /finish stopped.*"local.txt"/);
    assert.equal(read(file('local.txt')), 'owner');
  });

  await scenario('merge does not ask check-ignore about files inside an indexed submodule', ({ file, git, run, script }) => {
    git('update-index', '--add', '--cacheinfo', '160000,' + git('rev-parse', 'HEAD') + ',sub');
    write(file('sub/b'), 'owner');
    write(script, [{ write: { 'sub/b': 'work', '.gitignore': '*.tmp\n', 'notes.tmp': 'notes' }, reply: { request_check } }]);
    for (const out of [run(build, spec), run(['finish', '--unreviewed'])]) {
      assert.doesNotMatch(out, /Could not check|is in submodule/);
      assert.match(out, /notes.tmp/);
    }
    assert.equal(read(file('sub/b')), 'owner');
  });

  await scenario('finish keeps large application data and counts every file in oversized output', ({ run, state, states, script }) => {
    write(script, [{ write: { '.gitignore': 'log/\ntmp/\nstorage/\nbin/\n', Makefile: '', Gemfile: '', 'composer.json': '{}',
      'log/history': 'l', 'tmp/orders.csv': 'o', 'storage/app/private': 's', 'bin/app': 'x', 'bin/deploy.sh': 'deploy' },
      reply: { request_check } }]);
    run(build, spec);
    const large = 12 * 1024 * 1024;
    const data = ['log/history', 'tmp/orders.csv', 'storage/app/private'];
    for (const name of [...data, 'bin/app']) fs.truncateSync(path.join(state().cwd, name), large);
    const summary = run(['status']);
    assert.match(instructions(summary), /finish deletes a folder it does not keep\. If the work needs a file from it, have the delegate move that file out first\./);
    assert.doesNotMatch(instructions(summary), /bin\//);
    const finish = run(['finish', '--unreviewed']);
    for (const out of [summary, finish, run(['report'])]) {
      assert.match(out, /Not kept because of its size: "bin\/" \(2 files, 12 MB\)\./);
      assert.doesNotMatch(out, /can be rebuilt/);
      if (out !== summary) assert.doesNotMatch(out, /have the delegate move/);
    }
    const saved = path.join(path.dirname(states()[0]), 'ignored');
    for (const name of data) assert.equal(fs.statSync(path.join(saved, name)).size, large);
    assert.ok(!fs.existsSync(path.join(saved, 'bin')));
  });

  await scenario('finish skips the Rails cache while keeping other tmp files', ({ run, states, script }) => {
    write(script, [{ reply: { request_check }, write: {
      '.gitignore': '/tmp/*\n!/tmp/.keep\n', 'tmp/.keep': '', 'tmp/orders.csv': 'owner', 'tmp/cache/assets/app': 'cache',
    } }]);
    run(build, spec);
    const out = run(['finish', '--unreviewed']);
    assert.match(out, /tmp\/orders\.csv/);
    assert.doesNotMatch(out, /tmp\/cache/);
    const tmp = path.join(path.dirname(states()[0]), 'ignored/tmp');
    assert.equal(read(path.join(tmp, 'orders.csv')), 'owner');
    assert.ok(!fs.existsSync(path.join(tmp, 'cache')));
  });

  await scenario('finish checks smaller ignored entries first and names the unread remainder', ({ script, run, state }) => {
    write(script, [{ reply: { request_check }, write: { '.gitignore': 'big/\nz.*\n', 'z.env': 'secret', 'z.txt': 'work' } }]);
    run(build, spec);
    const folder = path.join(state().cwd, 'big');
    for (let n = 0; n < 2001; n++) write(path.join(folder, 'file-' + n), 'x');
    for (const out of [run(['status']), run(['finish', '--unreviewed'])]) {
      assert.match(out, /"big\/" \(2001 files\) \(not checked\)/);
      assert.match(out, /"z.env" \(possible secret\)/);
      assert.doesNotMatch(out, /"z.txt" \(/);
    }
  });

  for (const [mode, pattern] of [[0o555, 'private/'], [0o644, '*.tmp']]) {
    await scenario('finish saves ignored work in a directory with mode ' + mode.toString(8), ({ run, state, states, script }) => {
      write(script, [{ reply: { request_check }, write: { '.gitignore': pattern + '\n', 'private/item.tmp': 'value' } }]);
      run(build, spec);
      const dir = path.join(state().cwd, 'private');
      const saved = path.join(path.dirname(states()[0]), 'ignored/private');
      fs.chmodSync(dir, mode);
      try {
        assert.match(run(['finish', '--unreviewed']), /Kept in /);
        assert.equal(read(path.join(saved, 'item.tmp')), 'value');
      } finally {
        for (const folder of [dir, saved]) if (fs.existsSync(folder)) fs.chmodSync(folder, 0o700);
      }
    });
  }

  await scenario('staging advice updates all eleven fixes with one command', ({ file, run, git, script }) => {
    const names = Array.from({ length: 11 }, (_, i) => 'path-' + String(i).padStart(2, '0'));
    for (const name of names) write(file(name), 'before');
    git('add', '-A');
    write(script, [{ reply: revise }, { reply: closed }]);
    run(code);
    for (const name of names) write(file(name), 'fixed');
    run(answer, fixed);
    const out = run(['verify'], '', 1);
    const command = out.match(/^git -C .* add -A$/m)[0];
    assert.match(run(['status']), /index still contains unapproved changes: .*"path-09" and 1 more/);
    assert.match(out, /If the owner staged only part of the changes, ask first/);
    execFileSync('sh', ['-c', command]);
    run(['verify']);
    for (const name of names) assert.equal(git('show', ':' + name), 'fixed');
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await safeguardTests(async (name, fn) => { await fn(); console.log('ok - ' + name); });
}
