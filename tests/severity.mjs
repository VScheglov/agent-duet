import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixture } from './safeguards.mjs';

const request_check = { status: 'matches', notes: 'Checked' };
const issue = (id, severity, status = 'open', reply = '') => ({ id, severity, status, reply });
const review = (...issues) => ({ verdict: 'approve', request_check, issues });
const submit = ['review', '--issues', '-'];
const fixed = (...ids) => ({ responses: ids.map(id => ({ id, action: 'fixed', note: 'Updated.' })) });

function build({ script, run }) {
  const turn = { reply: { summary: 'Updated.', request_check, ...fixed('C1', 'C2') } };
  fs.writeFileSync(script, JSON.stringify([{ reply: { summary: 'Added.', request_check } }, turn, turn]));
  run(['start', '--kind', 'build', '--subject', '-'], "# Fixture\n\n## Owner's request\n> Add a file.");
}

export async function severityTests(test) {
  const scenario = (name, fn) => test(name, () => {
    const x = fixture();
    try { fn(x); } finally { fs.rmSync(x.dir, { recursive: true, force: true }); }
  });

  await scenario('build: reject invalid severity and unexplained downgrades before saving any review', x => {
    build(x);
    const refuse = (item, error) => {
      const before = x.state();
      const message = x.run(submit, review(item), 2);
      assert.match(message, /C1: .*critical, high, medium, low/);
      assert.match(message, error);
      assert.deepEqual(x.state(), before);
      assert.equal(x.calls().length, before.round);
    };
    for (const value of [undefined, '  ']) refuse(issue('C1', value), /new open issue/);
    for (const value of ['urgent', 'constructor', ['high']]) refuse(issue('C1', value), /invalid severity/);
    x.run(submit, review(issue('C1', 'critical')));
    refuse(issue('C1', 'urgent', 'resolved'), /invalid severity/);
    refuse(issue('C1', 'medium'), /reply/);
    refuse(issue('C1', 'LOW', 'open', '  '), /reply/);
  });

  await scenario('build: missing severity keeps High blocking approval and preserves closing severities', x => {
    build(x);
    x.run(submit, review(issue('C1', 'high'), issue('C2', 'critical')));
    x.run(submit, review(issue('C1'), issue('C2', undefined, 'resolved')));
    assert.equal(x.state().phase, 'awaiting-review');
    assert.equal(x.state().issues.C1.severity, 'high');
    assert.equal(x.calls().length, 3);
    assert.match(x.run(submit, review(issue('C1', ' ', 'withdrawn'))), /Decision: DONE/);
    const report = x.run(['report']);
    assert.match(report, /C1 \| high .*withdrawn/);
    assert.match(report, /C2 \| critical .*resolved/);
    assert.doesNotMatch(report, /severity \w+ →/);
  });

  await scenario('build: normalize severity, record raises and reductions, and flag only open reductions at DONE', x => {
    build(x);
    x.run(submit, review(issue('C1', ' High '), issue('C2', ' LOW ')));
    const summary = x.run(submit, review(issue('C1', 'MeDium', 'open', 'Only affects help.'),
      issue('C2', ' CRITICAL ', 'resolved', 'Data loss confirmed and fixed.')));
    assert.match(summary, /Decision: DONE.*\nStill open after a severity reduction: C1 \(high → medium\)\./);
    const entry = x.state().issues.C1.history.at(-1);
    assert.deepEqual([entry.round, entry.by, entry.severityChange, entry.reply],
      [2, 'claude', { from: 'high', to: 'medium' }, 'Only affects help.']);
    const report = x.run(['report']);
    assert.match(report, /r2 claude .*severity high → medium .*Only affects help/);
    assert.match(report, /r2 claude .*severity low → critical .*Data loss confirmed and fixed/);
    assert.doesNotMatch(x.run(submit, review(issue('C1', undefined, 'resolved'))), /severity reduction/);
  });

  await scenario('review: keep paid answers with bad or missing severity and flag delegate downgrades', ({ script, run, state }) => {
    fs.writeFileSync(script, JSON.stringify([
      { reply: review(issue('C1', 'high'), issue('C2', 'critical')) },
      { reply: review(issue('C1', 'unknown'), issue('C2'), issue('C3', 'unknown'), issue('C4')) },
      { reply: review(issue('C1', ' low ', 'open', 'Only affects help.'), issue('C2', 'unknown', 'resolved')) },
    ]));
    run(['start', '--kind', 'code']);
    const reply = ['reply', '--responses', '-'];
    run(reply, fixed('C1', 'C2'));
    assert.deepEqual(Object.values(state().issues).map(i => i.severity), ['high', 'critical', 'medium', 'medium']);
    const summary = run(reply, fixed('C1', 'C2', 'C3', 'C4'));
    assert.match(summary, /Decision: DONE.*\nStill open after a severity reduction: C1 \(high → low\)\./);
    assert.equal(state().issues.C2.severity, 'critical');
    assert.match(run(['report']), /r3 codex .*severity high → low .*Only affects help/);
  });

  await scenario('audit: normalize severity names and fall back for malformed findings', ({ script, run }) => {
    const findings = ['High', ' critical ', 'unknown', 'constructor'].map(severity => ({ severity }));
    fs.writeFileSync(script, JSON.stringify([{ reply: { findings } }]));
    assert.match(run(['start', '--kind', 'audit', '--subject', '-'], 'Check input.'), /critical 1 · high 1 · medium 2/);
  });
}
