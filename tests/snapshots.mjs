import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './safeguards.mjs';

const code = ['start', '--kind', 'code'];
const build = ['start', '--kind', 'build', '--subject', '-'];
const review = ['review', '--issues', '-'];
const spec = "# Fixture\n\n## Owner's request\n> Change a.";
const request_check = { status: 'matches', notes: 'Checked' };
const approve = { verdict: 'approve', issues: [], request_check };
const write = (file, value) => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));

function hook(file, name, body) {
  const script = file('.git/hooks/' + name);
  fs.writeFileSync(script, '#!/bin/sh\nset -e\n' + body + '\n', { mode: 0o755 });
  return script;
}

function unchanged(...files) {
  const before = files.map(file => fs.readFileSync(file));
  return () => files.forEach((file, i) => assert.deepEqual(fs.readFileSync(file), before[i], file));
}

function notStored({ repo, env }, oid) {
  const r = spawnSync('git', ['cat-file', '-e', oid], { cwd: repo, env });
  assert.ok(r.status > 0, 'unexpected object ' + oid);
}

function finish({ git, run, state }) {
  const { cwd, subject, approval } = state();
  run(['finish']);
  assert.equal(state().phase, 'finished');
  assert.equal(git('rev-parse', subject.branch + '^{tree}'), approval.tree);
  assert.ok(!fs.existsSync(cwd));
}

