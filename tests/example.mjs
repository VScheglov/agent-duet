// The practice project from the guide, step by step on the stand-in engine. Its bug is deliberate: here the files are
// data in a temporary folder. No suite of the plugin runs them as its own.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const source = fileURLToPath(new URL('../examples/shipping/', import.meta.url));
const files = ['README.md', 'shipping.js', 'shipping.test.js'];
const address = 'https://raw.githubusercontent.com/VScheglov/difftwice/main/examples/shipping';

// The blocks a person copies from the guide into a terminal. Only the address changes: here the files come from a folder.
function commands(suffix, from) {
  const guide = fs.readFileSync(new URL(`../docs/guide${suffix}.md`, import.meta.url), 'utf8').split('](../examples/shipping)')[1];
  const blocks = [...guide.matchAll(/^ {3}```bash\n([^]*?)^ {3}```$/gm)].map(([, block]) => block.replace(/^ {3}/gm, ''));
  assert.equal(blocks.length, 2, suffix);
  assert.equal(blocks[0].split(address).length, 2, suffix);
  return [blocks[0].replace(address, pathToFileURL(from).href), blocks[1]];
}
const contents = dir => Object.fromEntries(fs.readdirSync(dir).sort().map(name => [name, fs.readFileSync(path.join(dir, name), 'utf8')]));
const probe = `node -e "const {shippingFee:f}=require('./shipping'); console.log(JSON.stringify([f(4999),f(5000),f(5200,200),f(5001)]))"`;

