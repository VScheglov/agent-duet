// Exercise the pane and /duet verify on the same ledgers and stand-in engine as the rest of the mod.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BELOW, nodes } from './mod-engine.mjs';
import { layout } from '../assets/capture/pane.mjs';

const words = {
  en: {
    button: 'Compare with the approved version', running: 'Comparing…', justNow: 'Compared just now', age: '6 min ago',
    exact: 'Commit 8c41d07 holds exactly what was approved', all: 'Everything approved is committed',
    extras: 'Commit 8c41d07 holds everything that was approved', outside: 'Also in it, not reviewed:', more: 'and 2 more',
    partial: '2 of 3 approved files are committed', missing: 'Not committed yet:',
    other: 'Commit 8c41d07 holds changes agy has not seen:', review: 'Changed after the approval. Ask Claude to send it for review.',
    stale: 'Commit 8c41d07 does not hold the version agy approved:', fix: 'The approved version is in the working files. Ask Claude to commit it.',
    many: 'The commits hold', chip: 'Another version was committed',
    accepted: 'Compare with the accepted version', decision: 'after your decision',
    asIs: 'Commit 8c41d07 does not hold the accepted version:', noApproval: /approved|approval|agy has not seen/i,
    same: 'The files are the approved ones. Ready to commit.', changed: 'The working files hold another version:',
    staged: 'Another version is staged for the commit:', unreviewed: 'Other edits, not reviewed:',
    none: 'This project has no approved code review to compare with.', failed: 'Could not compare:',
  },
  ru: {
    button: 'Сверить с одобренным', running: 'Сверяю…', justNow: 'Сверено только что', age: '6 мин назад',
    exact: 'В коммите 8c41d07 ровно то, что одобрено', all: 'Всё одобренное закоммичено',
    extras: 'В коммите 8c41d07 всё, что одобрено', outside: 'Ещё в нём, без ревью:', more: 'и ещё 2',
    partial: 'Закоммичено 2 из 3 одобренных файлов', missing: 'Ещё не в коммите:',
    other: 'В коммит 8c41d07 попало то, чего agy не видел:', review: 'Изменено уже после одобрения. Попроси Claude отправить это на проверку.',
    stale: 'В коммите 8c41d07 не та версия, которую одобрил agy:', fix: 'Одобренная лежит в рабочей папке. Попроси Claude добавить её в коммит.',
    many: 'В коммиты', chip: 'В коммите другая версия',
    accepted: 'Сверить с принятым', decision: 'после твоего решения',
    asIs: 'В коммите 8c41d07 не та версия, что принята:', noApproval: /одобр|agy не видел/i,
    same: 'Файлы те же, что одобрены. Можно коммитить.', changed: 'В рабочей папке другая версия:',
    staged: 'К коммиту подготовлена другая версия:', unreviewed: 'Другие правки, без ревью:',
    none: 'В этом проекте нет одобренного ревью кода.', failed: 'Сверка не удалась:',
  },
  zh: {
    button: '与批准的版本比对', running: '正在比对…', justNow: '刚刚比对过', age: '6 分钟前',
    exact: '提交 8c41d07 与批准的内容完全一致', all: '已批准的内容已全部提交',
    extras: '提交 8c41d07 包含全部已批准的内容', outside: '其中未经审查的文件：', more: '另有 2 个',
    partial: '已提交 3 个已批准文件中的 2 个', missing: '尚未提交：',
    other: '提交 8c41d07 含有 agy 没有看过的改动：', review: '批准之后又有改动。请让 Claude 送去复审。',
    stale: '提交 8c41d07 中不是 agy 批准的版本：', fix: '批准的版本在工作目录中。请让 Claude 提交它。',
    many: '这些提交', chip: '提交的是另一个版本',
    accepted: '与接受的版本比对', decision: '在你决定之后',
    asIs: '提交 8c41d07 中不是接受的版本：', noApproval: /批准|agy 没有看过/,
    same: '文件与批准的版本一致，可以提交。', changed: '工作目录中是另一个版本：',
    staged: '暂存的是另一个版本：', unreviewed: '其他未经审查的改动：',
    none: '此项目没有可供比对的已批准代码审查。', failed: '无法比对：',
  },
};

