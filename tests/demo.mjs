// The demo and a real task in one window: tests/mod.mjs runs these on its stand-in engine.
// The pane must follow a task this window has just started, and nothing else may take it away from the demo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, lines, nodes } from './mod-engine.mjs';

export async function testDemo({ test, languageEngine, localeTables, compiled, ago, issue, escalation, repo, elsewhere, waitFor, cells }) {
  const text = tree => lines(tree).join('\n');
  const byKey = (tree, key) => nodes(tree).find(node => node.props.key === key);
  const draw = (engine, options = {}) => engine.render('Pane', { surface: 'terminal', bodyColumns: 76, ...options });
  const isDemo = async engine => !!byKey(await draw(engine), 'leave-demo');
  // The row the pane leads with, when it lists several tasks.
  const leads = async engine => nodes(await draw(engine)).find(n => n.type === 'Button' && /^task-/.test(n.props.key) && n.props.label.startsWith('▸'))?.props.key.slice(5);
  const older = '20991231-000001-abcd', mine = '20991231-000009-abcd', next = '20991231-000011-abcd'; // in the order they start
  const round = (n, verdict = 'revise') => ({ n, verdict, startedAt: ago(9_000), finishedAt: ago(0), open: 1, parked: 0 });
  const fresh = (fields = {}) => ({
    createdAt: ago(0), round: 0, rounds: [], issues: {}, decision: null, phase: 'awaiting-codex', pending: { round: 1, startedAt: ago(0) }, ...fields,
  });
  // Every state in which a poll can first meet the new task. A fast answer or a failure can beat it.
  const stages = {
    queued: () => fresh({ phase: 'queued', pending: { round: 1, queuedAt: ago(0) } }),
    running: () => fresh(),
    answered: () => fresh({ phase: 'awaiting-author', round: 1, rounds: [round(1)], pending: null, issues: { C1: issue('C1', 'open') },
      decision: { action: 'continue', reason: 'Open issues remain', issues: [] } }),
    escalated: () => fresh({ ...escalation('C3'), round: 1, rounds: [round(1)], pending: null, issues: { C3: { ...issue('C3', 'open'), disputes: 2 } } }),
    done: () => fresh({ phase: 'done', round: 1, rounds: [round(1, 'approve')], pending: null, decision: { action: 'done', reason: 'x', issues: [] } }),
    failed: () => fresh({ phase: 'codex-failed', pending: { round: 1, startedAt: ago(0), error: 'the engine stopped' } }),
  };
  const shows = { queued: /Queued/i, running: /Running/, answered: /Claude’s turn/, escalated: /decision/i, done: /Done|approved/i, failed: /the engine stopped/ };
  // A row that wraps puts its gap, an empty line, between its parts. The rows above the fold have none to spare.
  const noEmptyLine = (pane, columns, label) => {
    for (const row of nodes(pane)) {
      const parts = row.children?.flat().filter(child => child?.type) ?? [];
      if (row.type !== 'Box' || !row.props.gap || row.props.flexDirection === 'column' || !parts.some(part => /^(leave-demo|demo-proof)$/.test(part.props.key))) continue;
      const shown = parts.map(part => part.type === 'Button' ? `[ ${part.props.label} ]` : text(part)).join(' ');
      const width = cells(shown) + (shown.match(/\p{Emoji_Presentation}/gu) ?? []).length; // the hourglass takes two cells
      assert.ok(width <= columns, `${label}: ${width} cells in ${columns}`);
    }
  };
  const runner = (stateHome, id) => fs.writeFileSync(path.join(stateHome, id, 'lock'), '42424242'); // a runner that lives

  await test('a task started in this window takes the pane from the demo, whatever state it is first seen in', async () => {
    for (const [stage, fields] of Object.entries(stages)) for (const answer of ['', '1', '2']) for (const rejectRich of [false, 'validation']) {
      const label = `${stage}, answer ${answer || 'none'}, ${rejectRich ? 'plain' : 'rich'}`;
      const { engine, write, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
      await engine.command('difftwice', 'demo');
      const old = await draw(engine);
      if (answer) await engine.hotkey(old, answer);
      if (answer !== '2') await engine.command('difftwice', 'doctor');
      await engine.tick();
      assert.ok(await isDemo(engine), `${label}: nothing real has started yet`);

      write(fields(), mine);
      runner(stateHome, mine);
      await engine.tick();
      const pane = await draw(engine);
      const seen = text(pane);
      assert.equal(byKey(pane, 'leave-demo'), undefined, `${label}: ${seen}`);
      assert.doesNotMatch(seen, /anna@example\.com|sample data|acme\/contacts-import/, label);
      assert.match(seen, shows[stage], label);
      assert.ok(!engine.atoms.get('difftwice:focus'), `${label}: the person has picked nothing, and nothing is picked for them`);
      if (stage === 'queued') assert.doesNotMatch(seen, /Running/, 'a waiting task is not drawn as a running one');
      assert.match(text(await draw(engine, { placement: 'widget' })), /Code review/);
      assert.doesNotMatch(text(await draw(engine, { placement: 'widget' })), /Demo/, label);

      // A press that left the old card before the switch arrives now.
      const before = structuredClone([engine.atoms.get('difftwice:escalations'), engine.submitted]);
      if (!answer) for (const digit of ['1', '2']) await engine.hotkey(old, digit);
      for (const button of nodes(old).filter(n => n.type === 'Button' && /^demo-/.test(n.props.key))) await engine.press(old, button.props.key);
      assert.equal(await isDemo(engine), false, `${label}: a late press must not bring the demo back`);
      assert.deepEqual([engine.atoms.get('difftwice:escalations'), engine.submitted], before, `${label}: a late press must not answer the real question`);
    }
  });

  await test('the choices of the demo and of a real card never share a key', async () => {
    // A surface finds a button again by its key after a redraw, so a shared key could carry a late press into a real answer.
    const { engine, write } = await languageEngine({ language: 'en' });
    const keys = tree => nodes(tree).filter(n => n.type === 'Button' && n.props.hotkey).map(n => n.props.key);
    await engine.command('difftwice', 'demo');
    const choices = keys(await draw(engine));
    assert.equal(choices.length, 2);
    await engine.hotkey(await draw(engine), '1');
    choices.push(...keys(await draw(engine)));
    write(stages.escalated(), mine);
    await engine.tick();
    const real = keys(await draw(engine));
    assert.equal(real.length, 2);
    for (const key of real) assert.ok(!choices.includes(key), key);
  });

  await test('the demo stays when nothing new has started in this window', async () => {
    const other = '20991231-000010-abcd', old = '20250101-000000-abcd';
    const cases = {
      'an older task moves to its next round': async ({ write, engine, stateHome }) => {
        write({ createdAt: ago(3_600_000), phase: 'awaiting-author' }, mine);
        await engine.tick();
        await engine.command('difftwice', 'demo');
        write({ createdAt: ago(3_600_000), phase: 'awaiting-codex', pending: { round: 2, startedAt: ago(0) } }, mine);
        runner(stateHome, mine);
      },
      'an old ledger turns up late': async ({ write }) => write({ ...stages.answered(), createdAt: ago(86_400_000) }, old),
      'a review began just before the demo and the folder could not be listed': async ({ write, engine, stateHome }) => {
        write({ ...fresh(), createdAt: ago(20_000) }, mine);
        runner(stateHome, mine);
        engine.atoms.set('difftwice:demo', { ...engine.atoms.get('difftwice:demo'), known: [] });
      },
      'the clock was ahead when an older review began': async ({ write, engine, stateHome }) => {
        write({ ...fresh(), createdAt: ago(-3_600_000) }, mine);
        runner(stateHome, mine);
        await engine.command('difftwice', 'demo');
      },
      'a ledger does not say when it was made': async ({ write }) => write({ ...stages.answered(), createdAt: undefined }, other),
      'another window reviews the same folder': async ({ write, stateHome }) => { write({ ...fresh(), owner: 'claude-other' }, other); runner(stateHome, other); },
      'a ledger names no window': async ({ write, stateHome }) => { write({ ...fresh(), owner: undefined }, other); runner(stateHome, other); },
      'the start is not past its own checks': async ({ write }) => write(fresh({ phase: 'starting', pending: undefined }), other),
      'the start was refused and its folder is gone': async ({ write, stateHome, engine }) => {
        write(fresh({ phase: 'starting', pending: undefined }), other);
        await engine.tick();
        fs.rmSync(path.join(stateHome, other), { recursive: true });
      },
      'the commands around a review': async ({ engine }) => {
        for (const args of ['doctor', 'verify', 'close', 'sound off', 'code', 'dmo', 'demo extra']) await engine.command('difftwice', args);
        await engine.bash('"/x/scripts/difftwice.mjs" start --kind code');
        await engine.bash('"/x/scripts/difftwice.mjs" status');
      },
    };
    for (const [name, act] of Object.entries(cases)) for (const rejectRich of [false, 'validation']) {
      const made = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich });
      await made.engine.command('difftwice', 'demo');
      await act(made);
      await made.engine.tick();
      await made.engine.tick();
      assert.ok(await isDemo(made.engine), name);
      assert.notEqual(made.engine.atoms.get('difftwice:focus'), other, name);
    }
  });

  await test('a demo opened over a running review keeps it in sight, one press away', async () => {
    for (const [language, locale] of Object.entries(localeTables)) for (const rejectRich of [false, 'validation']) {
      const { engine, write, stateHome } = await languageEngine({ language }, {}, undefined, { rejectRich });
      const label = path.basename(repo);
      for (const cwd of [path.join(elsewhere, 'a-long-project-name-'.repeat(6)), repo]) {
        write({ ...fresh(), createdAt: ago(60_000), cwd }, mine);
        runner(stateHome, mine);
        await engine.tick();
        if (cwd !== repo) await engine.command('difftwice', 'demo');
        if (!rejectRich) for (const bodyColumns of [40, 44, 60, 76, 100]) noEmptyLine(await draw(engine, { bodyColumns }), bodyColumns, `${language}, ${bodyColumns} columns`);
      }
      for (const answer of ['', '1']) {
        if (answer) await engine.hotkey(await draw(engine), answer);
        await engine.tick();
        const pane = await draw(engine);
        assert.ok(byKey(pane, 'leave-demo'), language);
        const real = byKey(pane, 'demo-real-task');
        assert.ok(real && real.props.label.includes(label), `${language}: ${text(pane)}`);
        const order = nodes(pane).map(n => n.props.key);
        assert.ok(order.indexOf('demo-real-task') < order.indexOf('esc-C3'), 'above the card, where a small window shows it');
        assert.ok(text(await draw(engine, { placement: 'widget' })).includes(label), language);
        assert.ok(text(pane).includes(locale.demo.notice), text(pane));
      }
      // The pane may have been left on a finished task: the running one is still the one to name.
      write({ ...stages.done(), createdAt: ago(3_600_000), cwd: elsewhere }, '20991231-000001-abcd');
      await engine.tick();
      engine.atoms.set('difftwice:focus', '20991231-000001-abcd');
      assert.ok(byKey(await draw(engine), 'demo-real-task').props.label.includes(label), language);
      await engine.press(await draw(engine), 'demo-real-task');
      assert.equal(await isDemo(engine), false);
      assert.equal(engine.atoms.get('difftwice:focus'), mine);
      // The person goes back to the demo on purpose. The same task must not close it again.
      await engine.command('difftwice', 'demo');
      write({ ...stages.answered(), createdAt: ago(60_000) }, mine);
      await engine.tick();
      assert.ok(await isDemo(engine), 'its answer is not a new task');
      await engine.command('difftwice');
      assert.equal(await isDemo(engine), false, 'leaving by hand still works');
    }
  });

  await test('one press after either choice shows the failed check and its passing rerun beside the result', async () => {
    for (const [language, locale] of Object.entries(localeTables)) for (const bodyColumns of [44, 76, 100]) for (const digit of ['1', '2']) {
      const label = `${language}, ${bodyColumns} columns, choice ${digit}`;
      const { engine } = await languageEngine({ language });
      const pane = (bodyRows = 6) => draw(engine, { bodyColumns, bodyRows, placement: 'inline' });
      await engine.command('difftwice', 'demo');
      assert.equal(byKey(await pane(), 'demo-proof'), undefined, `${label}: nothing competes with the two choices`);
      await engine.hotkey(await pane(), digit);
      const closed = await pane();
      const proof = `C1 · ${locale.recheckRow.passed(1, 1, 0)}`;
      const button = byKey(closed, 'demo-proof');
      assert.equal(button.props.label, `▸ ${proof}`, label);
      assert.ok(cells(`3: [ ${button.props.label} ]`) <= bodyColumns, label);
      noEmptyLine(closed, bodyColumns, label);
      const said = text(closed);
      assert.ok(said.indexOf(proof) > said.indexOf(locale.demo.decided) && said.indexOf(proof) < said.indexOf('/difftwice doctor'), said);
      assert.doesNotMatch(said, /IndexError/, label);

      await engine.hotkey(closed, '3');
      const open = await pane();
      const short = text(byKey(open, 'demo-proof-runs')).split('\n');
      assert.match(short.join('\n'), /^.*test_empty_csv.*IndexError.*\npytest -q -k test_empty_csv \(exit 1\)\n.*\(?exit 0/, label);
      assert.ok(!short.some(line => /Claude|Codex/.test(line)), 'a small window keeps to the two runs');
      assert.match(text(byKey(await pane(20), 'demo-proof-runs')), /IndexError[^]*\(exit 1\)[^]*Claude[^]*exit 0[^]*Codex/, label);
      assert.equal(byKey(open, 'demo-proof-hint'), undefined);
      assert.ok(text(open).indexOf('IndexError') < text(open).indexOf('/difftwice doctor'), 'beside the result, not down in the list');
      await engine.hotkey(open, '3');
      assert.equal(byKey(await pane(), 'demo-proof-runs'), undefined);
      // The list of issues below keeps the same evidence, and a new demo starts folded.
      await engine.press(await pane(), 'fold-:demo::C1');
      assert.match(text(byKey(await pane(), 'issue-C1')), /IndexError[^]*exit 1[^]*exit 0/);
      await engine.hotkey(await pane(), '3');
      await engine.command('difftwice', 'demo');
      await engine.hotkey(await pane(), digit);
      assert.equal(byKey(await pane(), 'demo-proof-runs'), undefined, label);
      assert.equal(engine.submitted.length, 0);
    }
  });

  await test('a surface without folds writes out the recheck after the choice', async () => {
    for (const [language, locale] of Object.entries(localeTables)) for (const digit of ['1', '2']) {
      const { engine } = await languageEngine({ language }, {}, undefined, { rejectRich: 'validation' });
      await engine.command('difftwice', 'demo');
      await engine.press(await draw(engine), digit === '1' ? 'demo-pick-codex-C3' : 'demo-pick-claude-C3');
      const pane = await draw(engine);
      assert.equal(byKey(pane, 'demo-proof'), undefined);
      const said = text(pane);
      assert.ok(said.indexOf(`C1 · ${locale.recheckRow.passed(1, 1, 0)}`) < said.indexOf('/difftwice doctor'), said);
      assert.match(text(byKey(pane, 'issue-C1')), /IndexError[^]*test_empty_csv \(exit 1\)[^]*exit 0/);
    }
  });

  await test('two windows on one folder: only the one that started the review leaves its demo', async () => {
    const { engine, write, stateHome } = await languageEngine({ language: 'en' });
    const second = await boot(compiled, { options: { language: 'en' }, cwd: repo, sessionId: 'claude-other', env: { HOME: elsewhere, DIFFTWICE_HOME: stateHome } });
    for (const window of [engine, second]) await window.command('difftwice', 'demo');
    write(fresh(), mine);
    runner(stateHome, mine);
    for (const window of [engine, second]) await window.tick();
    assert.equal(await isDemo(engine), false);
    assert.ok(await isDemo(second));
  });

  await test('a start refused in its first moments brings the demo back as it was, and only then', async () => {
    for (const [name, act, back] of [
      ['refused', async () => {}, true],
      ['refused after a failure was seen', async ({ write, engine }) => { write(stages.failed(), mine); await engine.tick(); }, true],
      ['the person has picked that very task', async ({ engine }) => engine.press(await draw(engine), `task-${mine}`), true],
      ['the person has picked another task', async ({ engine }) => engine.press(await draw(engine), 'task-20991231-000001-abcd'), false],
      ['a round was finished', async ({ write, engine }) => { write(stages.answered(), mine); await engine.tick(); }, false],
    ]) {
      const made = await languageEngine({ language: 'en' });
      const { engine, write, stateHome } = made;
      write({ ...stages.answered(), createdAt: ago(3_600_000) }, '20991231-000001-abcd');
      await engine.tick();
      await engine.command('difftwice', 'demo');
      await engine.hotkey(await draw(engine), '2');
      write(fresh(), mine);
      runner(stateHome, mine);
      await engine.tick();
      assert.equal(await isDemo(engine), false, name);
      await act(made);
      fs.rmSync(path.join(stateHome, mine), { recursive: true });
      await engine.tick();
      assert.equal(await isDemo(engine), back, name);
      if (!back) continue;
      assert.match(text(await draw(engine)), /Your decision.*Claude.*0456/, 'with the choice already made');
      assert.equal(engine.atoms.get('difftwice:focus'), '');
      // The next start, this time with a sign-in, takes the pane again.
      write(fresh(), '20991231-000012-abcd');
      await engine.tick();
      assert.equal(await isDemo(engine), false, name);
    }
  });

  await test('a late press on an earlier demo does not answer the one opened after it', async () => {
    const { engine } = await languageEngine({ language: 'en' });
    await engine.command('difftwice', 'demo');
    const first = await draw(engine);
    await engine.command('difftwice');
    await engine.command('difftwice', 'demo');
    for (const digit of ['1', '2']) await engine.hotkey(first, digit);
    assert.ok(byKey(await draw(engine), 'demo-pick-codex-C3'), 'the question still stands');
    await engine.hotkey(await draw(engine), '2');
    assert.match(text(await draw(engine)), /Your decision.*0456/);
  });

  await test('a slow read cannot close a demo that was opened again after it began', async () => {
    let hold, release;
    const { engine, write, stateHome } = await languageEngine({ language: 'en' }, {}, undefined, {
      beforeRead: file => file.endsWith('/lock') ? hold : undefined,
    });
    await engine.command('difftwice', 'demo');
    write(fresh(), mine);
    runner(stateHome, mine);
    hold = new Promise(resolve => { release = resolve; });
    const reads = engine.reads.length;
    const slow = engine.tick();
    await waitFor(() => engine.reads.slice(reads).some(file => file.endsWith('/lock')));
    await engine.command('difftwice', 'demo'); // over the task that the slow read has already seen
    release();
    hold = undefined;
    await slow;
    assert.ok(await isDemo(engine), 'the second demo belongs to the person');
    await engine.tick();
    assert.ok(await isDemo(engine), 'and later reads leave it alone');
  });

  await test('of two tasks started over one demo the pane leads with the one that moved last, and a picked task stays picked', async () => {
    const { engine, write, stateHome } = await languageEngine({ language: 'en' });
    write({ ...stages.answered(), createdAt: ago(3_600_000) }, older);
    await engine.tick();
    await engine.command('difftwice', 'demo');
    for (const id of [next, mine]) {
      write(fresh(), id);
      runner(stateHome, id);
      await new Promise(resolve => setTimeout(resolve, 20)); // Linux can give two quick writes the same time
    }
    await engine.tick();
    assert.equal(await leads(engine), mine);
    write(stages.answered(), next);
    await engine.tick();
    assert.equal(await leads(engine), next, 'the usual order, as without a demo');
    await engine.press(await draw(engine), `task-${older}`);
    await engine.tick();
    assert.equal(await leads(engine), older, 'the switch happens once');
  });

  // Stop and verify act on the task the pane leads with. Each records the session it reaches.
  const window = async (rejectRich = false) => {
    const asked = [];
    const made = await languageEngine({ language: 'en' }, {}, undefined, { rejectRich, onProcess(argv) {
      if (argv[0] !== 'node' || !['stop', 'verify'].includes(argv[2])) return;
      asked.push(`${argv[2]} ${argv[argv.indexOf('--session') + 1]}`);
      return { exitCode: argv[2] === 'stop' ? 0 : 1, stdout: '', stderr: '' };
    } });
    const put = async (id, stage, extra) => {
      const fields = { ...stages[stage](), ...extra };
      if (fields.pending) fields.pending.stopRequests = true;
      if (stage === 'done') fields.approval = { at: ago(0), head: 'a'.repeat(40), tree: 'b'.repeat(40) };
      made.write({ ...fields, createdAt: ago(id === next ? -1_000 : 0) }, id);
      if (['queued', 'running'].includes(stage)) runner(made.stateHome, id); else fs.rmSync(path.join(made.stateHome, id, 'lock'), { force: true });
      await made.engine.tick();
    };
    const say = async args => [(await made.engine.command('difftwice', args)).text, asked.splice(0)];
    return { ...made, put, say };
  };

  await test('after the demo the next task takes the pane, Stop and verify, just as when the demo is closed by hand', async () => {
    for (const leave of ['by itself', 'by hand']) for (const rejectRich of [false, 'validation']) for (const stage of Object.keys(stages)) {
      const label = `the demo left ${leave}, then ${stage}, ${rejectRich ? 'plain' : 'rich'}`;
      const { engine, put, say } = await window(rejectRich);
      await engine.command('difftwice', 'demo');
      await engine.hotkey(await draw(engine), '2');
      if (leave === 'by hand') await engine.command('difftwice');
      await put(mine, 'running');
      assert.match(text(await draw(engine)), shows.running, label);
      await put(mine, 'done');
      assert.match(text(await draw(engine)), shows.done, label);

      await put(next, stage);
      const pane = await draw(engine);
      if (!rejectRich) assert.equal(await leads(engine), next, label);
      assert.match(text(pane), shows[stage], label);
      const widget = text(await draw(engine, { placement: 'widget' }));
      assert.match(widget, stage === 'failed' ? /Failed/ : shows[stage], label);
      if (stage !== 'done') for (const said of [text(pane), widget]) assert.doesNotMatch(said, /approved|no issues/, `${label}: the first approval is not its result`);

      const [stopped, reached] = await say('stop');
      const canStop = ['queued', 'running'].includes(stage);
      assert.match(stopped, canStop ? /Stopped round 1/ : /There is no Codex round to stop/, label);
      assert.deepEqual(reached, canStop ? [`stop ${next}`] : [], label);
      assert.deepEqual((await say('verify'))[1], stage === 'done' ? [`verify ${next}`] : [], label);
    }
  });

  await test('a task picked by hand after the demo stays in the pane, and Stop does not reach past it', async () => {
    for (const when of ['before the next task starts', 'while the next task runs']) {
      const { engine, put, say } = await window();
      await put(older, 'done');
      await engine.command('difftwice', 'demo');
      await put(mine, 'running');
      await put(mine, 'done');
      const pick = async () => engine.press(await draw(engine), `task-${mine}`);
      if (when.startsWith('before')) await pick();
      await put(next, 'running');
      if (when.startsWith('while')) await pick();
      for (const stage of ['running', 'failed']) {
        await put(next, stage);
        assert.equal(await leads(engine), mine, `${when}, ${stage}`);
        const [stopped, reached] = await say('stop');
        assert.match(stopped, /There is no Codex round to stop/);
        assert.deepEqual(reached, [], 'another task is running, but the person is not looking at it');
      }
      await engine.reset('after-clear', 'clear');
      await engine.tick();
      assert.equal(await leads(engine), mine, '/clear keeps the pick');
    }
  });

  await test('/clear does not bring back the task that closed the demo', async () => {
    const { engine, put } = await window();
    await engine.command('difftwice', 'demo');
    for (const stage of ['running', 'done']) await put(mine, stage);
    await engine.reset('after-clear', 'clear');
    await put(next, 'failed', { owner: 'after-clear' });
    assert.equal(await leads(engine), next);
  });

  await test('the line of the demo leads back to the running task and leaves the pane free for the next one', async () => {
    const { engine, put } = await window();
    await put(mine, 'running');
    await engine.command('difftwice', 'demo');
    await engine.press(await draw(engine), 'demo-real-task');
    assert.equal(await isDemo(engine), false);
    assert.match(text(await draw(engine)), shows.running);
    await put(mine, 'done');
    await put(next, 'running');
    assert.equal(await leads(engine), next);

    // Another task moves between the drawing and the press. The button still opens the task it names.
    await engine.command('difftwice', 'demo');
    const drawn = await draw(engine);
    await put(older, 'running');
    await engine.press(drawn, 'demo-real-task');
    assert.equal(await leads(engine), next);
  });

  await test('a refused start gives back the demo and the task picked before it', async () => {
    const { engine, put, stateHome } = await window();
    for (const id of [older, next]) await put(id, 'done');
    await engine.press(await draw(engine), `task-${older}`);
    await engine.command('difftwice', 'demo');
    await put(mine, 'running');
    assert.equal(await leads(engine), mine);
    fs.rmSync(path.join(stateHome, mine), { recursive: true });
    await engine.tick();
    assert.ok(await isDemo(engine));
    await engine.command('difftwice');
    assert.equal(await leads(engine), older);
  });
}
