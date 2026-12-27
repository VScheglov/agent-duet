// The plugin was codex-duet until 0.13.0 and agent-duet until 0.25.0. Exercise both older names
// through the CLI with disposable state roots and fake engines only.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertRunnerCommands } from './answers.mjs';
import { olderPlugin } from './older-plugin.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TWICE = path.join(HERE, '..', 'scripts', 'difftwice.mjs');
const PREFIXES = ['DIFFTWICE', 'AGENT_DUET', 'CODEX_DUET']; // newest first
const OLDER = ['agent-duet', 'codex-duet'];
const matching = { status: 'matches', notes: 'Implemented as requested.' };
const spec = "# fix(core)!: preserve old builds\n\n## Owner's request\n> Keep existing sessions working.\n";
const reviewAnswer = { verdict: 'approve', summary: 'checked', issues: [], request_check: { status: 'no-brief', notes: 'No owner brief supplied.' }, checks: [], gaps: [] };

export async function compatibilityTests(test, parent) {
  const root = fs.mkdtempSync(path.join(parent, 'compatibility-'));
  // An owner's defaults must never choose a real engine or real state directory.
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:DIFFTWICE|AGENT_DUET|CODEX_DUET)_/.test(key)));
  const env = {
    ...cleanEnv, CODEX_HOME: path.join(root, 'codex'), CLAUDE_CODE_SESSION_ID: '',
    XDG_STATE_HOME: path.join(root, 'xdg-state'),
    DIFFTWICE_AGY_BIN: path.join(HERE, 'fake-agy.mjs'), DIFFTWICE_AGY_HOME: path.join(root, 'agy-home'),
    FAKE_AGY_SCRIPT: path.join(root, 'script.json'), FAKE_AGY_STATE: path.join(root, 'calls.json'),
    FAKE_CODEX_SCRIPT: path.join(root, 'script.json'), FAKE_CODEX_STATE: path.join(root, 'calls.json'),
    FIXTURE_DECISIONS: '{"1":"done"}',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  };
  const fakeEngine = path.join(HERE, 'fake-codex.mjs');
  const script = (steps) => {
    fs.writeFileSync(env.FAKE_CODEX_SCRIPT, JSON.stringify(steps));
    fs.rmSync(env.FAKE_CODEX_STATE, { force: true });
  };
  const run = (args, more, cwd = root, input = '') => {
    const r = spawnSync(process.execPath, [TWICE, ...args], { cwd, input, env: { ...env, ...more }, encoding: 'utf8', timeout: 20_000 });
    assertRunnerCommands(r.stdout);
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  const git = (args, cwd) => {
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const idOf = (out) => /difftwice (\d{8}-\d{6}-[0-9a-f]{4})/.exec(out)?.[1];
  const listState = (base, id) => {
    fs.mkdirSync(path.join(base, id), { recursive: true });
    fs.writeFileSync(path.join(base, id, 'state.json'), JSON.stringify({ id, kind: 'plan', round: 1, maxRounds: 10, phase: 'done', cwd: root, updatedAt: '2026-11-14' }));
  };

  // Every setting under one prefix, with junk under each older one.
  const settings = (values, chosen, junk) => Object.fromEntries(PREFIXES.flatMap((prefix, i) => i < chosen ? []
    : Object.entries(values).map(([key, value]) => [`${prefix}_${key}`, i === chosen ? value : key === 'HOME' ? path.join(root, 'unused-home') : junk])));

  await test('rename: settings under each older name still work, and the newest name that is set wins', () => {
    for (const [chosen, prefix] of PREFIXES.entries()) {
      const home = path.join(root, `env-${prefix}`);
      const values = { HOME: home, LANGUAGE: 'ru', ENGINE: 'codex', CODEX_BIN: fakeEngine, POLICY: path.join(HERE, 'fixture-policy.mjs'), MODEL: 'fixture-model', EFFORT: 'high', SANDBOX: 'read-only', TIMEOUT_MIN: '2', TIMEOUT_MS: '20000', KILL_GRACE_MS: '100', MAX_PARALLEL: '1', QUEUE_POLL_MS: '10' };
      script([{ reply: reviewAnswer }]);
      const r = run(['start', '--kind', 'plan', '--subject', '-'], settings(values, chosen, 'invalid'), root, '# Plan');
      assert.equal(r.code, 0, r.err);
      const st = JSON.parse(fs.readFileSync(path.join(home, idOf(r.out), 'state.json'), 'utf8'));
      assert.deepEqual([st.engine, st.codex.model, st.codex.effort, st.codex.sandbox, st.codex.timeoutMin], ['codex', 'fixture-model', 'high', 'read-only', 2], prefix);
      assert.equal(st.language, 'ru', prefix);
      assert.equal(st.phase, 'done', 'the selected policy ran');
      assert.equal(fs.existsSync(path.join(root, 'unused-home')), false);
    }
  });

  await test('rename: agy binary and settings support every prefix, with the newest value winning', () => {
    for (const [chosen, prefix] of PREFIXES.entries()) {
      const home = path.join(root, `agy-${prefix}`);
      const agyHome = path.join(home, 'agy-settings');
      fs.mkdirSync(agyHome, { recursive: true });
      fs.writeFileSync(path.join(agyHome, 'settings.json'), '{"model":"gemini-4-carbon-high"}');
      const values = { HOME: home, ENGINE: 'agy', AGY_BIN: path.join(HERE, 'fake-agy.mjs'), AGY_HOME: agyHome };
      const more = settings(values, chosen, path.join(root, 'invalid-agy'));
      // The shared environment sets the newest agy names. Only a fixture for an older prefix drops them.
      if (chosen) Object.assign(more, { DIFFTWICE_AGY_HOME: undefined, DIFFTWICE_AGY_BIN: undefined });
      script([{ reply: reviewAnswer }]);
      const r = run(['start', '--kind', 'plan', '--subject', '-'], { ...more, FAKE_AGY_SCRIPT: env.FAKE_CODEX_SCRIPT, FAKE_AGY_STATE: env.FAKE_CODEX_STATE }, root, '# Plan');
      assert.equal(r.code, 0, r.err);
      const st = JSON.parse(fs.readFileSync(path.join(home, idOf(r.out), 'state.json'), 'utf8'));
      assert.equal(st.engine, 'agy');
      assert.equal(st.rounds[0].codexModel.model, 'gemini-4-carbon-high');
      assert.ok(fs.existsSync(path.join(agyHome, 'conversations', `${st.codex.threadId}.db`)));
    }
  });

  await test('rename: empty new settings clear older defaults, while older timeout and grace values still apply', () => {
    const more = {
      DIFFTWICE_HOME: path.join(root, 'empty-values'), DIFFTWICE_CODEX_BIN: fakeEngine,
      AGENT_DUET_MODEL: 'invalid model', CODEX_DUET_EFFORT: 'invalid effort',
      DIFFTWICE_MODEL: '', DIFFTWICE_EFFORT: '',
      AGENT_DUET_ENGINE: 'agy', CODEX_DUET_SANDBOX: 'read-only',
      DIFFTWICE_ENGINE: '', DIFFTWICE_SANDBOX: '',
    };
    script([{ reply: reviewAnswer }]);
    const cleared = run(['start', '--kind', 'plan', '--subject', '-'], more, root, '# Plan');
    assert.equal(cleared.code, 0, cleared.err);
    const st = JSON.parse(fs.readFileSync(path.join(more.DIFFTWICE_HOME, idOf(cleared.out), 'state.json'), 'utf8'));
    assert.deepEqual([st.codex.model, st.codex.effort], [null, null]);
    assert.deepEqual([st.engine, st.codex.sandbox], ['codex', 'inherit']);
    for (const [chosen, prefix] of PREFIXES.entries()) {
      script([{ hang: true, ignoreTerm: true }]);
      const slow = Object.fromEntries(PREFIXES.slice(chosen + 1).flatMap((older) => [[`${older}_TIMEOUT_MS`, '20000'], [`${older}_KILL_GRACE_MS`, '10000']]));
      const timing = { ...more, DIFFTWICE_HOME: path.join(root, `timeout-${prefix}`), ...slow, [`${prefix}_TIMEOUT_MS`]: '250', [`${prefix}_KILL_GRACE_MS`]: '100' };
      const began = Date.now();
      const r = run(['start', '--kind', 'plan', '--subject', '-'], timing, root, '# Plan');
      assert.equal(r.code, 1, r.err);
      assert.match(r.err, /did not finish within 250 ms/);
      assert.ok(Date.now() - began < 4000, 'the chosen timeout and kill grace must stop a stubborn fake promptly');
    }
  });

  await test('rename: sessions saved under an older name stay in their folder, and new ones join them', () => {
    for (const name of OLDER) {
      const xdg = path.join(root, `stays-${name}`);
      listState(path.join(xdg, name), 'saved-earlier');
      const more = { XDG_STATE_HOME: xdg, DIFFTWICE_CODEX_BIN: fakeEngine };
      assert.match(run(['list', '--all'], more).out, /saved-earlier/);
      script([{ reply: reviewAnswer }]);
      const started = run(['start', '--kind', 'plan', '--subject', '-'], more, root, '# Plan');
      assert.equal(started.code, 0, started.err);
      assert.ok(fs.existsSync(path.join(xdg, name, idOf(started.out), 'state.json')));
      assert.deepEqual(fs.readdirSync(xdg), [name], 'no second folder and no link');
    }
  });

  await test('rename: a fresh installation uses only the new name, and the newest folder wins', () => {
    const fresh = path.join(root, 'fresh');
    fs.mkdirSync(fresh);
    script([{ reply: reviewAnswer }]);
    const started = run(['start', '--kind', 'plan', '--subject', '-'], { XDG_STATE_HOME: fresh, DIFFTWICE_CODEX_BIN: fakeEngine }, root, '# Plan');
    assert.equal(started.code, 0, started.err);
    assert.deepEqual(fs.readdirSync(fresh), ['difftwice']);

    const xdg = path.join(root, 'all-three');
    for (const name of ['difftwice', ...OLDER]) listState(path.join(xdg, name), `in-${name}`);
    for (const name of ['difftwice', ...OLDER]) {
      const listed = run(['list', '--all'], { XDG_STATE_HOME: xdg });
      assert.equal(listed.code, 0, listed.err);
      assert.deepEqual([...listed.out.matchAll(/in-[a-z-]+/g)].map(String), [`in-${name}`]);
      fs.rmSync(path.join(xdg, name), { recursive: true });
    }
  });

  await test('rename: the link that 0.13.0 to 0.24.1 left for codex-duet keeps working', () => {
    const xdg = path.join(root, 'linked');
    listState(path.join(xdg, 'agent-duet'), 'moved-once');
    fs.symlinkSync(path.join(xdg, 'agent-duet'), path.join(xdg, 'codex-duet'));
    assert.match(run(['list', '--all'], { XDG_STATE_HOME: xdg }).out, /moved-once/);
    assert.deepEqual(fs.readdirSync(xdg).sort(), OLDER);
    assert.equal(fs.lstatSync(path.join(xdg, 'codex-duet')).isSymbolicLink(), true);
    // A link that leads nowhere is not a folder with sessions.
    const dangling = path.join(root, 'dangling');
    fs.mkdirSync(dangling);
    fs.symlinkSync(path.join(root, 'absent-target'), path.join(dangling, 'agent-duet'));
    const listed = run(['list', '--all'], { XDG_STATE_HOME: dangling });
    assert.equal(listed.code, 0, listed.err);
    assert.equal(fs.existsSync(path.join(root, 'absent-target')), false);
  });

  await test('rename: builds started under the older name can still be finished and discarded', () => {
    const xdg = path.join(root, 'builds');
    const home = path.join(xdg, 'agent-duet');
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    fs.mkdirSync(home, { recursive: true });
    git(['init', '-q'], repo);
    fs.writeFileSync(path.join(repo, 'base.txt'), 'base\n');
    git(['add', '-A'], repo);
    git(['commit', '-qm', 'base'], repo);
    const more = { XDG_STATE_HOME: xdg, DIFFTWICE_CODEX_BIN: fakeEngine };
    const build = (branch, file) => {
      script([{ reply: { summary: 'implemented', responses: [], questions: [], request_check: matching }, write: { [file]: 'added\n' } }]);
      const started = run(['start', '--kind', 'build', '--subject', '-', '--branch', branch], more, repo, spec);
      assert.equal(started.code, 0, started.err);
      const id = idOf(started.out);
      const approved = run(['review', '--session', id, '--issues', '-'], more, repo, JSON.stringify({ verdict: 'approve', summary: 'approved', issues: [], request_check: matching }));
      assert.equal(approved.code, 0, approved.err);
      return { id, st: JSON.parse(fs.readFileSync(path.join(home, id, 'state.json'), 'utf8')) };
    };
    const refs = (where) => git(['for-each-ref', '--format=%(refname) %(objectname)', where], repo).split('\n').filter(Boolean);
    const kept = build('agent-duet/legacy', 'added.txt');
    const finishing = build('agent-duet/finish-legacy', 'finish.txt');
    // Earlier versions kept their snapshots under refs/agent-duet.
    const snapshots = refs('refs/difftwice/');
    assert.ok(snapshots.length);
    for (const line of snapshots) {
      const [name, object] = line.split(' ');
      git(['update-ref', name.replace('refs/difftwice/', 'refs/agent-duet/'), object], repo);
      git(['update-ref', '-d', name], repo);
    }
    assert.equal(git(['branch', '--show-current'], kept.st.cwd), 'agent-duet/legacy');
    for (const args of [['list', '--all'], ['status', '--session', kept.id], ['verify', '--session', kept.id]]) {
      const r = run(args, more);
      assert.equal(r.code, 0, r.err + r.out);
    }
    assert.equal(refs('refs/agent-duet/').length, snapshots.length, 'reading a session leaves its snapshots alone');
    const finished = run(['finish', '--session', finishing.id], more);
    assert.equal(finished.code, 0, finished.err);
    assert.equal(git(['log', '-1', '--format=%s', 'agent-duet/finish-legacy'], repo), 'fix(core)!: preserve old builds');
    assert.match(git(['log', '-1', '--format=%b', 'agent-duet/finish-legacy'], repo), /Implemented by Codex, reviewed by Claude/);
    const discarded = run(['discard', '--session', kept.id], more);
    assert.equal(discarded.code, 0, discarded.err);
    assert.equal(fs.existsSync(kept.st.subject.worktree), false);
    // The test root itself may be inside a directory named "worktree".
    const remaining = git(['worktree', 'list', '--porcelain'], repo).split('\n').filter(line => line.startsWith('worktree '));
    assert.deepEqual(remaining, [`worktree ${repo}`]);
    assert.equal(git(['branch', '--list', 'agent-duet/legacy'], repo), '');
    assert.deepEqual([...refs('refs/agent-duet/'), ...refs('refs/difftwice/')], [], 'finish and discard release the older snapshots');
  });

  await test('rename: a round of the older version that still runs is busy, can be stopped and is never taken over', async () => {
    const cache = path.join(root, 'cache', 'agent-duet');
    const current = path.join(cache, 'difftwice', '0.25.0');
    for (const name of ['scripts', 'prompts', 'schemas']) fs.cpSync(path.join(HERE, '..', name), path.join(current, name), { recursive: true });
    const layouts = {
      cached: [olderPlugin(path.join(cache, 'agent-duet', '0.24.1')), path.join(current, 'scripts', 'difftwice.mjs')],
      'same folder': [path.join(HERE, '..', 'scripts', 'duet.mjs'), TWICE],
    };
    for (const [layout, [older, runner]] of Object.entries(layouts)) for (const portable of ['', '1']) {
      const home = path.join(root, `live-${layout[0]}${portable}`);
      const more = { ...env, DIFFTWICE_HOME: home, DIFFTWICE_CODEX_BIN: fakeEngine, DIFFTWICE_KILL_GRACE_MS: '200', DIFFTWICE_TEST_PORTABLE: portable };
      const label = `${layout}${portable && ', the lock without O_EXLOCK'}`;
      script([{ hang: true, started: true }]);
      const child = spawn(process.execPath, [older, 'start', '--kind', 'plan', '--subject', '-'], { cwd: root, env: more, stdio: ['pipe', 'ignore', 'ignore'] });
      const ended = new Promise((resolve) => child.once('exit', resolve));
      try {
        child.stdin.end('# Plan\n');
        const states = () => (fs.existsSync(home) ? fs.readdirSync(home) : []).filter((name) => /^\d{8}-/.test(name))
          .map((name) => { try { return JSON.parse(fs.readFileSync(path.join(home, name, 'state.json'), 'utf8')); } catch { return {}; } });
        for (let i = 0; i < 100 && !(states()[0]?.phase === 'awaiting-codex' && fs.existsSync(env.FAKE_CODEX_STATE)); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
        const { id } = states()[0];
        const call = (command) => spawnSync(process.execPath, [runner, command, '--session', id], { cwd: root, env: more, encoding: 'utf8', timeout: 20_000 });
        assert.match(call('status').stdout, new RegExp(`round 1 is running since .* \\(pid ${child.pid}\\)`), label);
        for (const command of ['retry', 'discard']) {
          const refused = call(command);
          assert.equal(refused.status, 2, `${label}: ${refused.stdout}${refused.stderr}`);
          assert.match(refused.stderr, new RegExp(`is busy: .*pid ${child.pid}`), label);
        }
        assert.equal(child.exitCode, null, label);
        const stopped = call('stop');
        assert.equal(stopped.status, 0, `${label}: ${stopped.stderr}`);
        assert.match(stopped.stdout, /stopped round 1 on request/, label);
        assert.equal(await ended, 1, label);
        assert.equal(states()[0].pending.errorKind, 'stopped');
      } finally { child.kill('SIGKILL'); }
    }
  });

  await test('rename: commands printed under the old file name still run and answer with the new one', () => {
    const folder = path.join(root, 'linked plugin');
    fs.symlinkSync(path.join(HERE, '..'), folder);
    const older = path.join(folder, 'scripts', 'duet.mjs');
    assert.ok(fs.statSync(older).mode & 0o100, 'the shell can call it directly');
    const r = spawnSync(older, ['help'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.startsWith(`Usage: "${path.join(folder, 'scripts', 'difftwice.mjs')}" <command>`), r.stdout.slice(0, 200));
  });

  await test('rename: Claude Code moves an installed agent-duet or codex-duet to the current plugin', () => {
    const read = (name) => JSON.parse(fs.readFileSync(path.join(HERE, '..', '.claude-plugin', name), 'utf8'));
    const { plugins, renames } = read('marketplace.json');
    for (const old of ['agent-duet', 'codex-duet']) {
      let name = old;
      for (let step = 0; renames[name] && step < 5; step += 1) name = renames[name];
      assert.equal(name, read('plugin.json').name, old);
      assert.ok(plugins.some((plugin) => plugin.name === name));
    }
  });

  await test('rename: an explicit home and the home directory fallback are used as they are', () => {
    for (const prefix of PREFIXES) {
      const base = path.join(root, `explicit-${prefix}`);
      const home = path.join(base, 'codex-duet');
      listState(home, 'explicit');
      const r = run(['list', '--all'], { [`${prefix}_HOME`]: home, XDG_STATE_HOME: base });
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /explicit/);
      assert.deepEqual(fs.readdirSync(base), ['codex-duet']);
    }
    const fakeHome = path.join(root, 'fake-home');
    const base = path.join(fakeHome, '.local', 'state');
    listState(path.join(base, 'agent-duet'), 'home-fallback');
    // Exercise os.homedir() fallback without changing HOME for any process.
    const stub = path.join(root, 'homedir.mjs');
    fs.writeFileSync(stub, `import os from 'node:os'; os.homedir = () => ${JSON.stringify(fakeHome)};`);
    const r = run(['list', '--all'], { NODE_OPTIONS: '--import=' + pathToFileURL(stub).href, XDG_STATE_HOME: '' });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /home-fallback/);
    assert.deepEqual(fs.readdirSync(base), ['agent-duet']);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'difftwice-compat-')));
  try {
    await compatibilityTests(async (name, fn) => { await fn(); console.log(`ok - ${name}`); }, tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