const listed = (...paths) => ({ count: paths.length, paths });
const response = (files = {}, commit = null) => ({
  exitCode: 0, stderr: '', stdout: JSON.stringify({
    commit, news: false, files: { changed: listed(), staged: listed(), unreviewed: listed(), ...files },
  }),
});
const includes = (text, ...values) => {
  for (const value of values) assert.ok(text.includes(value), `missing ${value} in ${text}`);
};

export async function testCommitPane({ test, languageEngine, ago, paneText, byKey, waitFor, repo, elsewhere, DUET }) {
  const full = {
    head: '8c41d07'.padEnd(40, '1'), at: ago(1_000), single: true, total: 3, same: 3,
    left: listed(), stale: listed(), other: listed(), outside: listed(),
  };
  const partial = { ...full, same: 2, left: listed('README.md') };
  const other = { ...full, same: 2, other: listed('edited.ts') };
  const stale = { ...full, same: 2, stale: listed('old.ts') };
  const approval = { tree: 'f'.repeat(40), head: 'a'.repeat(40), round: 1, at: ago(120_000) };
  const done = (commit, owner = false) => ({
    engine: 'agy', phase: 'done', issues: {}, updatedAt: approval.at,
    decision: { action: 'done', issues: [], ...(owner ? { cause: 'as-is' } : {}) },
    rounds: [{ n: 1, verdict: owner ? 'revise' : 'approve' }],
    approval: { ...approval, commit, ...(owner ? { by: 'owner' } : {}) },
  });
  const dim = (tree, word) => assert.ok(nodes(tree).some(n => n.type === 'Text' && paneText(n).includes(word)
    && (n.props.dimColor || ['subtle', 'inactive'].includes(n.props.color))), word);
  const warning = (tree, word) => assert.ok(nodes(tree).some(n => n.type === 'Text' && paneText(n).includes(word)
    && (n.props.color === 'warning' || n.props.backgroundColor === 'warning')), paneText(tree));

  for (const [language, t] of Object.entries(words)) {
    for (const rejectRich of [false, 'validation']) {
      await test(`${language}: commit results, warning priority and paths at 44 columns (plain: ${!!rejectRich})`, async () => {
        const { engine, write, sid } = await languageEngine({ language }, {}, undefined, { rejectRich });
        write({ kind: 'plan', phase: 'done', updatedAt: ago(180_000) }, '20991231-123455-abcd');
        const draw = async (commit, owner, extra) => {
          write({ ...done(commit, owner), ...extra });
          await engine.tick();
          return engine.render('Pane', { bodyColumns: 44 });
        };
        const before = await draw();
        assert.equal(byKey(before, 'verify')?.props.label, t.button);
        for (const [commit, sentence] of [
          [full, t.exact], [{ ...full, single: false }, t.all], [{ ...full, single: false, same: 0, total: 0 }, t.all],
          [{ ...full, outside: listed('one', 'two', 'three', 'hidden-4', 'hidden-5') }, t.extras],
        ]) {
          const pane = await draw(commit);
          assert.equal(byKey(pane, 'verify'), undefined);
          assert.equal(byKey(pane, 'needs-a-look'), undefined);
          includes(paneText(pane), sentence);
          if (!rejectRich) assert.ok(nodes(pane).some(n => n.props.color === 'success' && /✓|✅/.test(paneText(n))));
          if (commit.outside.count) {
            includes(paneText(pane), t.outside, 'one', 'two', 'three', t.more);
            assert.doesNotMatch(paneText(pane), /hidden-/);
            dim(pane, t.outside);
          }
        }
        const part = await draw(partial);
        includes(paneText(part), t.partial, t.missing, 'README.md', t.button);
        dim(part, t.missing);
        assert.equal(byKey(part, 'needs-a-look'), undefined);
        for (const [record, title, action, file] of [[other, t.other, t.review, 'edited.ts'], [stale, t.stale, t.fix, 'old.ts']]) {
          const pane = await draw(record, false, { readOnlyViolations: [{ path: 'later.js', change: 'added', round: 1 }] });
          const card = byKey(pane, 'needs-a-look');
          includes(paneText(card), title, action, file, 'later.js');
          assert.ok(paneText(card).indexOf(file) < paneText(card).indexOf('later.js'));
          if (!rejectRich) {
            assert.equal(card.props.borderColor, 'warning');
            warning(byKey(pane, 'status'), t.chip);
            warning(byKey(pane, `task-${sid}`), t.chip);
          }
          const accepted = await draw(record, true);
          includes(paneText(accepted), t.accepted, t.asIs, t.chip, file);
          if (record === other) includes(paneText(accepted), t.decision);
          assert.doesNotMatch(paneText(accepted), t.noApproval);
          if (!rejectRich) {
            warning(byKey(accepted, 'status'), t.chip);
            warning(byKey(accepted, `task-${sid}`), t.chip);
          }
          // The owner can also overrule a revision request without ending the review as is.
          const overruled = await draw(record, true, { decision: { action: 'done', issues: [] } });
          includes(paneText(overruled), t.accepted, t.asIs, file);
          assert.doesNotMatch(paneText(overruled), t.noApproval);
        }
        const long = 'src/internationalization/目录/a-very-long-module-name-without-spaces.ts';
        const mixed = await draw({ ...other, same: 1, single: false, other: listed(long), stale: listed('a\n\tb.ts') });
        const card = byKey(mixed, 'needs-a-look');
        includes(paneText(card).replaceAll('\n', ''), t.many, long, 'a b.ts', t.fix, t.review);
        const width = layout({ type: 'Text', props: {}, children: ['x'.repeat(44)] }).w;
        const rendered = layout(card, width);
        for (const { part, x } of rendered.placements) assert.ok(x + part.w <= rendered.w, part.svg);

        for (const damaged of [{}, { ...other, at: 'never' }, { ...other, same: -1 }, { ...other, other: listed({}) },
          { ...full, same: 0, total: 0 }, { ...full, same: 0, left: listed('a', 'b', 'c') }]) {
          const pane = await draw(damaged);
          assert.equal(paneText(pane), paneText(before));
        }
      });
    }

    await test(`${language}: only a wrong commit brings the hidden end back for ten minutes`, async () => {
      const { engine, write } = await languageEngine({ language });
      const draw = async (commit, owner, updatedAt = approval.at) => {
        write({ ...done(commit, owner), updatedAt });
        await engine.tick();
        return engine.render('AbovePrompt', { bodyColumns: 44 });
      };
      await engine.press(await draw(), 'hide-end');
      assert.equal(await draw(partial), BELOW);
      const alert = await draw(other);
      warning(alert, t.chip);
      await engine.press(alert, 'hide-end');
      assert.equal(await draw(other), BELOW);
      assert.equal(await draw({ ...other, head: 'c'.repeat(40) }), BELOW);
      const newFile = { ...other, at: ago(500), same: 1, other: listed('edited.ts', 'another.ts') };
      const fresh = await draw(newFile);
      warning(fresh, t.chip);
      await engine.press(fresh, 'hide-end');
      assert.equal(await draw(full), BELOW);
      const old = ago(3_600_000);
      warning(await draw({ ...stale, at: ago(0) }, true, old), t.chip);
      await engine.prompt('Next task');
      assert.equal(await engine.render('AbovePrompt'), BELOW);
      assert.equal(await draw({ ...other, at: ago(610_000) }, true, old), BELOW);
    });

    await test(`${language}: the button and /duet verify share one comparison, its age, priorities and errors`, async () => {
      const calls = [];
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const unreviewed = listed('notes.md');
      let next = () => gate;
      const { engine, write, sid, stateHome } = await languageEngine({ language }, {}, undefined, {
        onProcess(argv, options) {
          if (argv[2] !== 'verify') return;
          calls.push({ argv, options });
          return next();
        },
      });
      const draw = () => engine.render('Pane', { bodyColumns: 44 });
      const command = async () => (await engine.command('duet', 'verify')).text;
      includes((await engine.command('duet', 'help')).text, '/duet verify');
      assert.equal(await command(), t.none);
      assert.equal(calls.length, 0);
      write(done());
      await engine.tick();
      const pane = await draw();
      const first = engine.press(pane, 'verify');
      await waitFor(() => calls.length > 0);
      includes(paneText(await draw()), t.running);
      const again = engine.press(pane, 'verify');
      await engine.settle();
      release(response({ unreviewed, changed: listed('ignored.ts'), staged: listed('staged.ts') }));
      await Promise.all([first, again]);
      await engine.tick();
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].argv, ['node', DUET, 'verify', '--session', sid, '--json']);
      assert.equal(calls[0].options.env.AGENT_DUET_HOME, stateHome);
      const result = await draw();
      includes(paneText(result), t.staged, 'staged.ts', t.unreviewed, 'notes.md', t.justNow);
      dim(result, t.unreviewed);
      dim(result, t.justNow);
      const button = byKey(result, 'verify');
      assert.equal(nodes(result).find(n => n.children.includes(button))?.props.gap, 'sm');
      assert.ok(!paneText(result).includes(t.changed) && !paneText(result).includes(t.same));
      const now = Date.now;
      try {
        Date.now = () => now() + 50_000;
        await engine.tick();
        includes(paneText(await draw()), t.justNow);
        Date.now = () => now() + 6 * 60_000;
        await engine.tick();
        includes(paneText(await draw()), t.age, t.staged);
        Date.now = () => now() + 10 * 60_000 + 1_000;
        await engine.tick();
        assert.doesNotMatch(paneText(await draw()), /staged\.ts|notes\.md/);
      } finally { Date.now = now; }

      for (const [commit, files, expected] of [
        [null, { unreviewed }, [t.same, t.unreviewed]],
        [partial, { changed: listed('README.md'), unreviewed }, [t.partial, t.missing, t.changed, t.unreviewed]],
        [other, { unreviewed }, [t.other, 'edited.ts', t.review, t.unreviewed]],
        [stale, {}, [t.stale, 'old.ts', t.fix]],
      ]) {
        next = () => {
          write(done(commit));
          return response(files, commit);
        };
        const answer = await command();
        await engine.tick();
        const pane = await draw();
        for (const text of [answer, paneText(pane)]) {
          includes(text, ...expected);
          if (commit === other || commit === stale) {
            assert.ok(!text.includes(t.same) && !text.includes(t.changed), text);
            const file = commit.other.paths[0] ?? commit.stale.paths[0];
            assert.equal(text.indexOf(file), text.lastIndexOf(file), text);
          }
          if (!commit) assert.ok(!text.includes(t.staged), text);
        }
        if (!commit) assert.ok(nodes(pane).some(n => n.props.color === 'success' && paneText(n).includes(t.same)));
      }

      next = () => ({ exitCode: 1, stderr: 'Git\nfailed', stdout: '' });
      const error = await command();
      includes(error, t.failed, 'Git failed');
      assert.doesNotMatch(error, /\n/);
      await engine.press(await draw(), 'verify');
      includes(paneText(await draw()), t.failed, 'Git failed');
      next = () => { write(done(full)); return response({}, full); };
      const settled = await command();
      includes(settled, t.exact);
      assert.ok(!settled.includes(t.same));
      await engine.tick();
      assert.equal(byKey(await draw(), 'verify'), undefined);
      const before = calls.length;
      await engine.press(pane, 'verify');
      assert.equal(calls.length, before, 'a stale button cannot start a second check of a settled review');
      assert.equal(await command(), t.exact, 'the command still answers after the button goes away');
      assert.equal(calls.length, before + 1);
      assert.equal(byKey(await draw(), 'verify'), undefined);

      write({ ...done(undefined, true), round: 2, rounds: [{ n: 1, verdict: 'approve' }, { n: 2, verdict: 'revise' }],
        approval: { ...approval, round: 2, at: ago(0), by: 'owner' } });
      await engine.tick();
      next = () => response({ changed: listed('after.ts') });
      const changed = await command();
      includes(changed, t.changed, 'after.ts');
      assert.doesNotMatch(changed, t.noApproval);

      write({ ...done(other, true), decision: { action: 'done', issues: [] } });
      await engine.tick();
      next = () => response({}, other);
      const overruled = await command();
      includes(overruled, t.asIs, t.decision, 'edited.ts');
      assert.doesNotMatch(overruled, t.noApproval);
    });
  }

  await test('a fresh commit check and a new review round retire the working file answer', async () => {
    let commit = partial;
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, {
      onProcess(argv) {
        if (argv[2] === 'verify') return response({ staged: listed('staged.ts') }, commit);
      },
    });
    const text = async () => paneText(await engine.render('Pane'));
    write(done(commit));
    await engine.tick();
    for (const replacement of [done({ ...other, at: ago(0) }), { phase: 'awaiting-author', round: 2 }]) {
      await engine.press(await engine.render('Pane'), 'verify');
      assert.match(await text(), /staged\.ts/);
      write(replacement);
      await engine.tick();
      assert.doesNotMatch(await text(), /staged\.ts/);
      commit = replacement.approval?.commit;
    }
  });

  await test('/duet verify prefers the focused review in this project, then its newest eligible review', async () => {
    const calls = [];
    const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
      onProcess(argv) {
        if (argv[2] !== 'verify') return;
        calls.push(argv[argv.indexOf('--session') + 1]);
        return response();
      },
    });
    const linked = path.join(stateHome, '.topic');
    fs.mkdirSync(linked);
    fs.writeFileSync(path.join(linked, '.git'), `gitdir: ${repo}/.git/worktrees/topic\n`);
    const topic = '20991231-123457-abcd', foreign = '20991231-123458-abcd';
    write({ ...done(), approval: { ...approval, head: null } });
    write({ ...done(), cwd: linked, updatedAt: ago(60_000), approval: { ...approval, at: ago(60_000) } }, topic);
    write({ ...done(), cwd: elsewhere, updatedAt: ago(30_000), approval: { ...approval, at: ago(30_000) } }, foreign);
    await engine.tick();
    const draw = () => engine.render('Pane');
    const command = async () => (await engine.command('duet', 'verify')).text;
    const select = async id => engine.press(await draw(), `task-${id}`);
    await select(sid);
    const previous = await draw();
    assert.ok(byKey(previous, 'verify'));
    includes(await command(), words.en.same);
    await engine.command('duet', 'demo');
    includes(await command(), words.en.same);
    assert.deepEqual(calls.splice(0), [sid, topic], 'a demo does not show the previously selected task');
    await engine.command('duet');
    await select(foreign);
    fs.writeFileSync(path.join(stateHome, foreign, 'state.json'), '{');
    includes(await command(), words.en.same);
    assert.deepEqual(calls, [topic]);
    write({ phase: 'awaiting-author', updatedAt: ago(2_000), owner: 'other' }, '20991231-123459-abcd');
    await engine.tick();
    await select(sid);
    assert.equal(byKey(await draw(), 'verify'), undefined);
    await engine.press(previous, 'verify');
    assert.deepEqual(calls, [topic], 'a stale button must not compare a superseded review');
    includes(await command(), words.en.same);
    assert.deepEqual(calls, [topic, topic]);
    write({ ...done(), cwd: linked, approval: { ...approval, head: undefined } }, topic);
    await engine.tick();
    assert.equal(await command(), words.en.none);
    assert.equal(calls.length, 2);
    write({ phase: 'discarded', updatedAt: ago(1_000), owner: 'other' }, '20991231-123459-abcd');
    await engine.tick();
    assert.ok(byKey(await draw(), 'verify'), 'closing the newer review makes the earlier approval available again');
    includes(await command(), words.en.same);
    assert.equal(calls.at(-1), sid);
  });

  await test('a recent warning never replaces the next completed review in the same folder', async () => {
    const { engine, write, sid } = await languageEngine({ language: 'en' });
    write({ ...done(other), createdAt: ago(180_000) });
    await engine.tick();
    includes(paneText(await engine.render('Pane')), words.en.chip);
    write({ ...done(), createdAt: ago(60_000), updatedAt: ago(10_000) }, 'next');
    await engine.tick();
    const pane = await engine.render('Pane');
    assert.ok(byKey(pane, 'verify'));
    includes(paneText(byKey(pane, 'task-' + sid)), words.en.chip);
    assert.equal(byKey(pane, 'needs-a-look'), undefined);
  });

  await test('older approvals and other kinds never offer the button, and a missing host folder keeps the pane readable', async () => {
    const { engine, write } = await languageEngine({ language: 'en' }, {}, undefined, { cwd: undefined });
    const draw = async fields => {
      write({ ...done(other), ...fields });
      await engine.tick();
      return engine.render('Pane');
    };
    includes(paneText(await draw({})), words.en.chip);
    const old = ago(13 * 3_600_000);
    const late = await draw({ updatedAt: old, approval: { ...approval, at: old } });
    includes(paneText(late), words.en.button);
    for (const fields of [
      { approval: { ...approval, head: undefined } }, { phase: 'awaiting-author' },
      { kind: 'plan' }, { kind: 'file' }, { kind: 'build', subject: { repo, branch: 'test' } },
    ]) {
      const pane = await draw(fields);
      assert.equal(byKey(pane, 'verify'), undefined);
      assert.ok(!paneText(pane).includes(words.en.chip));
    }
  });
}