export async function exampleTests(test, { tmp, twice, scriptCodex, sessionId, issue }) {
  await test('the commands that copy the practice project never touch the folder a person is in', () => {
    const shells = ['bash', 'zsh'].filter(shell => spawnSync(shell, ['-c', 'exit 0']).status === 0);
    assert.ok(shells.includes('bash'));
    for (const suffix of ['', '.ru', '.zh-CN']) for (const shell of shells) {
      const label = `${suffix || '.en'}, ${shell}`;
      const root = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'copy-')));
      const home = path.join(root, 'home folder'), project = path.join(home, 'project'), from = path.join(root, 'from');
      fs.mkdirSync(project, { recursive: true });
      fs.cpSync(source, from, { recursive: true });
      const [copy] = commands(suffix, from);
      // The person's own project has files with the same names.
      const own = Object.fromEntries(files.map(name => [name, `my own ${name}\n`]));
      for (const name of files) fs.writeFileSync(path.join(project, name), own[name]);
      const copies = () => fs.readdirSync(home).filter(name => name !== 'project').map(name => path.join(home, name));
      const run = () => {
        const r = spawnSync(shell, ['-c', `${copy}code=$?\npwd\nexit $code`], { cwd: project, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
        assert.deepEqual(contents(project), own, `${label}: ${r.stderr}`);
        return { ok: r.status === 0, cwd: fs.realpathSync(r.stdout.trim().split('\n').at(-1)), out: r.stdout, err: r.stderr };
      };
      const first = run();
      assert.ok(first.ok, `${label}: ${first.err}`);
      assert.deepEqual(copies(), [first.cwd], `${label}: the person ends up in the new folder`);
      assert.deepEqual(contents(first.cwd), contents(source), label);
      for (const text of Object.values(contents(source))) assert.ok(first.out.includes(text), `${label}: the files are there to read`);

      // Once more, after the first copy has been worked on: a fresh folder, and the work stays.
      fs.appendFileSync(path.join(first.cwd, 'shipping.js'), '// my fix\n');
      const worked = contents(first.cwd);
      const second = run();
      assert.ok(second.ok && second.cwd !== first.cwd, `${label}: ${second.err}`);
      assert.deepEqual(contents(second.cwd), contents(source), label);
      assert.deepEqual(contents(first.cwd), worked, label);

      // Any file that does not arrive stops the whole chain, and nothing is shown as if it had.
      for (const name of files) {
        fs.renameSync(path.join(from, name), path.join(root, name));
        const failed = run();
        assert.ok(!failed.ok && !/Shipping calculator|my own/.test(failed.out), `${label}, without ${name}: ${failed.out}`);
        fs.renameSync(path.join(root, name), path.join(from, name));
      }
      // So does a home folder that takes no new folder.
      const before = copies();
      fs.writeFileSync(path.join(root, 'mktemp'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      const stuck = spawnSync(shell, ['-c', copy], { cwd: project, encoding: 'utf8', env: { PATH: `${root}:${process.env.PATH}`, HOME: home } });
      assert.ok(stuck.status !== 0 && !stuck.stdout, label);
      assert.deepEqual([contents(project), copies()], [own, before], label);
    }
  });

  await test('the practice project in the guide works as written, from its green tests to the staged commit', () => {
    const home = fs.mkdtempSync(path.join(tmp, 'practice-'));
    const [copy, begin] = commands('', source);
    const made = spawnSync('bash', ['-c', copy], { cwd: tmp, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
    assert.equal(made.status, 0, made.stderr);
    const cwd = fs.realpathSync(path.join(home, fs.readdirSync(home)[0]));
    const env = { DIFFTWICE_HOME: path.join(tmp, 'shipping-state'), FIXTURE_DECISIONS: '{"1":"continue","2":"done"}' };
    const run = (command, ...args) => {
      const r = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
      assert.equal(r.status, 0, `${command} ${args.join(' ')}\n${r.stdout}${r.stderr}`);
      return r.stdout;
    };
    const fees = () => JSON.parse(run('/bin/sh', '-c', probe));
    const passed = out => Number(/^(?:# |ℹ )pass (\d+)$/m.exec(out)[1]);
    const passing = () => passed(run('node', '--test'));

    assert.deepEqual(fs.readdirSync(cwd).sort(), files);
    assert.equal(passed(run('bash', '-c', begin)), 3, 'the tests that come with it miss the bug');
    assert.ok(fs.existsSync(path.join(cwd, '.git')));
    assert.ok(['.ru', '.zh-CN'].every(suffix => commands(suffix, source)[1] === begin));
    assert.deepEqual(fees(), [500, 500, 500, 0]);

    const reply = (verdict, status, outcome, exit_code) => ({
      commands: [{ command: 'node --test', exit_code: 0 }, { command: probe, exit_code }],
      reply: { verdict, summary: verdict, request_check: { status: 'no-brief', notes: '-', require: '', accept: '' },
        issues: [issue('C1', status, 'high', { title: 'An order of exactly $50 still pays for shipping' })], gaps: [],
        checks: [{ command: 'node --test', outcome: 'passed', note: '', issue: '' }, { command: probe, outcome, note: outcome === 'failed' ? 'Expected 0 at 5000.' : '', issue: 'C1' }] },
    });
    scriptCodex([reply('revise', 'open', 'failed', 1), reply('approve', 'resolved', 'passed', 0)]);
    const start = twice(['start', '--kind', 'code'], { cwd, env });
    assert.equal(start.code, 0, start.err);
    const sid = sessionId(start.out);

    const edit = (file, from, to) => {
      const text = fs.readFileSync(path.join(cwd, file), 'utf8');
      assert.equal(text.split(from).length, 2, file);
      fs.writeFileSync(path.join(cwd, file), text.replace(from, to));
    };
    edit('shipping.js', 'netCents > 5000', 'netCents >= 5000');
    fs.appendFileSync(path.join(cwd, 'shipping.test.js'), `
test('exactly $50 qualifies', () => {
  assert.equal(shippingFee(5000), 0);
});

test('exactly $50 after a discount qualifies', () => {
  assert.equal(shippingFee(5200, 200), 0);
});
`);
    assert.equal(passing(), 5);
    assert.deepEqual(fees(), [500, 0, 0, 0]);
    const done = twice(['reply', '--session', sid, '--responses', '-'], { cwd, env, input: JSON.stringify({
      changes: 'Include the boundary and test it.', responses: [{ id: 'C1', action: 'fixed', note: 'Compare with >=.' }] }) });
    assert.match(done.out, /Decision: DONE/, done.err);

    const verify = (code = 0) => {
      const r = twice(['verify', '--session', sid], { cwd, env });
      assert.equal(r.code, code, r.out + r.err);
      return r.out;
    };
    assert.match(verify(), /0 of 3 files staged as approved/);
    run('git', 'add', 'README.md', 'shipping.js');
    assert.match(verify(), /2 of 3 files staged as approved[^]*not staged: "shipping\.test\.js"/);
    run('git', 'add', 'shipping.test.js');
    assert.match(verify(), /Staged tree matches the approved tree\./);
    edit('shipping.js', 'netCents >= 5000', 'netCents >= 4900');
    assert.match(verify(1), /edited-after-review: "shipping\.js"/);
  });
}
