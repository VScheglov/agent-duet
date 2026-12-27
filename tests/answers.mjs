import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isJSON, parseAnswer, renderAnswer } from '../scripts/answers.mjs';

const reply = text => parseAnswer(text, 'reply');
const review = text => parseAnswer(text, 'review');

// Check the whole shell command, including the heredoc. Diffs and other evidence can contain
// their own examples, which are not commands the runner asks Claude to run.
export function assertRunnerCommands(output) {
  const instructions = output.replace(/^BEGIN DATA (\S+)\n[^]*?^END DATA \1$/gm, '');
  for (const [, command] of instructions.matchAll(/^```bash\n([^]*?)\n```$/gm)) {
    assert.match(command, /^"[^"\n]+\/scripts\/difftwice\.mjs" (reply|review) --session /);
    assert.doesNotMatch(command, /\{[^}]*["']|\\[ \t]|\w\\$|(?:^|[ \t])=\w|~\[|[^\S \t\n]/m);
    assert.ok(command.length <= 10_000, 'command exceeds the Claude Code limit');
    if (!command.includes('<<')) continue;
    const [, kind, end, text] = /^".+?" (reply|review) .* <<'(TWICE_\w+)'\n([^]*?)\n\2$/.exec(command) ?? [];
    assert.ok(kind, command);
    assert.equal(end, `TWICE_${kind.toUpperCase()}`);
    assert.equal(isJSON(text), false);
    const answer = parseAnswer(text, kind);
    assert.equal(renderAnswer(answer, kind), text);
    if (text.includes('<owner decision>')) {
      if (kind === 'review') {
        assert.deepEqual(Object.keys(answer).sort(), ['issues', 'request_check', 'summary', 'verdict']);
        assert.deepEqual(Object.keys(answer.request_check).sort(), ['notes', 'status']);
        for (const item of answer.issues) {
          const extra = item.owner ? [] : ['choice', 'plain'];
          assert.deepEqual(Object.keys(item).sort(), ['id', 'owner', 'reply', 'severity', 'status', ...extra].sort());
        }
      } else {
        assert.deepEqual(Object.keys(answer).sort(), ['changes', 'responses']);
        for (const item of answer.responses) {
          const extra = item.note === '<owner decision>' ? [] : ['choice', 'plain'];
          assert.deepEqual(Object.keys(item).sort(), ['id', 'action', 'note', ...extra].sort());
        }
      }
    }
  }
}

function examples(file, kind) {
  const source = fs.readFileSync(new URL(`../references/${file}.md`, import.meta.url), 'utf8');
  const blocks = [...source.matchAll(/^```bash\n([^\n]*) <<'(TWICE_\w+)'\n([^]*?)\n\2\n```$/gm)];
  assert.equal(blocks.length, 2, file);
  return blocks.map(([, command, end, text]) => {
    assert.ok(command.startsWith(`"<base>/scripts/difftwice.mjs" ${kind} `), command);
    assert.equal(end, `TWICE_${kind.toUpperCase()}`);
    assert.equal(isJSON(text), false);
    const answer = parseAnswer(text, kind);
    assert.deepEqual(parseAnswer(renderAnswer(answer, kind), kind), answer);
    return answer;
  });
}

export async function answerTests(test) {
  await test('answers: JSON objects and arrays still go straight to JSON.parse, including malformed input', () => {
    for (const raw of ['\ufeff  {"responses": [], "extra": true}', ' \n [1, 2]']) {
      assert.equal(isJSON(raw), true);
      assert.deepEqual(reply(raw), JSON.parse(raw.trim()));
    }
    for (const raw of [' {broken', '\n[']) assert.throws(() => review(raw), SyntaxError);
  });

  await test('answers: headings, line endings, continuations and omitted fields', () => {
    assert.throws(() => reply('\ufeff \n\t'), /empty/);
    assert.deepEqual(reply('request_ruling: Accept CSV.'), { request_ruling: 'Accept CSV.', responses: [] });
    for (let depth = 1; depth <= 6; depth++) {
      assert.deepEqual(reply(`\ufeffchanges: One\r\nTwo\r\n${'#'.repeat(depth)} c-003:\r\naction: FIXED\r\nnote: Done.`), {
        changes: 'One\nTwo', responses: [{ id: 'C3', action: 'fixed', note: 'Done.' }],
      });
    }
    assert.deepEqual(review([
      'verdict: ReViSe', 'summary: |', '  A: first', '', '  # Title', '## REQUEST_CHECK:', 'status: MATCHES',
      'notes: >-', '  Checked', '  all.', '## C1', 'status: OPEN', 'severity: HIGH', 'title: One', '  line',
      'body: Text', 'path:no-space', '# Heading', '\t## C2', '  title: not a field', '    extra indent',
      'quote:', '    first', '  second', '\t\tthird', '', '## C2', 'reply:', 'plain: ""', "choice: ''",
    ].join('\n')), {
      verdict: 'revise', summary: 'A: first\n\n# Title', request_check: { status: 'matches', notes: 'Checked\nall.' },
      issues: [
        { id: 'C1', status: 'open', severity: 'high', title: 'One line',
          body: 'Text\npath:no-space\n# Heading\n## C2\ntitle: not a field\n  extra indent', quote: '  first\nsecond\n\tthird' },
        { id: 'C2', reply: '', plain: '', choice: '' },
      ],
    });
  });

  await test('answers: fenced code keeps literal sections, fields and whitespace, quote drops the fence', () => {
    const block = '````js\n  const a = {"ok": true};\n```\n## C2\naction: disputed\n`````';
    assert.deepEqual(reply(`## C1\nnote: Example\n${block}\naction: fixed`).responses,
      [{ id: 'C1', note: `Example\n${block}`, action: 'fixed' }]);
    assert.equal(review('## C1\nquote: ~~~js\n  first\n## C2\nline: 7\n~~~').issues[0].quote, '  first\n## C2\nline: 7');
    assert.equal(review('## C1\nquote: ```\n    indented\n  second\n  ```').issues[0].quote, '  indented\nsecond');
    assert.equal(review('## C1\nquote:\n~~~js\nline one\n~~~~').issues[0].quote, 'line one');
    for (const quote of ['```js\n  return true;\n```', '  ```js', '|  \n  next']) {
      const markdown = { issues: [{ id: 'C1', quote }] };
      assert.deepEqual(review(renderAnswer(markdown, 'review')), markdown);
    }
  });

  await test('answers: typed fields include ranges, yes/no, zero and empty values', () => {
    for (const [owner, line, confidence, expected] of [
      ['TRUE', '4-6', '1', [true, 4, 1]], ['yes', '7 – 9', '.9', [true, 7, 0.9]],
      ['false', '0', '0', [false, 0, 0]], ['No', '12', '', [false, 12, null]], ['', '', '""', [false, 0, null]],
    ]) {
      const [issue] = review(`## C1\nowner: ${owner}\nline: ${line}\nconfidence: ${confidence}`).issues;
      assert.deepEqual([issue.owner, issue.line, issue.confidence], expected);
    }
  });

  await test('answers: errors identify the line, section and offending field or heading', () => {
    for (const [parse, text, error] of [
      [reply, 'action: fixed', /line 1, before the first section: .*action.*## C1/],
      [reply, '## C2\naction: fixed\nnote: Done\n\nchioce: fix', /line 5, C2: unknown field "chioce".*action, note, choice, plain.*indent/i],
      [reply, '## C1\nnote: x\nnote: y', /line 3, C1: note appears twice/],
      [reply, '## C1\n# c-01:', /line 2, C1: C1 .*section/],
      [reply, '## C1\n## request_check', /line 2, C1: .*request_check/],
      [reply, '## C1\nnote: x\n## C2 extra', /line 3, C1: .*section.*C2 extra.*note/],
      [reply, '## C1\naction: fixed\nmore', /line 3, C1: .*action, note, choice, plain/],
      [reply, '## C1\n  note: x', /line 2, C1: .*indented.*field/],
      [reply, '## C1\nnote: x\n```js\n~~~', /line 3, C1: .*note.*closing ```/],
      [review, '## C3\nline: abc\nbody: x', /line 2, C3: line must be .*4-6/],
      [review, '## C3\nline: -2', /line 2, C3: line must be .*4-6/],
      [review, '## C3\nconfidence: 1.01', /line 2, C3: confidence must be .*0 to 1/],
      [review, '## C3\nconfidence: NaN', /line 2, C3: confidence must be .*0 to 1/],
      [review, '## request_check\nowner: maybe', /line 2, request_check: owner must be .*true or false/],
    ]) assert.throws(() => parse(text), error, text);
  });

  await test('answers: random replies and reviews survive printing and parsing', () => {
    // Fixed seed so that a failure reproduces on the next run.
    let seed = 41;
    const pick = values => values[(seed = seed * 48271 % 2147483647) % values.length];
    const line = () => pick(['## C1', 'note: two', '  return 42;', '\tpass', '', '|', '>+', '~~~', '```js', 'a: "b"', '文', 'текст']);
    const text = () => [line(), line(), line(), 'End.'].join('\n').trim();
    for (let i = 0; i < 1000; i++) {
      const kind = i % 2 ? 'review' : 'reply';
      const answer = kind === 'reply'
        ? { changes: text(), request_ruling: text(), responses: [{ id: 'C1', action: 'fixed', note: text() }] }
        : { verdict: 'revise', summary: text(), request_check: { status: 'matches', notes: text() },
          issues: [{ id: 'C4', status: 'open', body: text(), recommendation: text(), quote: text(), line: i, confidence: i / 1000 },
            { id: 'C5', status: 'withdrawn', owner: pick([true, false]), reply: text() }] };
      const rendered = renderAnswer(answer, kind);
      assert.equal(isJSON(rendered), false);
      assert.deepEqual(parseAnswer(rendered, kind), answer, rendered);
    }
  });

  await test('answers: the reply and review examples in references include issue sections and standalone rulings', () => {
    const [response, ruling] = examples('protocol', 'reply');
    assert.deepEqual(response.responses.map(r => [r.id, r.action]), [['C1', 'fixed'], ['C2', 'disputed'], ['C3', 'needs-user']]);
    assert.match(response.responses[1].note, /\nAn unbounded loop/);
    assert.ok(ruling.request_ruling);
    assert.deepEqual(ruling.responses, []);
    const [revision, approval] = examples('build', 'review');
    assert.equal(revision.verdict, 'revise');
    assert.equal(revision.request_check.status, 'narrowed');
    assert.deepEqual(revision.issues.map(r => [r.id, r.status]), [['C1', 'open'], ['C2', 'resolved']]);
    assert.equal(revision.issues[0].line, 12);
    assert.equal(approval.verdict, 'approve');
    assert.equal(approval.request_check.owner, true);
    assert.deepEqual(approval.issues, []);
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await answerTests(async (name, fn) => { await fn(); console.log(`ok - ${name}`); });
}
