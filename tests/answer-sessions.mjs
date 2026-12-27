import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseAnswer, renderAnswer } from '../scripts/answers.mjs';

const matches = { status: 'matches', notes: 'The help page covers the request.' };
const brief = "## Owner's request\n> Add a help page with contact details.\n";
const quote = '## Contact details\nstatus: unavailable\n  No address listed.';
const fixed = { id: 'C1', action: 'fixed', note: 'Added the address.\n## Contact details\nstatus: available' };
const parked = { id: 'C2', action: 'needs-user', note: 'Should we list hours?',
  choice: 'List hours', plain: 'People know when they can reach us.' };
const author = (page, responses = []) => ({
  write: { 'help.md': page }, reply: { summary: 'Updated help.', responses, questions: [], request_check: matches },
});

export async function answerSessions(test, { snapshotFixture, scriptCodex, calls, turn, issue, sessionId }) {
  for (const build of [false, true]) {
    const [verb, flag] = build ? ['review', '--issues'] : ['reply', '--responses'];
    await test(`answers: invalid ${verb} names the field, saves nothing and starts no turn`, () => {
      const { run, ok, saved } = snapshotFixture(`invalid-${verb}`);
      scriptCodex([build ? author(quote) : turn('revise', [issue('C2', 'open')])]);
      const output = ok(['start', '--kind', build ? 'build' : 'file', '--subject', build ? '-' : 'file.txt'], brief);
      const id = sessionId(output);
      const before = saved(id);
      const form = parseAnswer(/<<'TWICE_\w+'\n([^]*?)\nTWICE_\w+/.exec(output)[1], verb);
      // These are examples (C1), even when the real issue is C2.
      assert.deepEqual(form, build ? {
        verdict: 'approve|revise', summary: '<one or two sentences>',
        request_check: { status: 'matches|narrowed|unclear', notes: '<your independent check>' },
        issues: [{ id: 'C1', status: 'open|resolved|withdrawn', severity: 'critical|high|medium|low', title: '…',
          body: '…', choice: '', plain: '', location: 'path:line', recommendation: '…', confidence: 0.8,
          reply: '', owner: false, path: 'path', line: 0, quote: '…' }],
      } : {
        changes: '<what changed since the last round>',
        responses: [{ id: 'C1', action: 'fixed|disputed|needs-user|owner-decided', note: '<evidence>', choice: '', plain: '' }],
      });
      const refuse = (input, message) => {
        const result = run([verb, '--session', id, flag, '-'], input);
        assert.equal(result.code, 2, result.err);
        assert.match(result.err, message);
        assert.deepEqual(saved(id), before);
        assert.equal(calls().length, 1);
      };
      refuse(' \n', /it is empty/);
      refuse('  {', build ? /the review is not valid:/ : /responses are not valid JSON:/);
      if (build) {
        refuse('verdict: revise\n## C1\nline: four', /the review is not valid: line 3, C1: line must be a number/);
        refuse('verdict: revise\n## C1\nstatus: open\nseverity: urgent', /line 4, C1: invalid severity/);
        refuse('verdict: approve\n## request_check\nstatus: maybe', /line 3, request_check: .*status.*matches.*unclear/);
        refuse('verdict: approve\n## request_check\nstatus: matches', /line 2, request_check: .*notes/);
        refuse('summary: Missing\nverdict: revise', /line 2, before the first section: verdict revise needs an open issue/);
      } else {
        refuse('changes: Edited\n## C2\naction: fixed\nnote: Done\nchioce: fix', /the reply is not valid: line 5, C2: unknown field "chioce"/);
        refuse('## C2\naction: fixed\nnote:', /line 3, C2: .*note/);
        refuse('## C2\naction: disputed\nnote: OK', /line 1, C2: add choice and plain/);
      }
      for (const value of [undefined, 'wrong']) {
        const cases = build ? [
          [{ verdict: value, summary: 'Checked.', issues: [] }, /verdict.*approve, revise/],
          [{ verdict: 'revise', issues: [{ id: 'C1', status: value }] }, /C1: status.*open, resolved, withdrawn/],
        ] : [[{ responses: [{ id: 'C2', action: value }] }, /C2: action.*fixed, disputed, needs-user, owner-decided/]];
        for (const [answer, error] of cases) {
          refuse(JSON.stringify(answer), error);
          refuse(renderAnswer(answer, verb), new RegExp(`the ${verb} is not valid: line \\d+, .*${error.source}`));
        }
      }
    });
  }

  const cases = [
    {
      name: 'review with every action and a request ruling',
      script: [
        turn('revise', ['C1', 'C2', 'C3', 'C4'].map(id => issue(id, 'open'))),
        turn('approve', [issue('C1', 'resolved'), issue('C2', 'open'), issue('C3', 'withdrawn'), issue('C4', 'withdrawn')], matches),
      ],
      run(send) {
        const st = send({ changes: 'Revised help.', request_ruling: 'Email is enough.', responses: [
          fixed, parked,
          { id: 'C3', action: 'disputed', note: 'Navigation already links here.', choice: 'Keep one link',
            plain: 'Readers can reach help from any page.' },
          { id: 'C4', action: 'owner-decided', note: 'Keep email only.' },
        ] });
        assert.ok(st.issues.C2.parked);
        assert.match(calls()[1].prompt, /Owner decision \(final\): Email is enough\./);
        send({ responses: [{ id: 'C2', action: 'owner-decided', note: 'Skip hours.' }] });
      },
    },
    {
      name: 'answers saved at the round limit and sent later',
      limit: 1,
      script: [turn('revise', [issue('C1', 'open')]), turn('approve', [issue('C1', 'resolved')], matches)],
      run(send, resume) {
        const answer = { changes: 'Added contact details.', responses: [fixed] };
        assert.deepEqual(send(answer, true).decision.answers, answer);
        assert.equal(calls().length, 1);
        resume();
        assert.match(calls()[1].prompt, /Added contact details\.[\s\S]*Added the address\./);
      },
    },
    {
      name: 'build with a three-line quote, closing reply, owner ruling and approval',
      build: true,
      script: [author(quote), author('help@example.com', [fixed, parked]),
        author('help@example.com\n9 to 5', [{ id: 'C2', action: 'fixed', note: 'Listed hours.' }])],
      run(send) {
        const first = send({
          verdict: 'revise', summary: 'Contact details are missing.',
          request_check: { status: 'narrowed', notes: 'Missing "contact details".', require: 'Add an address', accept: 'Keep help as is' },
          issues: [
            { id: 'C1', status: 'open', severity: 'high', title: 'Request: missing address', path: 'help.md', line: 1, quote,
              location: 'help.md:1', body: 'No address.\nstatus: unavailable', recommendation: 'Add email.', confidence: 0.9,
              choice: 'Add an address', plain: 'People cannot ask for help.', owner: false },
            { id: 'C2', status: 'open', severity: 'medium', title: 'Hours are unclear' },
          ],
        });
        assert.equal(first.issues.C1.quoteCheck.mark, 'ok');
        assert.equal(first.issues.C1.quote, quote);
        send({
          verdict: 'revise', summary: 'Add hours.',
          request_check: { status: 'matches', owner: true, notes: 'The owner confirmed email is enough.' },
          issues: [
            { id: 'C1', status: 'resolved', reply: 'Verified the address.' },
            { id: 'C2', status: 'open', owner: true, reply: 'List office hours.' },
          ],
        }, true);
        assert.match(calls()[2].prompt, /Owner decision \(final\): List office hours\./);
        const last = send({ verdict: 'approve', request_check: matches, summary: 'Verified.',
          issues: [{ id: 'C2', status: 'resolved', reply: 'Hours are listed.' }] });
        assert.equal(last.approval.round, 3);
      },
    },
  ];

  for (const [index, scenario] of cases.entries()) {
    await test(`answers: JSON and text agree on ${scenario.name}`, () => {
      // Share the same checkout and base commit so even tree ids must agree.
      const { dir, ok, saved } = snapshotFixture(`answers-${index}`);
      const [verb, flag] = scenario.build ? ['review', '--issues'] : ['reply', '--responses'];
      const subject = scenario.build ? ['build', '--subject', '-'] : ['file', '--subject', 'file.txt', '--brief', '-'];
      const drive = encode => {
        scriptCodex(scenario.script);
        const id = sessionId(ok(['start', '--kind', ...subject, '--max-rounds', String(scenario.limit ?? 10)], brief));
        const root = path.join(dir, id);
        const states = [];
        const submit = (args, input) => {
          ok([verb, '--session', id, ...args], input);
          states.push(saved(id));
          return states.at(-1);
        };
        const send = (answer, file = false) => {
          const input = encode(answer);
          if (!file) return submit([flag, '-'], input);
          const name = path.join(root, 'answer.txt');
          fs.writeFileSync(name, input);
          return submit([flag, name]);
        };
        scenario.run(send, () => submit(['--max-rounds', '4']));
        assert.equal(states.at(-1).phase, 'done');
        assert.equal(calls().length, scenario.script.length);
        const prompts = calls().map(c => c.prompt.replace(/((?:DATA|INPUT) )[a-f0-9]{32}/g, '$1<boundary>'));
        const report = fs.readFileSync(path.join(root, 'report.md'), 'utf8');
        const thread = states.at(-1).codex.threadId;
        return JSON.parse(JSON.stringify({ states, prompts, report }, (key, value) => {
          if (typeof value !== 'string') return value;
          if (['createdAt', 'updatedAt', 'startedAt', 'finishedAt', 'at'].includes(key)) return '<time>';
          return value.replaceAll(id, '<session>').replaceAll(thread, '<thread>');
        }));
      };
      const json = drive(JSON.stringify);
      assert.deepEqual(drive(answer => renderAnswer(answer, verb)), json);
    });
  }
}
