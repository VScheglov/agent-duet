// Exercise the pane and /difftwice verify on the same ledgers and stand-in engine as the rest of the mod.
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
    same: 'The approved files are unchanged in the working folder', changed: 'The working files hold another version:',
    rest: 'The remaining files are unchanged in the working folder', nothing: 'Nothing is staged for the commit yet',
    ready: 'What is staged matches the approved version · 2 files', part: '1 of 2 approved files is staged for the commit',
    whole: '2 of 2 approved files are staged for the commit', later: '1 of 3 remaining files is staged for the commit', last: '1 of 1 remaining file is staged for the commit',
    unstaged: 'Not staged yet:', extra: 'Staged without a review:',
    staged: 'Another version is staged for the commit:', unreviewed: 'Other edits, not reviewed:',
    hidden: 'Git hides local edits, and the review did not cover them:', unknown: 'Could not check whether Git hides local edits',
    checks: 'Review complete · 2 checks failed: npm test, node check.js', fourth: ' and 1 more',
    place: 'Review from another checkout:', noneHere: 'No finished code review for', nearby: 'Another checkout has one:', several: 'Other checkouts have one:',
    away: 'Everything approved was committed, but this branch differs in:', apart: 'This branch differs in:',
    press: 'To compare it, use the button in /difftwice',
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
    same: 'Одобренные файлы в рабочей папке не изменились', changed: 'В рабочей папке другая версия:',
    rest: 'Оставшиеся файлы в рабочей папке не изменились', nothing: 'К коммиту пока ничего не подготовлено',
    ready: 'К коммиту подготовлено то же, что одобрено · 2 файла', part: 'К коммиту подготовлен 1 из 2 одобренных файлов',
    whole: 'К коммиту подготовлено 2 из 2 одобренных файлов', later: 'К коммиту подготовлен 1 из 3 оставшихся файлов', last: 'К коммиту подготовлен 1 из 1 оставшегося файла',
    unstaged: 'Ещё не подготовлено:', extra: 'К коммиту подготовлены правки без ревью:',
    staged: 'К коммиту подготовлена другая версия:', unreviewed: 'Другие правки, без ревью:',
    hidden: 'Git скрывает правки, ревью их не видело:', unknown: 'Не удалось проверить, скрывает ли Git локальные правки',
    checks: 'Ревью окончено · упали 2 проверки: npm test, node check.js', fourth: ' и ещё 1',
    place: 'Ревью из другой рабочей копии:', noneHere: 'нет законченного ревью кода', nearby: 'Есть в другой рабочей копии:', several: 'Есть в других рабочих копиях:',
    away: 'Всё одобренное было закоммичено, но в этой ветке другая версия:', apart: 'В этой ветке другая версия:',
    press: 'Чтобы сверить его, нажми кнопку в /difftwice',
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
    same: '工作目录中已批准的文件没有改动', changed: '工作目录中是另一个版本：',
    rest: '工作目录中剩余的文件没有改动', nothing: '还没有暂存任何内容',
    ready: '暂存的内容与批准的版本一致 · 2 个文件', part: '已暂存 2 个已批准文件中的 1 个',
    whole: '已暂存 2 个已批准文件中的 2 个', later: '已暂存 3 个剩余文件中的 1 个', last: '已暂存 1 个剩余文件中的 1 个',
    unstaged: '尚未暂存：', extra: '已暂存但未经审查：',
    staged: '暂存的是另一个版本：', unreviewed: '其他未经审查的改动：',
    hidden: 'Git 隐藏了本地改动，审查未包含：', unknown: '无法检查 Git 是否隐藏了本地改动',
    checks: '审查完成 · 2 项检查失败：npm test、node check.js', fourth: '，另有 1 个',
    place: '来自另一个工作树的审查：', noneHere: '没有已完成的代码审查', nearby: '其他工作树中有：', several: '其他工作树中有：',
    away: '已批准的内容都提交过，但当前分支上这些文件不同：', apart: '当前分支上这些文件不同：',
    press: '要比对它，请点击 /difftwice 中的按钮',
    none: '此项目没有可供比对的已批准代码审查。', failed: '无法比对：',
  },
};