export async function snapshotTests(test) {
  const scenario = (name, fn) => test(name, () => {
    const x = fixture();
    try { fn(x); } finally { fs.rmSync(x.dir, { recursive: true, force: true }); }
  });

  for (const mark of ['core.ignorestat', 'assume-unchanged', 'skip-worktree']) {
    const auto = mark === 'core.ignorestat';
    const flag = auto ? '' : 'git update-index --' + mark + ' a';
    for (const change of ['edit and addition', 'edit', 'delete', 'mode', 'after approval', 'pre-commit']) {
      await scenario(`build: ${mark}, ${change}`, x => {
        const { git, file, run, script, state } = x;
        if (auto) git('config', 'core.ignorestat', 'true');
        const late = change === 'after approval' || change === 'pre-commit';
        if (!late && (flag || change === 'mode')) hook(file, 'post-checkout', flag + (change === 'mode' ? '\nchmod +x a' : ''));
        const edits = {};
        if (change.startsWith('edit')) edits.a = 'new text\n';
        if (change === 'delete') edits.a = null;
        if (late || change === 'edit and addition') edits.b = 'added\n';
        write(script, [{ write: edits, reply: { request_check } }]);
        const ownerUnchanged = unchanged(file('.git/index'), file('.git/config'));
        run(build, spec);
        const { cwd, subject: { branch, base } } = state();
        const submitted = state().rounds[0].snapshot.tree;
        const tag = auto && git('-C', cwd, 'ls-files', '-v', 'a');
        if (change.startsWith('edit')) assert.equal(git('show', submitted + ':a'), 'new text');
        if (edits.b) assert.equal(git('show', submitted + ':b'), 'added');
        if (change === 'mode') assert.match(git('ls-tree', submitted, 'a'), /^100755 /);
        if (change === 'delete') {
          // A missing skip-worktree path is indistinguishable from a sparse omission.
          assert.equal(git('ls-tree', submitted, 'a'), mark === 'skip-worktree' ? git('ls-tree', base, 'a') : '');
        }
        run(review, approve);
        assert.equal(state().approval.tree, submitted);
        if (late) {
          let hookPath;
          if (change === 'pre-commit') {
            hookPath = hook(file, 'pre-commit', flag + '\necho late > a');
          } else {
            if (!auto) git('-C', cwd, 'update-index', '--' + mark, 'a');
            write(path.join(cwd, 'a'), 'late\n');
          }
          assert.match(run(['finish']), /back for review/);
          assert.equal(git('rev-parse', branch), base);
          assert.equal(state().phase, 'awaiting-review');
          assert.equal(fs.readFileSync(path.join(cwd, 'a'), 'utf8'), 'late\n');
          assert.equal(git('show', state().rounds.at(-1).snapshot.tree + ':a'), 'late');
          if (hookPath) fs.unlinkSync(hookPath);
          run(review, approve);
        }
        finish(x);
        if (auto) assert.equal(tag, 'H a', 'worktree add must not set assume-unchanged');
        ownerUnchanged();
      });
    }
  }

  await scenario('build: a rejected commit restores marks and staged contents for retry', x => {
    const { file, git, run, script, state } = x;
    hook(file, 'post-checkout', 'git update-index --assume-unchanged a');
    const reject = hook(file, 'pre-commit', 'exit 1');
    write(script, [{ write: { a: 'edited', b: 'added' }, stage: ['b'], reply: { request_check } }]);
    run(build, spec);
    run(review, approve);
    const { cwd, approval } = state();
    assert.equal(git('show', approval.tree + ':a'), 'edited');
    const restored = unchanged(git('-C', cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'index'));
    run(['finish'], '', 1);
    restored();
    fs.unlinkSync(reject);
    finish(x);
  });

  await scenario('build: an interrupted turn cannot hide edits behind skip-worktree for --as-is', x => {
    const { git, run, script, state } = x;
    write(script, [{ reply: { request_check } }, { write: { a: 'partial' }, turnFailed: 'offline' }]);
    run(build, spec);
    const { cwd } = state();
    git('-C', cwd, 'update-index', '--skip-worktree', 'a');
    const issue = { id: 'C1', status: 'open', severity: 'high', title: 'Change a' };
    run(review, { verdict: 'revise', issues: [issue], request_check }, 1);
    assert.doesNotMatch(run(['status']), /--as-is/);
    assert.match(run(['review', '--as-is'], '', 2), /differs from the last reviewed snapshot.*"a"/);
    notStored(x, git('-C', cwd, 'hash-object', 'a'));
  });

  for (const hiddenOnly of [false, true]) {
    await scenario('code: hidden edits stay local and are named ' + (hiddenOnly ? 'on refusal' : 'beside the verdict'), x => {
      const { git, run, file, calls, state, script } = x;
      if (hiddenOnly) git('restore', 'a');
      const names = ['local-only', 'private [1]', 'gone-local', 'sparse-absent', 'kept-local'];
      for (const name of names) write(file(name), 'tracked');
      git('--literal-pathspecs', 'add', '--', ...names);
      git('commit', '-qm', 'settings');
      git('update-index', '--assume-unchanged', 'local-only', 'gone-local', 'kept-local');
      git('update-index', '--skip-worktree', 'private [1]', 'sparse-absent');
      if (hiddenOnly) git('config', 'core.ignorestat', 'true');
      const ownerUnchanged = unchanged(file('.git/index'), file('.git/config'));
      write(file('local-only'), 'my hidden value');
      write(file('private [1]'), 'another hidden value');
      fs.unlinkSync(file('gone-local'));
      fs.unlinkSync(file('sparse-absent'));
      write(script, [{ reply: approve }]);
      const output = run(code, '', hiddenOnly ? 2 : 0);
      const messages = [output];
      if (hiddenOnly) {
        assert.match(output, /nothing to review/);
        for (const hint of ['--no-assume-unchanged', '--no-skip-worktree', 'core.ignorestat']) assert.ok(output.includes(hint), output);
        assert.equal(calls().length, 0);
      } else {
        messages.push(run(['status']), run(['report']), run(['verify']));
        const [{ prompt }] = calls();
        for (const name of names) assert.ok(!prompt.includes(name), name);
        assert.doesNotMatch(prompt, /hidden value/);
        assert.equal(git('diff', '--name-only', 'HEAD', state().approval.tree), 'a');
      }
      for (const text of messages) {
        if (!hiddenOnly) assert.match(text, /Git hides.*does not cover/i);
        for (const name of names.slice(0, 3)) assert.ok(text.includes(name), text);
        assert.doesNotMatch(text, /sparse-absent|kept-local|hidden value/);
      }
      for (const name of names.slice(0, 2)) notStored(x, git('hash-object', name));
      ownerUnchanged();
    });
  }

  await scenario('code: unchanged marks are silent and changed names are capped at ten', ({ file, git, run, script }) => {
    const names = Array.from({ length: 12 }, (_, i) => 'local-' + String(i).padStart(2, '0'));
    for (const name of names) write(file(name), 'stored');
    git('add', ...names);
    git('commit', '-qm', 'settings');
    git('update-index', '--assume-unchanged', ...names);
    fs.utimesSync(file(names[0]), 1, 1); // A stat change alone isn't a hidden edit.
    write(script, [{ reply: approve }, { reply: approve }]);
    for (const text of [run(code), run(['status']), run(['report']), run(['verify'])]) assert.doesNotMatch(text, /Git hides|local-\d\d/);
    for (const name of names) write(file(name), 'edited');
    const output = run(code);
    assert.equal(output.match(/local-\d\d/g)?.length, 10);
    assert.match(output, /and 2 more/);
  });

  await scenario('code: name a hidden change that appeared during the review', x => {
    const { git, file, run, calls, script } = x;
    write(file('local.cfg'), 'tracked');
    git('add', 'local.cfg');
    git('commit', '-qm', 'settings');
    git('update-index', '--assume-unchanged', 'local.cfg');
    write(script, [{ write: { 'local.cfg': 'local override' }, reply: approve }]);
    assert.match(run(code), /Git hides.*local\.cfg/);
    assert.doesNotMatch(calls()[0].prompt, /local\.cfg/);
    notStored(x, git('hash-object', 'local.cfg'));
  });

  await scenario('code: a failed hidden-file comparison preserves the diff and edits made during review', x => {
    const { git, file, run, calls, script } = x;
    write(file('private.cfg'), 'tracked');
    fs.utimesSync(file('private.cfg'), 10, 10); // Only the comparison should need the filter.
    git('add', 'private.cfg');
    git('commit', '-qm', 'settings');
    git('update-index', '--assume-unchanged', 'private.cfg');
    write(file('private.cfg'), 'private');
    write(file('.git/info/attributes'), 'private.cfg filter=reject\n');
    git('config', 'filter.reject.required', 'true');
    git('config', 'filter.reject.clean', 'exit 1');
    const issue = { id: 'C1', status: 'open', severity: 'high', title: 'Update a' };
    write(script, [
      { write: { a: 'during review\n' }, reply: { ...approve, verdict: 'revise', issues: [issue] } },
      { reply: { ...approve, issues: [{ ...issue, status: 'resolved' }] } },
    ]);
    assert.match(run(code), /Could not check for local changes hidden by Git/);
    run(['reply', '--responses', '-'], { responses: [{ id: 'C1', action: 'fixed', note: 'Updated.' }] });
    const [first, next] = calls();
    assert.match(first.prompt, /^\+submitted$/m);
    assert.match(next.prompt, /<changes_during_review>[^]*"path": "a"/);
    for (const { prompt } of [first, next]) assert.doesNotMatch(prompt, /private\.cfg/);
  });

  for (const index of ['--no-sparse-index', '--sparse-index']) {
    await scenario(`code: a tracked edit outside the sparse cone is reviewed before and after git status (${index})`, x => {
      const { git, file, run, calls, script } = x;
      fs.mkdirSync(file('lib'));
      write(file('lib/b.txt'), 'original\n');
      write(file('lib/omitted'), 'preserved\n');
      git('add', 'lib');
      git('commit', '-qm', 'library');
      git('sparse-checkout', 'set', '--cone', index, 'app');
      fs.mkdirSync(file('lib'), { recursive: true });
      write(file('lib/b.txt'), 'outside edit\n');
      write(script, [{ reply: approve }, { reply: approve }]);
      const submit = () => {
        const ownerUnchanged = unchanged(file('.git/index'));
        const output = run(code);
        ownerUnchanged();
        assert.doesNotMatch(output, /Git hides|Could not check for local changes/);
        const { prompt } = calls().at(-1);
        assert.match(prompt, /diff --git a\/lib\/b.txt b\/lib\/b.txt[^]*\n\+outside edit\n/);
        const tree = prompt.match(/Current state snapshot \(git tree object\): ([0-9a-f]+)/)[1];
        assert.equal(git('show', tree + ':lib/b.txt'), 'outside edit');
        assert.equal(git('show', tree + ':lib/omitted'), 'preserved');
        assert.ok(!fs.existsSync(file('lib/omitted')));
        return tree;
      };
      const before = submit();
      assert.match(git('status', '--short'), /M lib\/b\.txt/);
      assert.equal(submit(), before);
    });
  }

  await scenario('code: sparse secrets follow the version Git includes outside the cone', x => {
    const { git, file, run, calls, state, script } = x;
    fs.mkdirSync(file('lib'));
    write(file('lib/.envrc'), 'use flake\n');
    git('add', 'lib');
    git('commit', '-qm', 'settings');
    git('sparse-checkout', 'set', '--cone', 'app');
    fs.mkdirSync(file('lib'), { recursive: true });
    write(file('lib/.envrc'), 'export TOKEN=abc\n');
    write(script, [{ reply: approve }]);
    const ownerUnchanged = unchanged(file('.git/index'));
    const branch = [...code, '--base', 'HEAD~'];
    assert.match(run(branch, '', 2), /Possible secrets.*\n- "lib\/\.envrc"/);
    assert.equal(calls().length, 0);
    ownerUnchanged();
    git('config', 'sparse.expectFilesOutsideOfPatterns', 'true');
    assert.match(run(branch), /Git hides.*lib\/\.envrc/);
    assert.equal(git('show', state().approval.tree + ':lib/.envrc'), 'use flake');
    assert.doesNotMatch(calls()[0].prompt, /TOKEN=abc/);
    notStored(x, git('hash-object', 'lib/.envrc'));
    ownerUnchanged();
  });

  await scenario('code: a staged change stays in the prompt without its hidden local override', x => {
    const { git, file, run, calls, state, script } = x;
    write(file('private.cfg'), 'shared setting');
    git('add', 'private.cfg');
    git('update-index', '--assume-unchanged', 'private.cfg');
    write(file('private.cfg'), 'local override');
    write(script, [{ reply: approve }]);
    assert.match(run(code), /Git hides.*private\.cfg/);
    assert.match(calls()[0].prompt, /diff --git a\/private\.cfg b\/private\.cfg[^]*\n\+shared setting\n/);
    assert.doesNotMatch(calls()[0].prompt, /local override/);
    assert.equal(git('show', state().approval.tree + ':private.cfg'), 'shared setting');
    notStored(x, git('hash-object', 'private.cfg'));
  });

  await scenario('code: a branch change and its neighbours stay in the diff despite a hidden local override', x => {
    const { git, file, run, calls, state, script } = x;
    write(file('compose.yml'), 'shared: true\n');
    git('add', 'compose.yml', 'a');
    git('commit', '-qm', 'settings and sample');
    git('update-index', '--skip-worktree', 'compose.yml');
    write(file('compose.yml'), 'local override\n');
    write(script, [{ reply: approve }]);
    assert.match(run([...code, '--base', 'HEAD~']), /Git hides.*compose\.yml/);
    const [{ prompt }] = calls();
    assert.match(prompt, /^\+shared: true$/m);
    assert.match(prompt, /^\+submitted$/m);
    assert.doesNotMatch(prompt, /local override/);
    assert.equal(git('show', state().approval.tree + ':compose.yml'), 'shared: true');
    notStored(x, git('hash-object', 'compose.yml'));
  });

  for (const mark of ['assume-unchanged', 'skip-worktree']) {
    await scenario(`code: inspect the submitted version for secrets under ${mark}`, x => {
      const { git, file, run, calls, script } = x;
      write(file('.envrc'), 'export TOKEN=abc');
      git('add', '.envrc');
      git('update-index', '--' + mark, '.envrc');
      write(file('.envrc'), 'use flake\n');
      write(script, [{ reply: approve }]);
      assert.match(run(code, '', 2), /Possible secrets.*\n- "\.envrc"/);
      assert.equal(calls().length, 0);
    });
  }

  for (const kind of ['code', 'build', 'retry and finish --unreviewed']) {
    await scenario(kind + ': a new file outside the sparse cone joins the snapshot without deleting omitted files', x => {
      const { dir, file, git, run, script, calls, state } = x;
      fs.mkdirSync(file('outside'));
      write(file('outside/old'), 'preserved');
      git('add', 'outside');
      git('commit', '-qm', 'outside');
      git('sparse-checkout', 'init', '--cone');
      git('sparse-checkout', 'set', 'src');
      assert.ok(!fs.existsSync(file('outside/old')));
      if (kind === 'code') {
        fs.mkdirSync(file('outside'), { recursive: true });
        write(file('outside/new'), 'submitted');
        write(script, [{ write: { 'outside/new': 'during review' }, reply: approve }]);
        run(code);
        assert.match(calls()[0].prompt, /outside\/new/);
        assert.deepEqual(state().rounds[0].turnChanges, [{ path: 'outside/new', change: 'changed' }]);
      } else {
        // Older Git versions do not copy the calling checkout's sparse settings.
        hook(file, 'post-checkout', 'git sparse-checkout init --cone\ngit sparse-checkout set src');
        const edits = { 'outside/new': 'submitted' };
        const retry = kind !== 'build';
        if (retry) {
          // A nested repository without a commit makes the first snapshot fail.
          const empty = path.join(dir, 'empty');
          git('init', '-q', empty);
          edits['src/nested/.git'] = 'gitdir: ' + path.join(empty, '.git') + '\n';
          edits['src/nested/work'] = 'work';
        }
        write(script, [{ write: edits, reply: { request_check } }]);
        run(build, spec, retry ? 1 : 0);
        assert.ok(!fs.existsSync(path.join(state().cwd, 'outside/old')));
        if (retry) {
          assert.ok(state().pending.answer);
          fs.unlinkSync(path.join(state().cwd, 'src/nested/.git'));
          run(['retry']);
          assert.equal(calls().length, 1);
          run(['finish', '--unreviewed']);
          assert.equal(state().subject.committedTree, state().rounds[0].snapshot.tree);
        } else {
          run(review, approve);
          finish(x);
        }
      }
      const tree = state().rounds[0].snapshot.tree;
      assert.equal(git('show', tree + ':outside/new'), 'submitted');
      assert.equal(git('show', tree + ':outside/old'), 'preserved');
    });
  }

  for (const kind of ['code', 'build']) {
    await scenario(kind + ': status and verify leave no objects or index edits, even on comparison failure', x => {
      const { file, git, run, script, state, states } = x;
      if (kind === 'code') {
        write(script, [{ reply: approve }]);
        run(code);
      } else {
        write(script, [{ write: { a: 'edited' }, reply: { request_check } }]);
        run(build, spec);
        run(review, approve);
      }
      const { cwd, approval } = state();
      const dir = path.dirname(states()[0]);
      const contents = fs.readdirSync(dir).sort();
      const indexesUnchanged = unchanged(file('.git/index'), git('-C', cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'index'));
      assert.match(run(['status']), /matches the approved tree/);
      assert.ok(run(['verify']).includes('Working tree: ' + approval.tree));
      for (const fail of [false, true]) {
        if (fail) {
          // Reject a later file during git add, after .env has been written.
          write(file('.git/info/attributes'), 'zzz filter=reject\n');
          git('config', 'filter.reject.required', 'true');
          git('config', 'filter.reject.clean', 'exit 1');
          write(path.join(cwd, 'zzz'), 'rejected');
        }
        for (const command of ['status', 'verify']) {
          write(path.join(cwd, '.env'), 'LOCAL=' + command + fail);
          const hash = git('-C', cwd, 'hash-object', '.env');
          const output = run([command], '', fail || command === 'verify' ? 1 : 0);
          notStored(x, hash);
          indexesUnchanged();
          assert.deepEqual(fs.readdirSync(dir).sort(), contents);
          if (!fail) {
            assert.match(output, /differs from the approved tree/);
            if (command === 'verify') {
              assert.match(output, /never-reviewed: "\.env"/);
              notStored(x, output.match(/^Working tree: ([0-9a-f]{40,})$/m)[1]);
            }
          }
        }
      }
    });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await snapshotTests(async (name, fn) => { await fn(); console.log('ok - ' + name); });
}
