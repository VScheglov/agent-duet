// Where doctor sends a person next. tests/run.mjs checks the runner's answers, tests/mod.mjs the words in the pane.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TWICE = path.join(HERE, '..', 'scripts', 'difftwice.mjs');
const signedIn = JSON.stringify({ version: '0.179.0', config: {}, origins: {}, account: { type: 'chatgpt' }, requiresOpenaiAuth: true });

// Every folder a newcomer can be in when there is nothing to review yet.
function folders(root) {
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const made = {};
  const make = (name, files = {}, repository = true) => {
    const cwd = made[name] = path.join(root, name.replaceAll(' ', '-'));
    fs.mkdirSync(cwd, { recursive: true });
    if (repository) git(cwd, 'init', '-q', '-b', 'main');
    for (const [file, text] of Object.entries(files)) {
      if (text === null) fs.mkdirSync(path.join(cwd, file)); else fs.writeFileSync(path.join(cwd, file), text);
    }
    if (repository && Object.keys(files).length) { git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', 'base'); }
    return cwd;
  };
  make('clean with a readme', { 'README.md': '# Shop\n', 'README.ru.md': '# Магазин\n', 'a.js': '1\n' });
  make('clean without a readme', { 'a.js': '1\n' });
  const branch = make('commits on a branch', { 'README.md': '# Shop\n' });
  git(branch, 'switch', '-qc', 'topic');
  fs.writeFileSync(path.join(branch, 'b.js'), '2\n');
  git(branch, 'add', '-A'); git(branch, 'commit', '-qm', 'topic');
  git(make('a branch without changes', { 'readme.txt': 'Shop\n' }), 'switch', '-qc', 'topic');
  make('empty repository');
  make('outside Git', { 'README.rst': 'Shop\n' }, false);
  make('outside Git without a readme', { 'README': null, 'notes; rm -rf.md': 'x' }, false);
  make('empty folder', {}, false);
  // Installed for this folder alone, the plugin leaves Claude Code's own settings there. Git ignores that file.
  for (const name of ['empty repository after an install', 'outside Git after an install']) {
    const settings = path.join(make(name, {}, !name.startsWith('outside')), '.claude/settings.local.json');
    fs.mkdirSync(path.dirname(settings));
    fs.writeFileSync(settings, '{}\n');
  }
  fs.writeFileSync(path.join(made['empty repository after an install'], '.git/info/exclude'), '.claude/settings.local.json\n');
  make('a repository of Claude settings', { '.claude': null, '.claude/settings.json': '{}\n' });
  return made;
}

// folder → the base, the file and whether it is empty; then what each reader is told to run.
const expected = {
  'clean with a readme': { base: null, file: 'README.md', empty: false },
  'clean without a readme': { base: null, file: null, empty: false },
  'commits on a branch': { base: 'main', file: 'README.md', empty: false },
  'a branch without changes': { base: null, file: 'readme.txt', empty: false },
  'empty repository': { base: null, file: null, empty: true },
  'outside Git': { base: null, file: 'README.rst', empty: false },
  'outside Git without a readme': { base: null, file: null, empty: false },
  'empty folder': { base: null, file: null, empty: true },
  'empty repository after an install': { base: null, file: null, empty: true },
  'outside Git after an install': { base: null, file: null, empty: true },
  'a repository of Claude settings': { base: null, file: null, empty: false },
};

export async function doctorTests(test, { tmp, twice, scriptCodex, turn }) {
  const root = path.join(tmp, 'doctor-folders');
  const state = path.join(tmp, 'doctor-state');
  const home = path.join(tmp, 'doctor-codex');
  fs.mkdirSync(home, { recursive: true });
  const env = { DIFFTWICE_HOME: state, CODEX_HOME: home, FAKE_CODEX_SETUP: signedIn, FIXTURE_DECISIONS: '{"1":"done"}' };

  await test('doctor and start name a review that can begin in this folder, and it does begin', () => {
    const made = folders(root);
    for (const [name, values] of Object.entries(expected)) {
      const cwd = made[name];
      const { checks } = JSON.parse(twice(['doctor', '--json'], { cwd, env }).out);
      const directory = checks.find(c => c.id === 'directory');
      assert.deepEqual(directory.next, { key: 'review', values }, name);
      const said = twice(['doctor'], { cwd, env }).out.split('\n').find(line => /^warn (?:Git|No Git)/.test(line));
      const refused = twice(['start', '--kind', 'code'], { cwd, env });
      assert.equal(refused.code, 2, name);
      const inGit = !name.startsWith('outside') && name !== 'empty folder';
      assert.match(refused.err, inGit ? /nothing to review: Git shows no changes here\. / : /not inside a git repository/, name);
      for (const text of inGit ? [said, refused.err] : [said]) {
        assert.equal(text.includes('--base'), !!values.base, text);
        if (values.empty) assert.match(text, /This folder is empty\. In Claude Code, try \/difftwice demo\./);
        else assert.ok(text.includes(`--kind file --subject ${values.file ?? '<path>'}`) && text.includes(`/difftwice:run file ${values.file ?? '<path>'}`), text);
        if (values.base) assert.ok(text.includes(`/difftwice:run code --base ${values.base}`), text);
      }
      if (!inGit) assert.ok(refused.err.includes(`/difftwice:run file ${values.file ?? '<path>'}`), refused.err);
      if (inGit && values.file) {
        // From a folder inside the repository the README beside the project's root is not at hand.
        const below = path.join(cwd, 'src');
        fs.mkdirSync(below);
        const deeper = twice(['start', '--kind', 'code'], { cwd: below, env }).err;
        assert.ok(!deeper.includes(values.file), deeper);
        fs.rmdirSync(below);
      }
      // The advice as printed, run word for word.
      const ways = [values.base && ['--kind', 'code', '--base', values.base], values.file && ['--kind', 'file', '--subject', values.file]].filter(Boolean);
      for (const way of ways) {
        scriptCodex([turn('approve', [])]);
        const began = twice(['start', ...way], { cwd, env });
        assert.equal(began.code, 0, `${name}: ${way.join(' ')}\n${began.err}`);
      }
    }
  });

  await test('a signed-in Codex with its own defaults is ready before its first run, a chosen model is still questioned', () => {
    const cwd = path.join(root, 'clean-with-a-readme');
    const codex = (extra = {}) => JSON.parse(twice(['doctor', '--json'], { cwd, env: { ...env, ...extra } }).out).checks.find(c => c.id === 'codex');
    const fresh = codex();
    assert.deepEqual([fresh.status, fresh.next], ['ok', null]);
    assert.deepEqual([fresh.values.signedIn, fresh.values.cached, fresh.values.listed], [true, false, null]);
    assert.match(twice(['doctor'], { cwd, env }).out, /^ok Codex .*model default.*model not checked yet, signed in$/m);
    assert.doesNotMatch(twice(['doctor'], { cwd, env }).out, /cache/i);
    for (const extra of [{ DIFFTWICE_MODEL: 'gpt-7' }, { DIFFTWICE_EFFORT: 'high' }]) {
      assert.deepEqual([codex(extra).status, codex(extra).next.key], ['warn', 'cache'], JSON.stringify(extra));
    }
    const out = codex({ FAKE_CODEX_SETUP: JSON.stringify({ ...JSON.parse(signedIn), account: null }) });
    assert.deepEqual([out.status, out.next.key, out.values.signedIn], ['fail', 'login', false]);
    const silent = twice(['doctor'], { cwd, env: { ...env, FAKE_CODEX_SETUP: undefined } }).out;
    assert.match(silent, /^ok Codex .*model not checked yet$/m);
  });

  await test('without any engine the advice is printed once, with where to get either of them', () => {
    const cwd = path.join(root, 'clean-with-a-readme');
    const none = { ...env, DIFFTWICE_ENGINE: undefined, DIFFTWICE_CODEX_BIN: path.join(tmp, 'no-codex'), DIFFTWICE_AGY_BIN: path.join(tmp, 'no-agy') };
    const { out, code } = twice(['doctor'], { cwd, env: none });
    assert.equal(code, 1);
    assert.equal(out.match(/One is enough/g).length, 1, out);
    assert.match(out, /^fail Engine .*Install Codex \(https:\/\/github\.com\/openai\/codex\) or agy \(https:\/\/antigravity\.google\/docs\/getting-started\/\)\. .*Sign in/m);
    const { checks } = JSON.parse(twice(['doctor', '--json'], { cwd, env: none }).out);
    assert.deepEqual(['codex', 'agy', 'engine'].map(id => checks.find(c => c.id === id).next?.key ?? null), ['noEngine', null, 'noEngine']);
  });
}

export async function doctorPaneTests({ test, languageEngine, localeTables, tmp, baseEnv }) {
  const root = path.join(tmp, 'pane-doctor');
  const home = path.join(root, 'codex');
  fs.mkdirSync(home, { recursive: true });
  const made = folders(root);
  const spawn = (cwd, env = {}) => {
    const r = spawnSync(process.execPath, [TWICE, 'doctor', '--json'], { cwd, encoding: 'utf8',
      env: { ...baseEnv, DIFFTWICE_ENGINE: undefined, DIFFTWICE_HOME: path.join(root, 'state'), CODEX_HOME: home, FAKE_CODEX_SETUP: signedIn, ...env } });
    return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  // $.process.run as the host answers it: a program that cannot start rejects.
  const pane = async (language, answer, options = {}) => {
    const { engine } = await languageEngine({ language }, {}, undefined, { ...options,
      onProcess: argv => ['node', '/bin/sh'].includes(argv[0]) ? answer(argv) : undefined });
    const before = [engine.writes.length, engine.stored.size];
    const name = options.taken ? 'difftwice-pane' : 'difftwice';
    const { text } = await engine.command(name, 'doctor');
    assert.deepEqual([engine.writes.length, engine.stored.size], before, 'a check changes nothing');
    assert.ok(engine.procs.every(cmd => /^(?:node |\/bin\/sh -c if command -v node|mkdir |defaults |ps )/.test(cmd)), engine.procs.join('\n'));
    return text;
  };
  const refuse = message => { throw new Error(`difftwice: $.process.run(node) failed to start: ${message}`); };
  const shell = said => ({ exitCode: 0, stdout: `${said}\n`, stderr: '' });

  await test('doctor explains a missing or old Node.js, and only when that is certain', async () => {
    const absent = 'ENOENT: Executable not found in $PATH: "node"';
    // what `node … doctor`, the shell and `node --version` answer → what the person is told
    const cases = {
      'not in PATH': [() => refuse(absent), 'missing', () => refuse(absent), 'none'],
      'a vanished folder fails with ENOENT too': [() => refuse('ENOENT: no such file or directory, posix_spawn'), 'found', () => ({ exitCode: 0, stdout: 'v26.12.1\n' }), 'unknown'],
      'no permission to run it': [() => refuse('EACCES: permission denied'), 'found', () => refuse('EACCES: permission denied'), 'unknown'],
      'it takes too long': [() => refuse('aborted: still running after 30000ms'), 'found', () => refuse('aborted'), 'unknown'],
      'no shell to ask': [() => refuse(absent), null, () => refuse(absent), 'unknown'],
      'an old version breaks the script': [() => ({ exitCode: 1, stdout: '', stderr: 'SyntaxError' }), 'found', () => ({ exitCode: 0, stdout: 'v16.20.2\n' }), '16.20.2'],
      'an old version stops at once': [() => refuse('aborted'), 'found', () => ({ exitCode: 0, stdout: 'v20.19.0-pre\n' }), '20.19.0-pre'],
      'the script fails': [() => ({ exitCode: 1, stdout: '', stderr: 'secret' }), 'found', () => ({ exitCode: 0, stdout: 'v26.12.1\n' }), 'unknown'],
      'it ran, whatever the shell says': [() => ({ exitCode: 127, stdout: '', stderr: '' }), 'missing', () => refuse(absent), 'unknown'],
      'broken JSON': [() => ({ exitCode: 0, stdout: '{"checks":[', stderr: '' }), 'found', () => ({ exitCode: 0, stdout: 'v26.12.1\n' }), 'unknown'],
      'an odd version': [() => refuse('aborted'), 'found', () => ({ exitCode: 0, stdout: 'banana 16\n' }), 'unknown'],
    };
    for (const [language, locale] of Object.entries(localeTables)) for (const [name, [run, said, version, told]] of Object.entries(cases)) {
      const text = await pane(language, argv => argv[0] === '/bin/sh' ? said === null ? refuse('EPERM') : shell(said) : argv[1] === '--version' ? version() : run());
      const label = `${language}, ${name}: ${text}`;
      const runner = text.includes('scripts/difftwice.mjs');
      assert.doesNotMatch(text, /secret|undefined/, label);
      if (told === 'none') {
        assert.equal(text, `✗ ${locale.doctor.noNode}`, label);
        for (const part of ['node --version', '22', 'https://nodejs.org', 'PATH', '/difftwice doctor']) assert.ok(text.includes(part), label);
        assert.ok(!runner, 'a command that needs Node is no help here');
      } else if (told === 'unknown') {
        assert.ok(text.startsWith(locale.doctor.error) && text.endsWith('/scripts/difftwice.mjs" doctor') && !text.includes('nodejs.org'), label);
      } else {
        assert.ok(text.startsWith(`✗ Node ${told}`) && text.includes('https://nodejs.org') && !runner, label);
      }
    }
  });

  await test('with nothing uncommitted the pane gives whole commands for this folder, in each language', async () => {
    for (const [name, values] of Object.entries(expected)) {
      const response = spawn(made[name]);
      for (const language of Object.keys(localeTables)) {
        const text = await pane(language, () => response);
        const line = text.split('\n').find(row => /^⚠ .*(?:Git)/.test(row));
        const label = `${language}, ${name}: ${line}`;
        assert.doesNotMatch(text, /--kind|--subject/, label);
        assert.equal(line.includes('/difftwice:run code --base '), !!values.base, label);
        if (values.base) assert.ok(line.includes(`/difftwice:run code --base ${values.base}`), label);
        assert.equal(line.includes('/difftwice demo'), values.empty, label);
        if (!values.empty) assert.ok(line.includes(`/difftwice:run file ${values.file ?? '<path>'}`), label);
      }
    }
  });

  await test('doctor in the pane: a fresh Codex, a lone agy and no engine at all', async () => {
    const cwd = made['clean with a readme'];
    const missing = name => ({ [`DIFFTWICE_${name}_BIN`]: path.join(root, 'nowhere') });
    const fresh = spawn(cwd), silent = spawn(cwd, { FAKE_CODEX_SETUP: undefined }), agyOnly = spawn(cwd, missing('CODEX')), none = spawn(cwd, { ...missing('CODEX'), ...missing('AGY') });
    for (const [language, locale] of Object.entries(localeTables)) {
      const row = (text, start) => text.split('\n').find(line => line.slice(2).startsWith(start));
      const ready = await pane(language, () => fresh);
      // A row speaks for itself alone: a broken setting below can still refuse the start.
      assert.ok(row(ready, 'Codex').startsWith('✓') && row(ready, 'Codex').endsWith(`${locale.doctor.signedIn} · ${locale.doctor.unknown}`), ready);
      assert.ok(row(ready, 'agy').includes(locale.doctor.unchecked), 'an installed agy proves nothing about its account');
      const quiet = row(await pane(language, () => silent), 'Codex');
      assert.ok(!quiet.includes(locale.doctor.signedIn) && quiet.endsWith(locale.doctor.unknown), 'Codex said nothing about its account');

      const alone = await pane(language, () => agyOnly);
      assert.equal(alone.match(/\/difftwice:run code --engine agy/g).length, 1, alone);
      assert.ok(row(alone, 'Codex').startsWith('–'), alone);

      const nothing = await pane(language, () => none);
      for (const link of ['https://github.com/openai/codex', 'https://antigravity.google/docs/getting-started/']) assert.equal(nothing.split(link).length, 2, nothing);
      assert.equal(nothing.split(locale.doctorHints.noEngine).length, 2, 'said once');
      assert.ok(row(nothing, locale.doctor.engine).includes(locale.doctorHints.noEngine), nothing);
      assert.equal(nothing.split('\n').length, 10, 'each check keeps its row');
    }
  });

  await test('under another command name the hints follow it and the links stay whole', async () => {
    const response = spawn(made['empty folder'], { DIFFTWICE_CODEX_BIN: path.join(root, 'nowhere'), DIFFTWICE_AGY_BIN: path.join(root, 'nowhere') });
    for (const language of Object.keys(localeTables)) {
      const text = await pane(language, () => response, { taken: ['difftwice'] });
      assert.match(text, /\/difftwice-pane doctor/);
      assert.match(text, /\/difftwice-pane demo/);
      assert.match(text, /https:\/\/github\.com\/VScheglov\/difftwice\/blob\/main\/docs\/guide/);
      assert.doesNotMatch(text, /(?<!\w)\/difftwice (?:doctor|demo)/);
      const missing = await pane(language, argv => argv[0] === '/bin/sh' ? shell('missing') : refuse('ENOENT'), { taken: ['difftwice'] });
      assert.match(missing, /\/difftwice-pane doctor/);
    }
  });
}