const listed = (...paths) => ({ count: paths.length, paths });
// By default one approved file is left and nothing is staged. The next commit takes whatever the lists say is staged.
const response = (files = {}, commit = null) => {
  const all = { changed: listed(), ready: 0, missing: listed('one.ts'), staged: listed(), extra: listed(),
    unreviewed: listed(), apart: listed(), rest: false, hidden: listed(), ...files };
  const index = all.index ?? all.ready + (all.staged?.count ?? 0) + (all.extra?.count ?? 0);
  const exact = all.ready > 0 && index === all.ready && ![all.missing, all.staged, all.apart].some(l => l?.count);
  return { exitCode: 0, stderr: '', stdout: JSON.stringify({ commit, news: false, files: { index, exact, ...all } }) };
};
const includes = (text, ...values) => {
  for (const value of values) assert.ok(text.includes(value), `missing ${value} in ${text}`);
};

export async function testCommitPane({ test, languageEngine, ago, paneText, byKey, waitFor, repo, elsewhere, TWICE }) {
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
        const elsewhere = await draw({ ...full, single: false, away: listed('api.ts') });
        includes(paneText(elsewhere), t.away, 'api.ts', t.button);
        if (!rejectRich) assert.ok(!nodes(elsewhere).some(n => n.props.color === 'success' && paneText(n).includes(t.away)));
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
          { ...full, same: 0, total: 0 }, { ...full, same: 0, left: listed('a', 'b', 'c') }, { ...full, away: true }, { ...full, away: listed() }]) {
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

    await test(`${language}: the button and /difftwice verify share one comparison, its age, priorities and errors`, async () => {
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
      const command = async () => (await engine.command('difftwice', 'verify')).text;
      includes((await engine.command('difftwice', 'help')).text, '/difftwice verify');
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
      release(response({ unreviewed, changed: listed('edited.ts'), staged: listed('staged.ts') }));
      await Promise.all([first, again]);
      await engine.tick();
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].argv, ['node', TWICE, 'verify', '--session', sid, '--json']);
      assert.equal(calls[0].options.env.DIFFTWICE_HOME, stateHome);
      const result = await draw();
      includes(paneText(result), t.changed, 'edited.ts', t.staged, 'staged.ts', t.unreviewed, 'notes.md', t.justNow);
      warning(result, t.changed);
      warning(result, t.staged);
      dim(result, t.unreviewed);
      dim(result, t.justNow);
      const button = byKey(result, 'verify');
      assert.equal(nodes(result).find(n => n.children.includes(button))?.props.gap, 'sm');
      assert.ok(!paneText(result).includes(t.same));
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
        assert.doesNotMatch(paneText(await draw()), /edited\.ts|staged\.ts|notes\.md/);
      } finally { Date.now = now; }

      for (const [commit, files, expected] of [
        [null, { unreviewed }, [t.same, t.unreviewed]],
        [partial, { changed: listed('README.md'), unreviewed }, [t.partial, t.missing, t.changed, t.unreviewed]],
        [other, { unreviewed, rest: true }, [t.other, 'edited.ts', t.review, t.unreviewed]],
        [stale, { rest: true }, [t.stale, 'old.ts', t.fix]],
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
            for (const claim of [t.same, t.rest, t.changed]) assert.ok(!text.includes(claim), text);
            const file = commit.other.paths[0] ?? commit.stale.paths[0];
            assert.equal(text.indexOf(file), text.lastIndexOf(file), text);
          }
          if (!commit) assert.ok(!text.includes(t.staged), text);
        }
        if (!commit) assert.ok(nodes(pane).some(n => n.props.color === 'success' && paneText(n).includes(t.same)));
      }

      for (const damaged of [{ ready: undefined }, { ready: -1 }, { index: -1 }, { rest: undefined }, { missing: undefined },
        { exact: undefined }, { exact: 1 }, { apart: undefined },
        { extra: { count: 1, paths: [] } }, { hidden: undefined }]) {
        next = () => response(damaged);
        includes(await command(), t.failed);
      }
      next = () => ({ exitCode: 1, stderr: 'Git\nfailed', stdout: '' });
      const error = await command();
      includes(error, t.failed, 'Git failed');
      assert.doesNotMatch(error, /\n/);
      await engine.press(await draw(), 'verify');
      includes(paneText(await draw()), t.failed, 'Git failed');
      next = () => { write(done(full)); return response({ missing: listed() }, full); };
      const settled = await command();
      includes(settled, t.exact);
      assert.ok(!settled.includes(t.same));
      await engine.tick();
      assert.equal(byKey(await draw(), 'verify'), undefined);
      const before = calls.length;
      await engine.press(pane, 'verify');
      assert.equal(calls.length, before, 'a stale button cannot start a second check of a settled review');
      assert.equal(await command(), `✓ ${t.exact}`, 'the command still answers after the button goes away');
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

  for (const [language, t] of Object.entries(words)) {
    await test(`${language}: every state of the next commit has its own words, and only an exact match is green`, async () => {
      let files, commit, owner, rounds;
      const { engine, write } = await languageEngine({ language }, {}, undefined, {
        onProcess(argv) {
          if (argv[2] !== 'verify') return;
          write({ ...done(commit, owner), ...(rounds && { rounds }) });
          return response(files, commit);
        },
      });
      const some = { ...full, total: 5, same: 2, left: listed('c.ts', 'd.ts', 'e.ts') };
      const unchanged = [t.same, 'success'], helper = listed('helper.ts'), none = listed();
      const cases = [
        [{ missing: listed('main.ts', 'helper.ts') }, null, unchanged, [t.nothing, 'dim']],
        [{ ready: 1, missing: helper }, null, unchanged, [t.part], [t.unstaged, '', 'helper.ts']],
        [{ ready: 2, missing: none }, null, unchanged, [t.ready, 'success']],
        [{ ready: 1, missing: none, staged: helper }, null, unchanged, [t.part], [t.staged, 'warning', 'helper.ts']],
        [{ ready: 2, missing: none, extra: listed('stray.ts') }, null, unchanged, [t.whole], [t.extra, 'warning', 'stray.ts']],
        [{ ready: 2, missing: none, changed: helper }, null, [t.changed, 'warning', 'helper.ts'], [t.ready, 'success']],
        [{ ready: 1, missing: listed('d.ts', 'e.ts'), rest: true }, some, [t.rest, 'success'], [t.later], [t.unstaged, '', 'e.ts']],
        // A merge in progress stages other files too, so the commit is not only the approved version.
        [{ index: 5, ready: 2, missing: none, unreviewed: listed('theirs.ts') }, null, unchanged, [t.whole], [t.unreviewed, 'dim', 'theirs.ts']],
        [{ missing: none, extra: listed('next.ts'), unreviewed: listed('notes.md') }, full,
          [t.extra, 'dim', 'next.ts'], [t.unreviewed, 'dim', 'notes.md']],
        // The branch holds another version of a reviewed file, so the next commit cannot complete it.
        [{ ready: 1, missing: none, apart: listed('api.ts'), rest: true }, some, [t.rest, 'success'], [t.last], [t.apart, '', 'api.ts']],
        // Committed on another branch and being committed again here. The record already names the difference.
        [{ ready: 1, missing: helper, extra: listed('stray.ts'), apart: listed('api.ts') }, { ...full, single: false, away: listed('api.ts') },
          unchanged, [t.part], [t.unstaged, '', 'helper.ts'], [t.extra, 'warning', 'stray.ts']],
        [{ ready: 2, missing: none, hidden: listed('local.ini') }, null, unchanged, [t.ready, 'success'], [t.hidden, 'dim', 'local.ini']],
        [{ ready: 2, missing: none, hidden: null }, null, unchanged, [t.ready, 'success'], [t.unknown, 'dim']],
      ];
      const marks = { success: '✓ ', warning: '⚠️ ' };
      for (const [state, record, ...rows] of cases) {
        [files, commit, owner] = [state, record, false];
        write(done(commit));
        await engine.tick();
        const answer = (await engine.command('difftwice', 'verify')).text.split('\n');
        // The command puts file warnings before commit details. The pane keeps the working files together.
        let warningIndex = 0, infoIndex = answer.length - rows.filter(([, tone]) => tone !== 'warning').length;
        const drawn = nodes(await engine.render('Pane', { bodyColumns: 100 })).filter(n => String(n.props.key).startsWith('working-'));
        assert.equal(drawn.length, rows.length, drawn.map(paneText).join('\n'));
        for (const [i, [word, tone = '', file = '']] of rows.entries()) {
          const line = answer[tone === 'warning' ? warningIndex++ : infoIndex++];
          assert.ok(line.startsWith((marks[tone] ?? '') + word) && line.endsWith(file), answer.join('\n'));
          assert.ok(paneText(drawn[i]).startsWith((tone === 'success' ? '✓ ' : '') + word) && paneText(drawn[i]).endsWith(file), paneText(drawn[i]));
          assert.equal(drawn[i].props.color, marks[tone] ? tone : undefined);
          assert.equal(!!drawn[i].props.dimColor, tone === 'dim');
        }
        // Nobody approved a result that the owner accepted as is.
        owner = true;
        write(done(commit, owner));
        assert.doesNotMatch((await engine.command('difftwice', 'verify')).text, t.noApproval);
      }
      // Matching files say nothing about the checks. The pane already has them in its title.
      const checks = ['npm test', 'node check.js', 'node c.js', 'node d.js'].map((command, i) => ({ command, note: '',
        outcome: i ? 'failed' : 'passed', confirmation: i ? 'confirmed' : 'contradicted', event: { command, exit_code: 1, status: 'failed' } }));
      [files, commit, owner] = [{ ready: 2, missing: none }, null, false];
      const verify = async (n, asIs) => {
        rounds = [{ n: 1, verdict: 'approve', verification: { label: 'partial', checks: checks.slice(0, n), gaps: [] } }];
        write({ ...done(null, asIs), rounds });
        await engine.tick();
        return (await engine.command('difftwice', 'verify')).text.split('\n').slice(0, -2).join('\n');
      };
      assert.equal(await verify(2), `⚠️ ${t.checks}`);
      assert.ok(!paneText(await engine.render('Pane')).includes(t.checks));
      assert.ok((await verify(4)).endsWith('node c.js' + t.fourth), await verify(4));
      assert.equal(await verify(2, true), '', 'the owner has already accepted these failures');
      files = { ready: 1, missing: none, staged: helper };
      rounds = [{ n: 1, verdict: 'approve', verification: { label: 'static-analysis-only', gaps: [],
        checks: [{ command: 'npm run lint', outcome: 'skipped', confirmation: 'skipped', note: 'no config', exit_code: 2 }],
        unreported: [{ index: 0, command: 'npm test', exit_code: 3 }] } }];
      write({ ...done(null), rounds, result: { by: 'reviewer', resolved: 0, withdrawn: 0, open: 0, sentBack: 0, ran: 1, passed: 0 } });
      await engine.tick();
      const answer = (await engine.command('difftwice', 'verify')).text.split('\n');
      assert.ok(answer[0].startsWith('⚠️ ' + t.staged), answer.join('\n'));
      assert.ok(answer[1].startsWith('⚠️ '));
      assert.equal(answer[2], { en: 'agy did not report: npm test (exit 3)', ru: 'agy не сообщил: npm test (exit 3)',
        zh: 'agy 未报告：npm test（exit 3）' }[language]);
      assert.equal(answer[3], { en: 'agy marked as skipped: npm run lint (exit 2) — no config', ru: 'agy отметил как пропущенную: npm run lint (exit 2) — no config',
        zh: 'agy 标记为已跳过：npm run lint（exit 2） — no config' }[language]);
      assert.equal(answer[4], { en: 'agy approved · no issues found', ru: 'agy одобрил · замечаний нет',
        zh: 'agy 已批准 · 没有发现问题' }[language]);
      assert.ok(answer[5].startsWith('✓ ' + t.same));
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

  await test('/difftwice verify compares this checkout, or the review picked in the list, and only names a neighbor', async () => {
    const calls = [];
    const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
      onProcess(argv) {
        if (argv[2] !== 'verify') return;
        calls.push(argv[argv.indexOf('--session') + 1]);
        return response();
      },
    });
    const { same, place, noneHere, nearby, press, none } = words.en;
    const linked = path.join(stateHome, '.topic');
    fs.mkdirSync(linked);
    fs.writeFileSync(path.join(linked, '.git'), `gitdir: ${repo}/.git/worktrees/topic\n`);
    const topic = '20991231-123457-abcd', foreign = '20991231-123458-abcd';
    write({ ...done(), approval: { ...approval, head: null } });
    write({ ...done(), cwd: linked, updatedAt: ago(60_000), approval: { ...approval, at: ago(60_000) } }, topic);
    write({ ...done(), cwd: elsewhere, updatedAt: ago(30_000), approval: { ...approval, at: ago(30_000) } }, foreign);
    await engine.tick();
    const draw = () => engine.render('Pane');
    const command = async () => (await engine.command('difftwice', 'verify')).text;
    const select = async id => engine.press(await draw(), `task-${id}`);
    const compared = (text, id, away) => {
      includes(text, same);
      assert.equal(text.startsWith(place), !!away, text);
      if (away) includes(text, away);
      assert.deepEqual(calls.splice(0), [id]);
    };
    compared(await command(), sid);
    engine.setCwd(path.join(repo, 'sub')); // nothing is picked yet: a folder inside the checkout is this checkout
    compared(await command(), sid);
    engine.setCwd(repo);
    // Once a worktree is removed, its folder resolves to the checkout above it. Its review is not ours.
    const removed = '20991231-123460-abcd', inside = path.join(repo, '.claude/worktrees/removed');
    write({ ...done(), cwd: inside, createdAt: ago(0), approval: { ...approval, at: ago(0) } }, removed);
    await engine.tick();
    compared(await command(), sid);
    engine.setCwd(linked);
    compared(await command(), topic);
    engine.setCwd(repo);
    fs.rmSync(path.join(stateHome, removed), { recursive: true });
    await engine.tick();
    await select(sid);
    const previous = await draw();
    assert.ok(byKey(previous, 'verify'));
    compared(await command(), sid);
    await engine.command('difftwice', 'demo');
    compared(await command(), sid);
    await engine.command('difftwice');
    // Picking the other checkout is a choice. Its answer says so, in the pane too.
    await select(topic);
    compared(await command(), topic, linked);
    await engine.press(await draw(), 'verify');
    includes(paneText(await draw()).replaceAll('\n', ''), place, linked);
    assert.deepEqual(calls.splice(0), [topic]);
    engine.setCwd(repo);
    await select(foreign);
    fs.writeFileSync(path.join(stateHome, foreign, 'state.json'), '{');
    compared(await command(), sid);
    write({ phase: 'awaiting-author', updatedAt: ago(2_000), owner: 'other' }, '20991231-123459-abcd');
    await engine.tick();
    await select(sid);
    assert.equal(byKey(await draw(), 'verify'), undefined);
    await engine.press(previous, 'verify');
    assert.deepEqual(calls, [], 'a stale button must not compare a superseded review');
    const neighbor = await command();
    includes(neighbor, noneHere, nearby, linked);
    assert.ok(!neighbor.includes(press), 'the pane shows another review, so its button is no help');
    assert.deepEqual(calls, [], 'an approval in another checkout says nothing about this one');
    engine.setCwd(linked);
    compared(await command(), topic);
    engine.setCwd(repo);
    const more = Array.from({ length: 3 }, (_, i) => {
      const folder = path.join(stateHome, `.more-${i}`), id = `20991231-12350${i}-abcd`;
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, '.git'), `gitdir: ${repo}/.git/worktrees/more-${i}\n`);
      write({ ...done(), cwd: folder, createdAt: ago(1_000 + i), approval: { ...approval, at: ago(1_000 + i) } }, id);
      return { folder, id };
    });
    const several = await command();
    includes(several, words.en.several, ...more.map(({ folder }) => folder), ' and 1 more');
    assert.ok(!several.includes(linked), several);
    for (const { id } of more) fs.rmSync(path.join(stateHome, id), { recursive: true });
    assert.deepEqual(calls, []);
    write({ ...done(), cwd: linked, approval: { ...approval, head: undefined } }, topic);
    await engine.tick();
    assert.equal(await command(), none);
    assert.deepEqual(calls, []);
    write({ phase: 'discarded', updatedAt: ago(1_000), owner: 'other' }, '20991231-123459-abcd');
    await engine.tick();
    assert.ok(byKey(await draw(), 'verify'), 'closing the newer review makes the earlier approval available again');
    compared(await command(), sid);
  });

  await test('after the demo /difftwice verify keeps to the checkout of this window, until the other review is picked by hand', async () => {
    const { same, place, noneHere, nearby, press } = words.en;
    for (const leave of ['by itself', 'by hand']) {
      const calls = [];
      const { engine, write, sid, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
        onProcess(argv) {
          if (argv[2] !== 'verify') return;
          calls.push(argv[argv.indexOf('--session') + 1]);
          return response();
        },
      });
      const linked = path.join(stateHome, '.topic'), topic = '20991231-223457-abcd';
      fs.mkdirSync(linked);
      fs.writeFileSync(path.join(linked, '.git'), `gitdir: ${repo}/.git/worktrees/topic\n`);
      engine.setCwd(linked);
      const draw = () => engine.render('Pane');
      const command = async () => (await engine.command('difftwice', 'verify')).text;
      const approved = (id, cwd) => write({ ...done(), cwd, createdAt: ago(id === topic ? -1_000 : 0), updatedAt: ago(0), approval: { ...approval, at: ago(0) } }, id);
      await engine.command('difftwice', 'demo');
      if (leave === 'by hand') await engine.command('difftwice');
      // This window starts with the main checkout, although it sits in the linked one.
      approved(sid, repo);
      await engine.tick();
      assert.equal(byKey(await draw(), 'leave-demo'), undefined, leave);
      const only = await command();
      includes(only, noneHere, nearby, repo, press);
      assert.deepEqual(calls, [], `${leave}: nobody picked the other checkout`);
      await engine.press(await draw(), 'verify');
      includes(paneText(await draw()).replaceAll('\n', ''), place, repo);
      assert.deepEqual(calls.splice(0), [sid], 'the button compares the review on the screen');

      approved(topic, linked);
      await engine.tick();
      const own = await command();
      includes(own, same);
      assert.ok(!own.includes(place), `${leave}: ${own}`);
      assert.deepEqual(calls.splice(0), [topic]);

      await engine.press(await draw(), `task-${sid}`);
      const away = await command();
      assert.ok(away.startsWith(place) && away.includes(repo), `${leave}: ${away}`);
      assert.deepEqual(calls.splice(0), [sid], 'a pick in the list is a choice');
    }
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
