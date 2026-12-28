import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BELOW, lines } from './mod-engine.mjs';

export async function testCommitHook({ test, tmp, repo, elsewhere, languageEngine, ago, TWICE, git, twice, scriptCodex, turn, sessionId }) {
  const result = 'Codex approved · no issues found';
  const startReview = async () => {
    const cwd = fs.mkdtempSync(path.join(tmp, 'after-commit-'));
    const run = (...args) => git(['-C', cwd, ...args]);
    const commit = (...args) => run('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'fixture', ...args);
    const edit = (name, value) => fs.writeFileSync(path.join(cwd, name), value + '\n');
    run('init', '-q');
    commit();
    edit('first', 'approved');
    edit('second', 'approved');
    const calls = [];
    const { engine, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
      cwd,
      onProcess(argv, options) {
        if (argv[2] !== 'verify') return;
        const { code, out, err } = twice(argv.slice(2), '', options.env, options.cwd);
        calls.push({ argv, options, code, err });
        return { exitCode: code, stdout: out, stderr: err };
      },
    });
    scriptCodex([turn('approve', [])]);
    const start = twice(['start', '--kind', 'code'], '', { DIFFTWICE_HOME: stateHome, FIXTURE_DECISIONS: '{"1":"done"}' }, cwd);
    assert.equal(start.code, 0, start.err);
    const id = sessionId(start.out);
    const saved = () => JSON.parse(fs.readFileSync(path.join(stateHome, id, 'state.json'))).approval.commit;
    return { cwd, run, commit, edit, engine, stateHome, calls, id, saved };
  };

  await test('only new mismatches reach Claude, including an amend or a replacement after a reset', async () => {
    const { run, commit, edit, engine, stateHome, calls, id, saved } = await startReview();
    const ok = Object.freeze({ result: 'committed', context: Object.freeze(['previous']) });
    // Only the commit happens on disk. A failure later in the same command still returns Bash's error.
    const bash = (result = ok, extra) => {
      const command = result.error ? 'git add second && git commit && git push' : 'git commit';
      return engine.bash(command, extra, () => {
        if (result.error) run('add', 'second');
        commit();
        return result;
      });
    };
    assert.deepEqual(await bash(), ok);
    assert.equal(calls.length, 1, 'also check a commit that touched none of the reviewed files');
    assert.equal(saved(), undefined);
    run('add', 'first');
    assert.deepEqual(await bash(), ok);
    assert.deepEqual(saved()?.left.paths, ['second'], calls.at(-1)?.err);
    const stageOlder = value => {
      edit('second', value);
      run('add', 'second');
      edit('second', 'approved');
    };
    stageOlder('older');
    const stale = await bash(ok, { agentId: 'sub-1' });
    assert.equal(stale.result, ok.result);
    assert.deepEqual(stale.context.slice(0, -1), ['previous']);
    assert.match(stale.context.at(-1), /"second"/);
    assert.match(stale.context.at(-1), /working files/i);
    assert.deepEqual(saved().stale.paths, ['second']);
    assert.deepEqual(engine.atoms.get('difftwice:view')?.comparison?.commit, saved());
    stageOlder('older still');
    assert.deepEqual(await bash(), ok, 'the same file is still stale');
    edit('second', 'unreviewed');
    const error = { error: 'push failed', context: ok.context };
    const other = await bash(error);
    assert.deepEqual(other, { ...error, context: ['previous', other.context.at(-1)] });
    assert.ok(other.context.at(-1).includes(`verify --session ${id}`));
    assert.deepEqual(saved().other.paths, ['second']);
    edit('second', 'approved');
    run('add', 'second');
    assert.deepEqual(await bash(), ok);
    assert.equal(saved().same, 2);
    assert.equal(engine.atoms.get('difftwice:view')?.comparison?.canVerify, false);
    const amend = value => engine.bash('git add second && git commit --amend -m fixture', {}, () => {
      edit('second', value);
      run('add', 'second');
      commit('--amend');
      return ok;
    });
    const changed = await amend('late edit');
    assert.match(changed.context.at(-1), /"second"/);
    assert.deepEqual(saved().other.paths, ['second']);
    assert.equal(engine.atoms.get('difftwice:view')?.comparison?.canVerify, true);
    assert.deepEqual(await amend('approved'), ok);
    assert.equal(saved().same, 2);
    assert.deepEqual(await bash(), ok);
    assert.equal(calls.length, 9, 'ordinary commits still trigger a check after all files have been committed');
    assert.equal(saved().same, 2);
    const replaced = await engine.bash('git reset --soft HEAD~2 && git add second && git commit', {}, () => {
      run('reset', '--soft', 'HEAD~2');
      edit('second', 'replacement');
      run('add', 'second');
      commit();
      return ok;
    });
    assert.match(replaced.context.at(-1), /"second"/);
    assert.deepEqual(saved().other.paths, ['second']);
    assert.equal(engine.atoms.get('difftwice:view')?.comparison?.canVerify, true);
    for (const { argv, options, code, err } of calls) {
      assert.deepEqual(argv, ['node', TWICE, 'verify', '--session', id, '--json', '--committed']);
      assert.equal(options.env.DIFFTWICE_HOME, stateHome);
      assert.equal(options.timeoutMs, 15000);
      assert.equal(options.cwd, undefined);
      assert.equal(code, 0, err);
    }
  });

  await test('/difftwice verify clears a full result after reset and brings the button back', async () => {
    const { run, commit, engine, calls, saved } = await startReview();
    const comparison = () => engine.atoms.get('difftwice:view')?.comparison;
    await engine.bash('git add first second && git commit', {}, () => {
      run('add', 'first', 'second');
      commit();
      return { result: 'committed' };
    });
    assert.equal(comparison()?.canVerify, false);
    await engine.bash('git reset HEAD~1', {}, () => {
      run('reset', '-q', 'HEAD~1');
      return { result: 'reset' };
    });
    assert.equal(calls.length, 1, 'reset itself does not trigger a comparison');
    assert.equal(saved().same, 2);
    const { text } = await engine.command('difftwice', 'verify');
    assert.equal(text, result + '\n✓ The approved files are unchanged in the working folder\nNothing is staged for the commit yet');
    assert.equal(saved(), undefined);
    assert.equal(comparison()?.canVerify, true);
  });

  // Git, the runner and the pane together: a list the runner forgets to send must not end in a green answer.
  await test('the command and the button name what the next commit would really take', async () => {
    const { cwd, run, commit, edit, engine, calls } = await startReview();
    const same = '✓ The approved files are unchanged in the working folder';
    const answers = async (...expected) => {
      const { text } = await engine.command('difftwice', 'verify');
      assert.equal(text, expected.join('\n'));
      await engine.press(await engine.render('Pane'), 'verify');
      const pane = lines(await engine.render('Pane'));
      for (const line of expected) assert.ok(pane.includes(line.replace('⚠️ ', '')), `${line} in ${pane.join('\n')}`);
    };
    await answers(result, same, 'Nothing is staged for the commit yet');
    run('add', 'first');
    await answers(result, same, '1 of 2 approved files is staged for the commit', 'Not staged yet: second');
    run('add', 'second');
    await answers(result, same, '✓ What is staged matches the approved version · 2 files');
    edit('stray', 'not reviewed');
    await answers(result, same, '✓ What is staged matches the approved version · 2 files', 'Other edits, not reviewed: stray');
    run('add', 'stray');
    const extra = ['⚠️ Staged without a review: stray', result, same, '2 of 2 approved files are staged for the commit'];
    await answers(...extra);
    fs.rmSync(path.join(cwd, 'stray'));
    await answers(...extra); // only the index still holds it
    run('rm', '-q', '--cached', 'stray');
    edit('second', 'older');
    run('add', 'second');
    edit('second', 'approved');
    await answers('⚠️ Another version is staged for the commit: second', result, same, '1 of 2 approved files is staged for the commit');
    run('reset', '-q', '--', 'second');
    commit();
    await answers(result, '1 of 2 approved files is committed', 'Not committed yet: second',
      '✓ The remaining files are unchanged in the working folder', 'Nothing is staged for the commit yet');
    run('add', 'second');
    await answers(result, '1 of 2 approved files is committed', 'Not committed yet: second',
      '✓ The remaining files are unchanged in the working folder', '✓ What is staged matches the approved version · 1 file');
    assert.ok(calls.every(({ argv, code }) => argv.at(-1) === '--json' && code === 0));
  });

  await test('a linked worktree without its own approval names the reviewed one by branch and folder', async () => {
    const { cwd, run, commit, engine, stateHome, calls, id, saved } = await startReview();
    run('checkout', '-q', '-b', 'reviewed');
    const topic = path.join(stateHome, '.topic');
    run('worktree', 'add', '-q', '-b', 'topic', topic);
    fs.writeFileSync(path.join(topic, 'first'), 'other code\n');
    fs.mkdirSync(path.join(topic, 'sub'));
    engine.setCwd(path.join(topic, 'sub'));
    await engine.tick();
    assert.equal((await engine.command('difftwice', 'verify')).text, ['No finished code review for topic',
      `Another checkout has one: reviewed · ${cwd}`, 'To compare it, use the button in /difftwice'].join('\n'));
    assert.equal(calls.length, 0);
    await engine.press(await engine.render('Pane'), 'verify');
    const pane = lines(await engine.render('Pane')).join('').replaceAll('\n', '');
    assert.ok(pane.includes(`Review from another checkout: reviewed · ${cwd}✓ The approved files`), pane);
    run('checkout', '-q', '--detach');
    assert.ok((await engine.command('difftwice', 'verify')).text.includes(`checkout has one: ${cwd}\n`), 'a detached HEAD has only a folder');
    // With reftable the HEAD file names no real branch.
    const headFile = path.join(cwd, '.git/HEAD'), detached = fs.readFileSync(headFile);
    fs.writeFileSync(headFile, 'ref: refs/heads/.invalid\n');
    assert.ok((await engine.command('difftwice', 'verify')).text.includes(`checkout has one: ${cwd}\n`));
    fs.writeFileSync(headFile, detached);
    engine.setCwd(cwd);
    run('add', 'first', 'second');
    commit();
    const { text } = await engine.command('difftwice', 'verify');
    assert.equal(text, `${result}\n✓ Commit ${saved().head.slice(0, 7)} holds exactly what was approved`);
    assert.ok(calls.every(({ argv }) => argv[4] === id));
  });

  await test('a hidden warning stays hidden across another wrong copy and a button press until a new file differs', async () => {
    const { run, commit, edit, engine, calls, saved } = await startReview();
    const band = () => engine.render('AbovePrompt');
    const wrong = (name, value) => engine.bash('git commit', {}, () => {
      edit(name, value);
      run('add', name);
      commit();
      return { result: 'committed' };
    });
    assert.match((await wrong('first', 'edit')).context.at(-1), /"first"/);
    const first = saved();
    await engine.press(await band(), 'hide-end');
    assert.equal((await wrong('first', 'another edit')).context, undefined);
    assert.notEqual(saved().head, first.head);
    assert.equal(saved().at, first.at);
    assert.equal(await band(), BELOW);
    await engine.press(await engine.render('Pane'), 'verify');
    assert.equal(calls.at(-1).argv.at(-1), '--json');
    assert.equal(calls.at(-1).code, 0, calls.at(-1).err);
    assert.equal(saved().at, first.at);
    assert.equal(await band(), BELOW);
    assert.match((await wrong('second', 'new mismatch')).context.at(-1), /"second"/);
    assert.notEqual(saved().at, first.at);
    assert.match(lines(await band()).join('\n'), /Another version was committed/);
  });

  await test('the button shows the runner explanation when the reviewed checkout is gone', async () => {
    const { cwd, engine, calls } = await startReview();
    await engine.tick();
    const pane = await engine.render('Pane');
    fs.renameSync(cwd, cwd + '-moved');
    await engine.press(pane, 'verify');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.cwd, undefined);
    const error = lines(await engine.render('Pane')).find(line => line.includes('Could not compare:'));
    assert.ok(error?.includes(`The folder ${cwd} no longer exists`), error);
  });

  const files = (...paths) => ({ count: paths.length, paths });
  const approval = { tree: 'f'.repeat(40), head: 'a'.repeat(40), at: ago(5000), round: 1 };
  const done = { phase: 'done', createdAt: ago(10000), approval, decision: { action: 'done' } };
  const complete = { head: 'b'.repeat(40), at: ago(0), single: true, total: 1, same: 1,
    left: files(), stale: files(), other: files(), outside: files() };
  const output = (commit, news = false) => ({ exitCode: 0, stdout: JSON.stringify({ commit, news }), stderr: '' });
  for (const [language, owner, review, working, amend, push] of [
    ['en', /tell the owner/i, /another round/i, /working files/i, /amend/i, /pushed/i],
    ['ru', /сообщи владельцу/i, /ещё один раунд/, /рабочей папке/, /исправь/i, /не отправлен/],
    ['zh', /告诉所有者/, /复审/, /工作目录/, /修改/, /未推送/],
  ]) {
    await test(`${language}: commit notes quote up to five names and give the next step for each kind of mismatch`, async () => {
      let response;
      const { engine, write, sid } = await languageEngine({ language }, {}, undefined, {
        onProcess(argv) { if (argv[2] === 'verify') return response; },
      });
      write(done);
      const names = ['a"b', 'c\nd', 'e f', '-g', 'h', 'omitted'];
      for (const kind of ['stale', 'other']) {
        response = output({ ...complete, same: 0, total: names.length, [kind]: files(...names) }, true);
        const { context } = await engine.bash('git commit');
        assert.equal(context?.length, 1);
        const [note] = context;
        assert.ok(note.startsWith(`difftwice ${sid}:`), note);
        assert.match(note, owner);
        for (const name of names.slice(0, 5)) assert.ok(note.includes(JSON.stringify(name)), note);
        assert.doesNotMatch(note, /omitted/);
        if (kind === 'other') {
          assert.match(note, review);
          assert.ok(note.includes(`verify --session ${sid}`), note);
        } else {
          for (const step of [working, amend, push]) assert.match(note, step);
        }
      }
      response = output({ ...complete, same: 0, total: 6, other: files('a', 'b', 'c'), stale: files('d', 'e', 'f') }, true);
      for (const cause of ['as-is', undefined]) {
        write({ ...done, approval: { ...approval, by: 'owner' }, decision: { action: 'done', cause } });
        const { context: [mixed] } = await engine.bash('git commit');
        assert.match(mixed, /"[abc]"/);
        assert.match(mixed, /"[def]"/);
        assert.ok(mixed.match(/"[a-f]"/g).length <= 5, mixed);
        for (const step of [review, working, amend, push]) assert.match(mixed, step);
        assert.doesNotMatch(mixed, /approved|одобрен|批准/i);
        assert.match(mixed, /accepted|принятая|接受/i);
      }
    });
  }

  await test('a failed, timed out or malformed comparison cannot change Bash or repeat the command', async () => {
    let calls = 0, runs = 0, response;
    const timeouts = [];
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, {
      onProcess(argv, options) {
        if (argv[2] !== 'verify') return;
        timeouts.push(options.timeoutMs);
        return response();
      },
    });
    write(done);
    const wrong = { ...complete, same: 0, other: files('changed') };
    for (response of [
      () => ({ ...output(wrong, true), exitCode: 1 }),
      () => { throw new Error('spawn failed'); },
      // The host rejects a process that outlives timeoutMs. Simulate that deadline without a 15-second wait.
      () => new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), 1)),
      () => ({ exitCode: 0, stdout: '{', stderr: '' }),
      () => output({ other: files('changed') }, true),
      () => output(wrong, false),
    ]) {
      const result = { result: 'success', context: ['another mod'] };
      assert.deepEqual(await engine.bash('git commit', {}, () => { runs++; return result; }), result);
      assert.equal(runs, ++calls);
      assert.equal(timeouts.length, calls);
      assert.equal(timeouts.at(-1), 15000);
    }
  });

  await test('automatic comparison uses only commit targets in the reviewed checkout, once each', async () => {
    const ids = [];
    const { engine, stateHome, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
      onProcess(argv) { if (argv[2] === 'verify') { ids.push(argv[4]); return output(null); } },
    });
    const cwd = path.join(stateHome, '.repo');
    for (const dir of ['.git/worktrees/link', 'link', 'sub/nested/.git']) fs.mkdirSync(path.join(cwd, dir), { recursive: true });
    fs.writeFileSync(path.join(cwd, 'link/.git'), `gitdir: ${cwd}/.git/worktrees/link\n`);
    fs.writeFileSync(path.join(cwd, 'sub/nested/.git/HEAD'), 'ref: refs/heads/main\n');
    engine.setCwd(cwd);
    const before = engine.procs.length;
    await engine.bash('git commit'); // no review yet
    write({ ...done, cwd, approval: { ...approval, head: null } });
    for (const command of ['git push', 'git stash', 'echo git commit', 'git -C link commit', 'git -C sub/nested commit',
      'git --git-dir=.git/worktrees/link commit', `git push && git -C "${repo}" commit`, `git -C "${elsewhere}" commit`]) {
      assert.equal((await engine.bash(command)).result, 'core reached', command);
    }
    for (const deny of ['a different mod refused', '']) {
      const denial = { deny, context: ['unchanged'] };
      assert.deepEqual(await engine.bash('git commit', {}, () => denial), denial);
    }
    assert.equal(engine.procs.length, before, engine.procs.slice(before).join('\n'));
    write({ ...done, cwd: repo, owner: 'different-window' }, 'foreign');
    await engine.bash('git -C "$DIR" commit');
    assert.deepEqual(ids.splice(0), [sid], 'an unknown target can only match this conversation');
    await engine.bash(`git -C sub commit && git commit && git -C "${repo}" commit`);
    assert.deepEqual(ids.splice(0).sort(), [sid, 'foreign'].sort());
  });

  await test('each commit checks the latest recent approval, also one with everything committed before the review', async () => {
    const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
      onProcess(argv) { if (argv[2] === 'verify') return output(null); },
    });
    const before = engine.procs.length;
    for (const overrides of [
      { approval: { ...approval, at: ago(13 * 3600_000) } }, { approval: { ...approval, head: undefined } },
      { kind: 'build', subject: { repo, branch: 'test' } },
      { kind: 'file' }, { kind: 'plan' }, { kind: 'audit' }, { phase: 'discarded' },
    ]) {
      write({ ...done, ...overrides });
      assert.equal((await engine.bash('git commit')).result, 'core reached');
    }
    for (const phase of ['starting', 'codex-failed', 'done']) {
      write({ phase, owner: 'other', createdAt: ago(1000) }, 'newer');
      write(done); // the older approval has the newest file timestamp
      assert.equal((await engine.bash('git commit')).result, 'core reached');
    }
    write({ kind: 'build', subject: { repo, branch: 'test' } }, 'newer');
    assert.ok((await engine.bash('git commit')).deny);
    assert.equal(engine.procs.length, before, engine.procs.slice(before).join('\n'));
    write({ phase: 'discarded', createdAt: ago(1000) }, 'newer');
    await engine.bash('git commit');
    assert.equal(engine.procs.length, before + 1);
    assert.ok(engine.procs.at(-1).includes(`verify --session ${sid} `), engine.procs.at(-1));
    write({ ...done, kind: 'plan', createdAt: ago(1000) }, 'newer');
    write({ ...done, createdAt: ago(12 * 3600_000), approval: { ...approval, by: 'owner', at: ago(11 * 3600_000) },
      decision: { action: 'done', cause: 'as-is' } });
    await engine.bash('git commit');
    assert.equal(engine.procs.length, before + 2);
    assert.match(engine.procs.at(-1), / verify /);
    // A reset can take back even what was committed before the review.
    for (const [i, commit] of [complete, { ...complete, single: false, total: 0, same: 0 }].entries()) {
      write({ ...done, approval: { ...approval, commit } });
      await engine.bash('git commit');
      assert.equal(engine.procs.length, before + 3 + i);
      assert.match(engine.procs.at(-1), / verify /);
    }
  });

  await test('the write guard never trusts an earlier folder when the host stops reporting cwd', async () => {
    const { engine, write } = await languageEngine({ language: 'en' });
    write({ cwd: elsewhere, owner: 'other' });
    assert.equal((await engine.bash('git commit')).result, 'core reached');
    engine.setCwd(undefined);
    for (const command of ['git commit', 'git push']) {
      assert.match((await engine.bash(command)).deny, /cannot tell which folder Git uses/, command);
    }
    assert.equal((await engine.bash(`git -C "${repo}" commit`)).result, 'core reached');
  });

  await test('without a host cwd, an absolute target still works and an unknown target stays in this conversation', async () => {
    const calls = [];
    const { engine, write, sid } = await languageEngine({ language: 'en' }, {}, undefined, {
      cwd: undefined,
      onProcess(argv) { if (argv[2] === 'verify') { calls.push(argv[4]); return output(null); } },
    });
    write(done);
    write({ ...done, cwd: elsewhere, owner: 'other' }, 'foreign');
    await engine.bash('git commit');
    assert.deepEqual(calls, [sid]);
    await engine.bash(`git -C "${elsewhere}" commit`);
    assert.deepEqual(calls, [sid, 'foreign']);
  });
}
