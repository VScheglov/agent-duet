// Focused receipt regressions; also run by tests/run.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as verification from '../scripts/verification.mjs';

const { confirmVerification, issueRecheck, verificationClaims, verificationLines, verificationSummary } = verification;

// The runner and pane both get these receipts. The claims alone cannot distinguish the runs.
const run = (index, command, exit_code, context = {}) => ({
  command: 'npm test', outcome: exit_code ? 'failed' : 'passed', note: '', confirmation: 'confirmed',
  event: { index, command, exit_code, status: exit_code ? 'failed' : 'completed', ...context },
});
const backend = 'cd backend; npm test';
const codexRun = (index, command, exit) => ({
  ...run(index, command, exit, { loggedCommand: `/bin/zsh -lc '${command}'` }), command,
});
const failed = codexRun(0, 'npm test', 1);
const passed = codexRun(1, 'npm test', 0);
const falsePass = { ...failed, outcome: 'passed', confirmation: 'contradicted' };
const falseFailure = { ...codexRun(0, 'npm test', 0), outcome: 'failed', confirmation: 'contradicted' };
const legacy = ({ event: { index, ...event }, ...check }) => ({ ...check, event });
export const failureCases = [
  { name: 'confirmed failure', label: 'executed', checks: [failed], failures: ['npm test'] },
  { name: 'contradicted pass', label: 'static-analysis-only', checks: [falsePass], failures: ['npm test (reported as passed)'] },
  { name: 'both kinds of failure', label: 'partial', checks: [falsePass, codexRun(1, 'make lint', 1)],
    failures: ['npm test (reported as passed)', 'make lint'] },
  { name: 'confirmed failure cleared', label: 'executed', checks: [failed, passed], failures: [] },
  { name: 'contradicted pass cleared', label: 'partial', checks: [falsePass, passed], failures: [] },
  { name: 'contradicted failure', label: 'static-analysis-only', checks: [falseFailure], failures: [], detail: 'contradicted (exit 0)' },
  { name: 'unconfirmed pass', label: 'static-analysis-only', failures: [], detail: 'unconfirmed',
    checks: [{ command: 'npm test', outcome: 'passed', confirmation: 'unconfirmed', note: '' }] },
  { name: 'legacy contradicted pass', label: 'static-analysis-only', checks: [legacy(falsePass)], failures: ['npm test (reported as passed)'] },
  { name: 'legacy rerun clears a contradicted pass', label: 'partial', checks: [legacy(falsePass), legacy(passed)], failures: [] },
];

export const rerunCases = [
  { name: 'Codex checks with explicit directory changes stay separate', hasFailure: true,
    checks: [codexRun(0, 'cd backend && npm test', 1), codexRun(1, 'cd frontend && npm test', 0)] },
  { name: 'identical Codex commands without a recorded cwd are assumed to run in the session directory', hasFailure: false,
    checks: [codexRun(0, 'npm test', 1), codexRun(1, 'npm test', 0)] },
  { name: 'a frontend pass leaves a backend failure', hasFailure: true,
    checks: [run(0, backend, 1), run(1, 'cd frontend; npm test', 0)] },
  { name: 'a backend rerun clears the backend failure', hasFailure: false,
    checks: [run(0, backend, 1), run(1, backend, 0)] },
  { name: 'a pass before the failure does not clear it', hasFailure: true,
    checks: [run(0, backend, 0), run(1, backend, 1)] },
  { name: 'a segment claim listed last can match an earlier pass', hasFailure: true,
    checks: [{ ...run(1, backend, 1), command: backend }, run(0, backend, 0)] },
  { name: 'a legacy receipt cannot establish order across whole and segment claims', hasFailure: true,
    checks: [{ ...run(undefined, backend, 1), command: backend }, run(undefined, backend, 0)] },
  { name: 'a legacy receipt keeps the order of identical claims', hasFailure: false,
    checks: [run(undefined, backend, 1), run(undefined, backend, 0)] },
  { name: 'a saved pass without a matched event cannot clear a failure', hasFailure: true,
    checks: [run(undefined, 'npm test', 1), { command: 'npm test', outcome: 'passed', note: '', confirmation: 'confirmed' }] },
  { name: 'different shells running the same script are not a rerun', hasFailure: true,
    checks: [run(0, 'npm test', 1, { loggedCommand: "bash -c 'npm test'" }), run(1, 'npm test', 0, { loggedCommand: "zsh -c 'npm test'" })] },
  { name: 'different working directories mean different runs', hasFailure: true,
    checks: [run(0, 'npm test', 1, { cwd: '/backend' }), run(1, 'npm test', 0, { cwd: '/frontend' })] },
  { name: 'a directory on only one run is not enough', hasFailure: true,
    checks: [run(0, 'npm test', 1, { cwd: '/backend' }), run(1, 'npm test', 0)] },
  { name: 'a pass in the same working directory clears a failure', hasFailure: false,
    checks: [run(0, 'npm test', 1, { cwd: '/backend' }), run(1, 'npm test', 0, { cwd: '/backend' })] },
];

// Exercise the pane and the matcher with the same review and harness log.
export async function reviewReceipt(dir) {
  const file = path.join(dir, 'review.events.jsonl');
  const python = 'env -i /opt/homebrew/bin/python3 -B -S';
  const checks = [
    { command: 'git diff --exit-code HEAD', outcome: 'passed', note: 'No tracked changes.' },
    { command: `${python} -m unittest -v tests.test_yt_task`, outcome: 'passed', note: 'Unit tests passed.' },
    ...Array.from({ length: 17 }, (_, i) => ({
      command: `${python} -c 'import sys\ncase = ${i}\nsys.exit(int(case >= 5))'`,
      outcome: i < 5 ? 'passed' : 'failed', note: `Probe ${i}.`,
    })),
    { command: 'make integration', outcome: 'skipped', note: 'No credentials.' },
    { command: 'make e2e', outcome: 'skipped', note: 'No browser.' },
  ];
  fs.writeFileSync(file, checks.filter((c) => c.outcome !== 'skipped').map(({ command, outcome }) => JSON.stringify({
    type: 'item.completed', item: { type: 'command_execution', command: `/bin/zsh -lc "${command}"`,
      exit_code: outcome === 'passed' ? 0 : 1, status: outcome === 'passed' ? 'completed' : 'failed' },
  })).join('\n'));
  return confirmVerification({ checks }, file);
}

async function unreportedTests(test, dir) {
  const file = path.join(dir, 'unreported.events.jsonl');
  const command = 'node --test a.test.mjs';
  const a = path.join(dir, 'suite-a'), b = path.join(dir, 'suite-b');
  for (const cwd of [a, b]) {
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(cwd, 'a.test.mjs'), "import fs from 'node:fs'; process.exit(Number(fs.existsSync('fail')));\n");
  }
  const execute = (command, exit_code, cwd = a) => {
    const r = spawnSync('sh', ['-c', command], { cwd, encoding: 'utf8' });
    assert.ok([exit_code].flat().includes(r.status), command + ': ' + r.stderr);
    return { type: 'command_execution', command, exit_code: r.status, cwd };
  };
  const receipt = (events, checks = [], gaps = []) => {
    fs.writeFileSync(file, events.map(item => JSON.stringify({ type: 'item.completed', item })).join('\n'));
    return confirmVerification({ checks, gaps }, file);
  };
  const pass = execute(command, 0), other = execute(command, 0, b);
  const redirectedPass = execute(command + ' 2>&1', 0);
  const chain = execute(command + ' && grep -q nothing a.test.mjs', 1);
  fs.writeFileSync(path.join(a, 'fail'), '');
  const fail = execute(command, 1);
  const masked = execute(command + ' ; echo done', 0);
  const warning = { index: 0, command, cwd: a, exit_code: 1 };
  await test('unreported: a test missing from an empty or unrelated list does not change the label', async () => {
    const empty = await receipt([fail]);
    assert.deepEqual(empty, { label: 'static-analysis-only', checks: [], gaps: [], unreported: [warning] });
    const unrelated = await receipt([fail, execute('pwd', 0)], [{ command: 'pwd', outcome: 'passed', note: '' }]);
    assert.equal(unrelated.label, 'executed');
    assert.deepEqual(unrelated.unreported, [warning]);
    assert.equal(verificationSummary(unrelated), 'executed · 1 check failed: ' + command + ' (not reported)');
    assert.ok(verificationLines(unrelated).includes('- not reported [exit 1]: ' + command));
    const redirected = execute(command + ' 2>&1', 1);
    assert.deepEqual((await receipt([redirected])).unreported, [{ ...warning, command: redirected.command }]);
  });
  await test('unreported: a check accounts for a failed test only by counting as failed, a gap never does', async () => {
    for (const [outcome, label, said] of [['failed', 'executed', ''], ['passed', 'static-analysis-only', ' (reported as passed)'],
      ['skipped', 'static-analysis-only', ' (reported as skipped)']]) {
      const result = await receipt([fail], [{ command, outcome, note: '' }]);
      assert.ok(!('unreported' in result));
      assert.equal(verificationSummary(result), label + ' · 1 check failed: ' + command + said);
    }
    assert.deepEqual((await receipt([fail], [], ['Could not run ' + command])).unreported, [warning]);
    // The log cannot confirm what a pipe hides, so the plain run that failed keeps its own warning.
    const piped = execute(command + ' | tail -5', 0);
    const masked = await receipt([fail, piped], [{ command: piped.command, outcome: 'failed', note: '' }]);
    assert.equal(masked.checks[0].confirmation, 'unconfirmed');
    assert.deepEqual(masked.unreported, [warning]);
  });
  await test('unreported: output redirects and the run alias do not change the test', async () => {
    const redirectedFail = execute(command + ' 2>&1', 1);
    for (const [failure, success] of [[fail, redirectedPass], [redirectedFail, pass]]) {
      assert.equal((await receipt([failure, success])).unreported, undefined);
      assert.deepEqual((await receipt([success, failure])).unreported, [{ ...warning, index: 1, command: failure.command }]);
    }
    const npm = { ...fail, command: 'npm test' };
    for (const command of ['npm test 2>&1', 'npm run test', 'npm run test > "test log" 2>&1']) {
      assert.equal((await receipt([npm, { ...pass, command }])).unreported, undefined, command);
    }
    for (const command of ['CI=1 npm test', 'npm run test:e2e']) {
      assert.deepEqual((await receipt([npm, { ...pass, command }])).unreported, [{ ...warning, command: 'npm test' }]);
    }
  });
  const claim = (command, outcome = 'failed') => ({ command, outcome, note: '' });
  const redirected = { ...fail, command: 'npm test 2>&1' };
  await test('verification: a reported test failure can omit the output redirect', async () => {
    const listed = await receipt([redirected], [claim('npm test')]);
    assert.equal(listed.unreported, undefined);
    assert.equal(listed.checks[0].confirmation, 'confirmed');
    assert.equal(listed.checks[0].event.exit_code, 1);
    assert.equal(verificationSummary(listed), 'executed · 1 check failed: npm test');
    assert.ok(verificationLines(listed).includes('  Matched command: npm test 2>&1'));
    const rerun = await receipt([redirected, { ...redirected, exit_code: 0 }], [claim('npm test')]);
    assert.equal(rerun.checks[0].confirmation, 'unconfirmed');
    assert.equal(rerun.unreported, undefined);
  });
  await test('verification: a reported pass requires the redirect and cannot hide a failure', async () => {
    for (const exit_code of [0, 1]) {
      const result = await receipt([{ ...redirected, exit_code }], [claim('npm test', 'passed')]);
      assert.equal(result.checks[0].confirmation, 'unconfirmed');
      assert.deepEqual(result.unreported, exit_code ? [{ ...warning, command: redirected.command }] : undefined);
    }
  });
  await test('verification: only one failed claim can take a redirected run', async () => {
    const result = await receipt([redirected], [claim('npm test'), claim('npm test')]);
    assert.deepEqual(result.checks.map(c => c.confirmation).sort(), ['confirmed', 'unconfirmed']);
    assert.equal(verificationSummary(result), 'partial · 1 check failed: npm test');
    assert.equal(result.unreported, undefined);
  });
  await test('verification: a separate redirected run cannot confirm a masked failure claim', async () => {
    for (const command of ['npm test | tail -5', 'npm test || true', 'npm test; echo done', 'set -n; npm test', 'npm test && make lint']) {
      const result = await receipt([redirected], [claim(command)]);
      assert.equal(result.checks[0].confirmation, 'unconfirmed', command);
      assert.equal(result.checks[0].event, undefined);
      assert.deepEqual(result.unreported, [{ ...warning, command: redirected.command }], command);
    }
  });
  await test('verification: an earlier exact pass cannot hide a later reported failure with a redirect', async () => {
    const runs = [{ ...pass, command: 'npm test' }, redirected];
    const result = await receipt(runs, [claim('npm test')]);
    assert.equal(verificationSummary(result), 'executed · 1 check failed: npm test');
    assert.equal(result.checks[0].event.index, 1);
    assert.equal(result.unreported, undefined);
    const both = await receipt(runs, [claim('npm test', 'passed'), claim('npm test')]);
    assert.deepEqual(both.checks.map(c => c.event.index), [0, 1]);
    assert.equal(both.label, 'executed');
    const exact = await receipt(runs, [claim(redirected.command), claim('npm test')]);
    assert.deepEqual(exact.checks.map(c => c.event.index), [1, 0]);
    assert.deepEqual(exact.checks.map(c => c.confirmation), ['confirmed', 'contradicted']);
  });
  await test('unreported: a check in another directory cannot account for a failed test', async () => {
    for (const [run, here, elsewhere] of [['npm test', 'npm test', 'cd e2e && npm test'],
      ['cd e2e; npm test', 'cd e2e && npm test', 'cd unit && npm test'], ['cd e2e; npm test', 'cd e2e && npm test', 'npm test -- unit']]) {
      const event = { ...fail, command: run };
      const same = await receipt([event], [claim(here, 'skipped')]);
      assert.equal(same.unreported, undefined);
      assert.equal(same.checks[0].exit_code, 1);
      // The warning names the directory: `npm test` alone would blame the project root.
      const missing = [{ ...warning, command: here }];
      for (const outcome of ['skipped', 'failed']) {
        const other = await receipt([event], [claim(elsewhere, outcome)]);
        assert.equal(other.checks[0].confirmation, outcome === 'failed' ? 'unconfirmed' : 'skipped');
        assert.equal(other.checks[0].exit_code, undefined);
        assert.deepEqual(other.unreported, missing);
        assert.equal(verificationSummary(other), 'static-analysis-only · 1 check failed: ' + here + ' (not reported)');
      }
    }
    // A pass in another directory does not clear the failure either.
    for (const enter of ['cd e2e', 'pushd e2e']) {
      const { unreported } = await receipt([{ ...fail, command: 'npm test' }, { ...pass, command: enter + ' && npm test' }]);
      assert.deepEqual(unreported, [{ ...warning, command: 'npm test' }], enter);
    }
    // The root suite passed and was reported. The failure in ui is another test.
    const both = await receipt([{ ...fail, command: 'cd ui; npm test' }, { ...pass, command: 'npm test' }], [claim('npm test', 'passed')]);
    assert.equal(verificationSummary(both), 'executed · 1 check failed: cd ui && npm test (not reported)');
  });
  await test('unreported: the same failed test in two recorded folders needs two checks', async () => {
    const npm = cwd => ({ ...fail, command: 'npm test', cwd });
    for (const outcome of ['failed', 'skipped']) {
      const one = await receipt([npm(a), npm(b)], [claim('npm test', outcome)]);
      assert.equal(verification.failedChecks(one.checks).length, 1);
      assert.equal(one.unreported.length, 1, outcome);
      const two = await receipt([npm(a), npm(b)], [claim('npm test', outcome), claim('npm test', outcome)]);
      assert.equal(verification.failedChecks(two.checks).length, 2);
      assert.equal(two.unreported, undefined, outcome);
    }
  });
  await test('verification: a skipped check that ran and failed counts as failed, whatever the command', async () => {
    const failed = command => ({ ...fail, command });
    for (const command of ['cd ui && npm test', 'npm run lint', 'npm run lint && npm test', 'npm test; npm run lint', 'npm run lint; npm test']) {
      const skip = claim(command, 'skipped');
      const result = await receipt([failed(command)], [skip]);
      assert.deepEqual(result.checks, [{ ...skip, confirmation: 'skipped', exit_code: 1 }], command);
      assert.equal(result.unreported, undefined);
      assert.equal(verificationSummary(result), 'static-analysis-only · 1 check failed: ' + command + ' (reported as skipped)');
      assert.ok(verificationLines(result).includes('- skipped [exit 1]: ' + command));
      // One run is counted once, and only the last clear exit matters.
      assert.equal(verification.failedChecks((await receipt([failed(command)], [skip, skip])).checks).length, 1, command);
      const reported = await receipt([failed(command)], [skip, claim(command)]);
      assert.equal(verificationSummary(reported), 'partial · 1 check failed: ' + command);
      for (const later of [command, command + ' 2>&1']) {
        if (command.includes(';')) continue; // exit 0 of a sequence hides its first command
        const passed = await receipt([failed(command), { ...pass, command: later }], [skip]);
        assert.deepEqual(passed.checks, [{ ...skip, confirmation: 'skipped' }], later);
      }
      for (const quiet of [[], [{ ...fail, command, exit_code: 127 }], [{ ...fail, command, exit_code: null }], [failed(command + ' | cat')]]) {
        assert.equal((await receipt(quiet, [skip])).checks[0].exit_code, undefined, command);
      }
    }
    // Inside a longer script the last command supplies its own exit. Behind && the exit may belong to the part before it.
    const exits = async events => {
      const found = [];
      for (const op of [' && ', '; ']) found.push((await receipt(events, [claim('cd web' + op + 'npm run build', 'skipped')])).checks[0].exit_code);
      assert.equal(found[0], found[1], 'either spelling of the claim');
      return found[0];
    };
    for (const command of ['cd web; npm run build', 'set -x\ncd web\nnpm run build', 'npm ci; cd web; npm run build']) {
      assert.equal(await exits([failed(command)]), 1, command);
      for (const later of ['cd web && npm run build', 'cd web && npm ci && npm run build']) {
        assert.equal(await exits([failed(command), { ...pass, command: later }]), undefined, later);
      }
      assert.equal(await exits([failed(command), { ...pass, command: 'npm run build' }]), 1, 'another directory');
    }
    for (const command of ['npm ci && cd web && npm run build', 'cd web; npm run build; echo done', 'npm run build']) {
      assert.equal(await exits([failed(command)]), undefined, command);
    }
    // Only the delegate's own list makes a lint run a check. An unlisted one stays quiet.
    assert.equal((await receipt([failed('npm run lint')], [claim('npm run build', 'skipped')])).unreported, undefined);
    // For other claims a redirect still makes a lint run a different command, even beside a skip.
    const lint = await receipt([{ ...pass, command: 'npm run lint' }, failed('npm run lint 2>&1')],
      [claim('npm run lint'), claim('npm run lint', 'skipped')]);
    assert.deepEqual(lint.checks.map(c => [c.confirmation, c.event?.index, c.exit_code]), [['contradicted', 0, undefined], ['skipped', undefined, 1]]);
    // A skipped chain does not turn into proof for another claim about the same test, and does not take its proof away.
    const chain = failed('cd ui && npm test'), claims = [claim('cd ui && npm test', 'skipped'), claim('cd ui; npm test 2>&1')];
    const seen = async events => (await receipt(events, claims)).checks.map(c => [c.confirmation, c.exit_code]);
    assert.deepEqual(await seen([chain]), [['skipped', 1], ['unconfirmed', undefined]]);
    assert.deepEqual(await seen([failed('cd ui; npm test'), chain]), [['skipped', undefined], ['confirmed', undefined]]);
  });
  await test('unreported: pnpm and yarn allow run, but Bun has two separate test commands', async () => {
    for (const tool of ['pnpm', 'yarn', 'bun']) {
      const short = tool + ' test', script = tool + ' run test';
      for (const [command, retry] of [[short, script], [script, short]]) {
        const event = { ...fail, command };
        const result = await receipt([event, { ...pass, command: retry }]);
        const expected = tool === 'bun' ? [{ ...warning, command }] : undefined;
        assert.deepEqual(result.unreported, expected, command);
        const listed = await receipt([event], [claim(retry)]);
        assert.deepEqual(listed.unreported, expected, command);
        assert.equal(listed.checks[0].confirmation, tool === 'bun' ? 'unconfirmed' : 'confirmed', command);
      }
    }
  });
  await test('unreported: output and combined redirects can touch the command', async () => {
    const actual = execute(command + '>out.log', 1);
    assert.equal((await receipt([actual, pass])).unreported, undefined);
    for (const command of ['npm test>out.log', 'npm test&>out.log', 'npm test &> "test log"']) {
      const event = { ...fail, command };
      const result = await receipt([event], [claim('npm test')]);
      assert.equal(result.checks[0].confirmation, 'confirmed', command);
      assert.equal(result.checks[0].event.command, command);
      assert.equal((await receipt([event, { ...pass, command: 'npm test' }])).unreported, undefined);
    }
  });
  await test('unreported: the path of a redirect is not part of the executable path', async () => {
    for (const command of ['pytest>logs/results', './bin/pytest&>logs/results']) {
      const result = await receipt([{ ...fail, command }]);
      assert.deepEqual(result.unreported, [{ ...warning, command }]);
    }
    assert.equal((await receipt([{ ...fail, command: 'cat>logs/pytest' }])).unreported, undefined);
  });
  await test('unreported: a redirect inside a quoted argument is part of the test name', async () => {
    for (const quote of ['"', "'"]) {
      const command = 'npm test -- ' + quote + 'a > b' + quote;
      assert.equal(verification.testName(command + ' 2>&1'), command);
      const literal = 'npm test -- ' + quote + 'npm run test' + quote;
      assert.equal(verification.testName(literal), literal);
      const result = await receipt([{ ...fail, command }, { ...pass, command: 'npm test -- ' + quote + 'a' + quote }]);
      assert.deepEqual(result.unreported, [{ ...warning, command }]);
    }
  });
  await test('unreported: a gap cannot hide a failure and a skipped check gets its exit', async () => {
    const npm = { ...fail, command: 'npm test' };
    for (const gap of ['did not run npm test:e2e', 'npm test on Windows']) {
      assert.deepEqual((await receipt([npm], [], [gap])).unreported, [{ ...warning, command: 'npm test' }]);
    }
    const result = await receipt([npm], [{ command: 'npm test', outcome: 'skipped', note: 'no time' }]);
    assert.equal(result.unreported, undefined);
    assert.equal(result.checks[0].exit_code, 1);
    assert.equal(result.checks[0].confirmation, 'skipped');
    assert.ok(verificationLines(result).includes('- skipped [exit 1]: npm test — no time'));
    assert.equal(verificationLines(result)[0], 'Verification: static-analysis-only · 1 check failed: npm test (reported as skipped)');
  });
  await test('unreported: only a known pass in the same folder clears a failure', async () => {
    assert.ok(!('unreported' in await receipt([fail, pass])));
    assert.deepEqual((await receipt([fail, other])).unreported, [warning]);
    assert.deepEqual((await receipt([fail, masked])).unreported, [warning]);
    assert.deepEqual((await receipt([fail, execute(command + ' | tail -5', 0)])).unreported, [warning]);
  });
  await test('unreported: inconclusive exits, missing runners and non-tests stay quiet', async () => {
    const ignored = [chain, masked, execute('cd missing && ' + command, [1, 2]),
      execute('./missing/pytest -q', 127), execute('grep -q nothing a.test.mjs', 1),
      execute('node -e "process.exit(1)"', 1),
      ...['npm run lint', "rg 'pytest -q' README.md"].map(command => ({ ...fail, command }))];
    assert.ok(!('unreported' in await receipt(ignored)));
  });
  await test('test names: recognize test programs after launchers and directory changes', () => {
    for (const check of ['cd api && npm test', 'CI=true npx vitest', 'uv run python3 -m pytest', 'node tests/run.mjs',
      'env CI=1 /bin/go test ./...', './gradlew :app:test', 'pnpm exec playwright test']) {
      assert.ok(verification.runsTests(check), check);
    }
    for (const check of ['node --test-reporter spec', 'echo npm test', 'pytest-helper', 'npm run lint']) {
      assert.equal(verification.runsTests(check), false, check);
    }
  });
}

export async function matchingTests(test, dir) {
  const file = path.join(dir, 'matching.events.jsonl');
  await unreportedTests(test, dir);
  await recheckTests(test, file);
  for (const { name, label, checks, failures } of failureCases) {
    await test(`verification summary: ${name}`, () => {
      const receipt = { label, checks, gaps: [] };
      const suffix = failures.length ? ` · ${failures.length} check${failures.length === 1 ? '' : 's'} failed: ${failures.join(', ')}` : '';
      assert.equal(verificationSummary(receipt), label + suffix);
      assert.equal(verificationLines(receipt)[0], 'Verification: ' + label + suffix);
    });
  }
  for (const { name, checks, hasFailure } of rerunCases) {
    await test(`verification reruns: ${name}`, async () => {
      const receipt = { label: 'executed', checks, gaps: [] };
      const expected = hasFailure ? `executed · 1 check failed: ${checks.find((c) => c.outcome === 'failed').command}` : 'executed';
      if (checks.every((c) => c.event?.index !== undefined)) {
        const events = checks.map((c) => c.event).sort((a, b) => a.index - b.index);
        fs.writeFileSync(file, events.map(({ command, loggedCommand, index, ...event }) => JSON.stringify({
          type: 'item.completed', item: { type: 'command_execution', command: loggedCommand ?? command, ...event },
        })).join('\n'));
        const claims = checks.map(({ command, outcome, note }) => ({ command, outcome, note }));
        assert.deepEqual(await confirmVerification({ checks: claims }, file), receipt);
      }
      assert.equal(verificationSummary(receipt), expected);
      assert.equal(verificationLines(receipt).filter((line) => line.startsWith('- ')).length, 2);
    });
  }
  await test('verification matching: an early shell exit is not a failed final check', async () => {
    const cases = ['set -e', 'set -eu', 'set -u', 'set -o errexit', 'set -euo pipefail', 'setopt errexit',
      'builtin set -e', 'emulate -L sh -o errexit', 'trap "exit 3" ZERR'];
    for (const shell of ['sh', 'zsh']) {
      const settings = shell === 'sh' ? cases.slice(0, 4) : cases;
      const failures = settings.map(setting => [
        setting + '\n' + (setting === 'set -u' ? 'echo "$TWICE_UNSET"' : 'false'), 'printf ran', 'unconfirmed',
      ]);
      failures.push(['set -u', 'printf ran "$TWICE_UNSET"', 'unconfirmed'], ['set -e', 'test -f missing', 'confirmed']);
      if (shell === 'zsh') failures.push(['set -euo pipefail', 'test -f missing', 'confirmed'],
        ['setopt errexit nounset', 'test -f missing', 'confirmed']);
      for (const [prefix, last, expected] of failures) {
        const command = prefix + '\n' + last;
        const r = spawnSync(shell, [...(shell === 'zsh' ? ['-f'] : []), '-c', command],
          { cwd: dir, encoding: 'utf8', env: { ...process.env, TWICE_UNSET: undefined } });
        if (shell === 'zsh' && r.error?.code === 'ENOENT') break;
        assert.ok(r.status > 0 && !r.stdout.includes('ran'), `${shell} ${command}: ${r.stderr}`);
        fs.writeFileSync(file, JSON.stringify({ type: 'item.completed', item: {
          type: 'command_execution', command, exit_code: r.status, status: 'failed',
        } }));
        for (const claim of [last, command]) {
          const receipt = await confirmVerification({ checks: [{ command: claim, outcome: 'failed', note: '' }] }, file);
          assert.equal(receipt.checks[0].confirmation, claim === last || prefix.startsWith('trap ') ? expected : 'confirmed', command);
        }
      }
    }
  });
  await test('verification matching: traps and noexec invalidate the entire event', async () => {
    const masked = ['trap "exit 0" EXIT', 'builtin trap "exit 0" EXIT', 'command trap "exit 0" EXIT',
      'FOO=1 command -- builtin "trap" "" EXIT', 'set -n', 'set -en', 'set -fxn', 'set -o noexec',
      "builtin set '-o' NO_EXEC", 'setopt noexec', 'setopt NO_EXEC', 'setopt errexit n_oExEc', 'unsetopt exec'];
    const commands = [
      ['set -e; trap "exit 0" EXIT; node --check app.js; node --test smoke.js', 'node --test smoke.js'],
      ['npm test && trap "exit 0" EXIT', 'npm test'],
      ...masked.flatMap(setting => [' && ', '; '].map(op => [setting + op + 'npm test', 'npm test'])),
    ];
    for (const [command, segment] of commands) {
      for (const exit_code of [0, 1]) {
        fs.writeFileSync(file, JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command, exit_code } }));
        for (const claim of [segment, command]) {
          const outcome = exit_code ? 'failed' : 'passed';
          const receipt = await confirmVerification({ checks: [{ command: claim, outcome, note: '' }] }, file);
          assert.equal(receipt.checks[0].confirmation, 'unconfirmed', `${command} (${outcome}, ${claim})`);
        }
      }
    }
  });
  for (const { name, claim, events, want, selected, outcome = 'passed' } of [
    ...['emulate -L sh', 'set -q', 'set -f', 'set +n', 'set +o noexec', 'setopt exec', 'set -- -n'].map(setting => ({
      name: `success after ${setting} still proves the check ran`, claim: 'npm test',
      events: [[`${setting}; npm test`, 0]], want: 'confirmed',
    })),
    { name: 'traps inside a named script are outside the event', claim: 'sh test.sh', events: [['sh test.sh', 0]], want: 'confirmed' },
    { name: 'bash syntax check keeps its prior result', claim: 'bash -n script.sh', events: [['bash -n script.sh', 0]], want: 'unconfirmed' },
    ...['set -e', 'set -eu', 'set -euo pipefail', 'set -uxe', 'set -o errexit -o nounset',
      'set -x; set -e; set -o pipefail', 'setopt errexit', 'setopt ERR_EXIT NO_UNSET pipe_fail xtrace',
      'builtin set -e', 'command -- set -u', 'set -e; builtin setopt xtrace'].map(setting => ({
      name: `known settings alone before a failing check: ${setting}`, claim: 'npm test', outcome: 'failed',
      events: [[`${setting}${setting === 'set -euo pipefail' ? '\n' : '; '}npm test`, 1]], want: 'confirmed',
    })),
    ...['set -e; cd app', 'set -e; set -o unknown', 'set -q', 'setopt unknown', 'trap "exit 3" ZERR',
      'emulate -L sh -o errexit', 'unsetopt unset'].map(prefix => ({
      name: `a failure after ${prefix} need not belong to the check`, claim: 'npm test', outcome: 'failed',
      events: [[`${prefix}; npm test`, 1]], want: 'unconfirmed',
    })),
    ...['set -u', 'set -euo pipefail', 'set -o nounset; set -e', 'setopt NO_UNSET'].map(setting => ({
      name: `expansion after ${setting} can fail before the check runs`, claim: 'npm test "$TWICE_UNSET"', outcome: 'failed',
      events: [[`${setting}; npm test "$TWICE_UNSET"`, 1]], want: 'unconfirmed',
    })),
    { name: 'a single-quoted dollar after nounset is literal', claim: "npm test '$TWICE_UNSET'", outcome: 'failed',
      events: [["set -u; npm test '$TWICE_UNSET'", 1]], want: 'confirmed' },
    ...['set -u', 'set -xe', 'set -o nounset', 'set -o pipefail -e', 'set -unknown', 'set --errexit',
      'command set -eu', 'builtin setopt ERR_EXIT', 'unsetopt unset', 'command -- unsetopt NO_ERR_EXIT',
      'command builtin trap "exit 3" ZERR', 'emulate -L sh', "FOO=a 'set' '-e'"].map(setting => ({
      name: `a failure after ${setting} may precede the check`, claim: 'npm test', outcome: 'failed',
      events: [[`${setting}; check; npm test`, 1]], want: 'unconfirmed',
    })),
    ...['set -x', 'set +e', 'set -o pipefail', 'builtin set -x', 'printf "set -e"'].map(setting => ({
      name: `a failure after ${setting} confirms the check failed`, claim: 'npm test', outcome: 'failed',
      events: [[`${setting}; check; npm test`, 1]], want: 'confirmed',
    })),
    { name: 'a successful last segment after set -e is confirmed', claim: 'npm test',
      events: [['set -e; check; npm test', 0]], want: 'confirmed' },
    { name: 'ls inside tools cannot replace a failing exact event', claim: 'pytest tests/test_tools.py',
      events: [['pytest tests/test_tools.py', 1], ['ls', 0]], want: 'contradicted', selected: 'pytest tests/test_tools.py' },
    { name: 'a bare executable cannot confirm a longer command', claim: 'node tests/check.mjs', events: [['node', 0]], want: 'unconfirmed' },
    { name: 'a read command inside an argument cannot confirm a check', claim: 'node --test "cat x.test.mjs"', events: [['cat x', 0]], want: 'unconfirmed' },
    { name: 'pwd inside a filename cannot confirm a check', claim: 'node test_pwd.mjs', events: [['pwd', 0]], want: 'unconfirmed' },
    { name: 'npm test is distinct from npm test:e2e', claim: 'npm test', events: [['npm test:e2e', 0]], want: 'unconfirmed' },
    { name: 'a complete segment after cd confirms a check', claim: 'npm test', events: [['cd pkg && npm test', 0]], want: 'confirmed' },
    { name: 'extra arguments change even a complete segment', claim: 'npm test', events: [['cd pkg && npm test -- --runInBand', 0]], want: 'unconfirmed' },
    { name: 'collecting tests does not run pytest', claim: 'pytest', events: [['pytest --collect-only', 0]], want: 'unconfirmed' },
    { name: 'a git subcommand is not bare git', claim: 'git', events: [['git status', 0]], want: 'unconfirmed' },
    { name: 'separating spaces and tabs can vary', claim: 'node --test "a  b"', events: [['node  \t--test "a  b"', 0]], want: 'confirmed' },
    { name: 'argument quoting is matched as written', claim: "node --test 'a b'", events: [['node --test "a b"', 0]], want: 'unconfirmed' },
    { name: 'spaces inside quoted arguments stay significant', claim: "node --test 'a b'", events: [["node --test 'a  b'", 0]], want: 'unconfirmed' },
    { name: 'a quoted newline is part of the argument', claim: 'node -e "a b"', events: [['node -e "a\nb"', 0]], want: 'unconfirmed' },
    { name: 'an escaped space followed by a separator starts another argument', claim: 'verify a\\ b',
      events: [['verify a\\  b', 0]], want: 'unconfirmed' },
    { name: 'quoted spaces inside a substitution cannot collapse into another argument', claim: 'verify "$(echo "a b")"',
      events: [['verify "$(echo "a  b")"', 0]], want: 'unconfirmed' },
    { name: 'a literal command used to set up the test environment preserves the test exit',
      claim: 'ESBUILD="$(npm root -g)/esbuild" node tests/mod.mjs',
      events: [['ESBUILD="$(npm root -g)/esbuild" node tests/mod.mjs', 0]], want: 'confirmed' },
    { name: 'a shell operator cannot be part of a harness executable path', claim: 'node --test',
      events: [['/bin/true||/bin/zsh -c "node --test"', 0]], want: 'unconfirmed' },
    { name: 'a literal inner shell script still exposes a nested check', claim: 'node --test',
      events: [["bash -c 'node --test'", 0]], want: 'confirmed' },
    { name: 'exact events outrank later compound matches', claim: 'npm test',
      events: [['npm test', 1], ['cd pkg && npm test', 0]], want: 'contradicted', selected: 'npm test' },
    { name: 'the last event at the best match level wins', claim: 'npm test',
      events: [['npm test', 0], ['npm test', 1], ['cd pkg && npm test', 0]], want: 'contradicted', selected: 'npm test' },
    { name: 'the last segment match wins when no exact event exists', claim: 'npm test',
      events: [['cd first && npm test', 1], ['cd second && npm test', 0]], want: 'confirmed', selected: 'cd second && npm test' },
    { name: 'a partial compound claim is unconfirmed', claim: 'npm test && npm run lint', events: [['npm test', 0]], want: 'unconfirmed' },
    { name: 'separate events cannot establish a compound invocation', claim: 'npm test && npm run lint',
      events: [['npm test', 0], ['npm run lint', 0]], want: 'unconfirmed' },
    { name: 'cd in another shell cannot establish the directory of a test', claim: 'cd pkg && npm test',
      events: [['cd pkg', 0], ['npm test', 0]], want: 'unconfirmed' },
    { name: 'one event cannot stand for two repeated compound segments', claim: 'npm test && npm test', events: [['npm test', 0]], want: 'unconfirmed' },
    { name: 'operators inside quoted arguments are not segments', claim: 'npm test', events: [["printf '%s' 'npm test && pwd'", 0]], want: 'unconfirmed' },
    { name: 'a command substitution is not a top-level segment', claim: 'npm test', events: [['printf "%s" "$(npm test)"', 0]], want: 'unconfirmed' },
    { name: 'newlines separate commands rather than arguments', claim: 'npm test pwd', events: [['npm test\npwd', 0]], want: 'unconfirmed' },
    { name: 'a pipe hides the test segment exit', claim: 'pytest -q', events: [['pytest -q | tail -5', 0]], want: 'unconfirmed' },
    { name: 'OR true hides the test segment exit', claim: 'npm test', events: [['npm test || true', 0]], want: 'unconfirmed' },
    { name: 'a later echo hides the lint segment exit', claim: 'make lint', events: [['make lint; echo done', 0]], want: 'unconfirmed' },
    { name: 'backgrounding hides an AND chain failure', claim: 'npm test', events: [['npm test && false & true', 0]], want: 'unconfirmed' },
    { name: 'a successful AND chain proves its final test passed', claim: 'go test ./...', events: [['cd pkg && go test ./...', 0]], want: 'confirmed' },
    { name: 'a final sequence segment can contradict a passed claim', claim: 'npm test', events: [['a; npm test', 1]], want: 'contradicted' },
    { name: 'a final sequence segment can confirm a failed claim', claim: 'npm test', outcome: 'failed', events: [['a; npm test', 1]], want: 'confirmed' },
    { name: 'an AND failure does not show whether the final test ran', claim: 'npm test', events: [['cd pkg && npm test', 1]], want: 'unconfirmed' },
    { name: 'an AND failure cannot confirm the final test failed', claim: 'npm test', outcome: 'failed', events: [['cd pkg && npm test', 1]], want: 'unconfirmed' },
    { name: 'an AND success proves an earlier test passed', claim: 'npm test', events: [['npm test && echo done', 0]], want: 'confirmed' },
    { name: 'an AND failure cannot identify an earlier failed segment', claim: 'npm test', outcome: 'failed', events: [['npm test && echo done', 1]], want: 'unconfirmed' },
    { name: 'an earlier newline segment has no exit evidence', claim: 'npm test', events: [['npm test\npwd', 0]], want: 'unconfirmed' },
    { name: 'a final newline segment can confirm failure', claim: 'npm test', outcome: 'failed', events: [['pwd\nnpm test', 1]], want: 'confirmed' },
    { name: 'a mixed sequence with AND can skip its final test on failure', claim: 'npm test', outcome: 'failed', events: [['a; cd pkg && npm test', 1]], want: 'unconfirmed' },
    { name: 'a mixed sequence with AND proves its final test on success', claim: 'npm test', events: [['a; cd pkg && npm test', 0]], want: 'confirmed' },
    { name: 'a safe earlier segment event cannot prove a later masked attempt', claim: 'npm test', events: [['cd pkg && npm test', 0], ['npm test || true', 0]], want: 'unconfirmed' },
    { name: 'an exact OR claim cannot prove verification passed', claim: 'npm test || true', events: [['npm test || true', 0]], want: 'unconfirmed' },
    ...[
      'env -i A=1 cmd', 'env -u NAME cmd', 'env -i -u NAME cmd', 'env --ignore-environment --unset=NAME cmd',
      "/usr/bin/env 'A=1' -i -u ONE B=2 --unset=TWO -u THREE -- cmd", 'command env -i env -i cmd',
    ].map((command) => ({ name: `environment changes preserve the exit in ${command}`,
      claim: command, events: [[command, 0]], want: 'confirmed' })),
    { name: 'a failing command in an empty environment contradicts passed', claim: 'env -i cmd',
      events: [['env -i cmd', 1]], want: 'contradicted', selected: 'env -i cmd' },
    { name: 'env options stay part of the match', claim: 'env -i cmd', events: [['cmd', 0]], want: 'unconfirmed' },
    ...[
      "env -S 'cmd'", "env -i -S 'cmd'", "env -i A=1 -S 'cmd'", "env -u NAME --split-string 'cmd'",
      "env --split-string='cmd'", "env -i sh -c 'npm test || true'", 'env -P /x cmd', 'env -u "$NAME" cmd',
      'env -i --unset= cmd', 'env -u -S cmd', 'command -i cmd', 'builtin -i cmd', 'time -i cmd', 'nohup -i cmd',
    ].map((command) => ({ name: `untrusted wrapper stays unconfirmed in ${command}`,
      claim: command, events: [[command, 0]], want: 'unconfirmed', selected: command })),
    ...[
      "bash -c 'npm test || true'", "sh -c 'pytest; echo ok'", "eval 'npm test || true'",
      "cd pkg && sh -c 'pytest; echo ok'", "env MODE=test bash -c 'npm test || true'",
      "command eval 'npm test || true'", "CHECK=1 'eval' 'npm test || true'",
      "sh -c 'npm test || true' arg0", "sh <<< 'npm test || true'",
      "time bash -c 'npm test || true'", "bash /dev/stdin <<'EOF'\nnpm test || true\nEOF",
      'echo "$(npm test || true)"', "env '-Ssh -c \"npm test || true\"'",
      // '+' options and options after env assignments still hand the exit to an inline script.
      "sh +e -c 'npm test || true'", "bash +x -c 'pytest; echo ok'", "zsh +o nomatch -c 'npm test || true'",
      "bash -o pipefail -c 'npm test || true'", "env FOO=1 -S \"sh -c 'npm test || true'\"",
      "env A=1 B=2 -S \"sh -c 'pytest; echo ok'\"",
    ].map((command) => ({ name: `a masked shell exit stays unconfirmed in ${command}`,
      claim: command, events: [[command, 0]], want: 'unconfirmed' })),
    { name: 'an inner eval cannot supply exit evidence for an AND segment', claim: 'npm test',
      events: [["eval 'exit 0' && npm test", 0]], want: 'unconfirmed' },
    { name: 'an exact pipeline cannot prove verification passed', claim: 'pytest -q | tail -5', events: [['pytest -q | tail -5', 0]], want: 'unconfirmed' },
    { name: 'an exact sequence success can hide an earlier failure', claim: 'make lint; echo done', events: [['make lint; echo done', 0]], want: 'unconfirmed' },
    { name: 'an exact AND success proves verification passed', claim: 'a && b', events: [['a && b', 0]], want: 'confirmed' },
    { name: 'an exact AND failure proves verification failed', claim: 'a && b', outcome: 'failed', events: [['a && b', 1]], want: 'confirmed' },
    { name: 'an exact sequence failure proves verification failed', claim: 'a; b', outcome: 'failed', events: [['a; b', 1]], want: 'confirmed' },
    { name: 'an exact sequence failure contradicts passed', claim: 'a; b', events: [['a; b', 1]], want: 'contradicted' },
    { name: 'an exact sequence success does not contradict a failed check', claim: 'a; b', outcome: 'failed', events: [['a; b', 0]], want: 'unconfirmed' },
    { name: 'an exact newline sequence success can hide failure', claim: 'a\nb', events: [['a\nb', 0]], want: 'unconfirmed' },
    { name: 'an exact newline sequence failure proves failure', claim: 'a\nb', outcome: 'failed', events: [['a\nb', 1]], want: 'confirmed' },
    { name: 'descriptor redirects keep the command exit', claim: 'node x 2>&1', events: [['node x 2>&1', 1]], want: 'contradicted' },
    { name: 'file redirects keep the command exit', claim: 'node x > log', events: [['node x > log', 0]], want: 'confirmed' },
    { name: 'redirects in an AND chain preserve its failure', claim: 'node x 2>&1 && node y > log', outcome: 'failed', events: [['node x 2>&1 && node y > log', 1]], want: 'confirmed' },
    { name: 'an exact pipeline failure has no verification evidence', claim: 'pytest -q | tail -5', outcome: 'failed', events: [['pytest -q | tail -5', 1]], want: 'unconfirmed' },
    { name: 'an exact OR failure has no verification evidence', claim: 'npm test || true', outcome: 'failed', events: [['npm test || true', 1]], want: 'unconfirmed' },
    { name: 'an exact background list cannot prove passed', claim: 'npm test & true', events: [['npm test & true', 0]], want: 'unconfirmed' },
    { name: 'an exact backgrounded AND chain cannot prove passed', claim: 'npm test && false & true', events: [['npm test && false & true', 0]], want: 'unconfirmed' },
    { name: 'an exact grouped mask cannot prove passed', claim: '(npm test || true)', events: [['(npm test || true)', 0]], want: 'unconfirmed' },
    { name: 'an opaque exact command cannot bypass masking rules', claim: 'npm test || true # note', events: [['npm test || true # note', 0]], want: 'unconfirmed' },
    { name: 'quoted pipes in arguments keep the single command exit', claim: "node x --name 'a|b'", events: [["node x --name 'a|b'", 0]], want: 'confirmed' },
    { name: 'an exact failed compound event keeps its complete command exit', claim: 'cd pkg && npm test', events: [['cd pkg && npm test', 1]], want: 'contradicted' },
    // a here-document body is the program's data, not shell: the exit is the program's
    ...(() => {
      const script = "python3 - <<'PY'\nimport sys\n# a comment, not shell: || true\nsys.exit(0)\nPY";
      return [
        { name: 'a script fed on a here-document is confirmed by its exit', claim: script, events: [[script, 0]], want: 'confirmed' },
        { name: 'a failing here-document script contradicts passed', claim: script, events: [[script, 1]], want: 'contradicted' },
        { name: 'another script with the same first line cannot confirm a check', claim: script,
          events: [["python3 - <<'PY'\nprint('other')\nPY", 0]], want: 'unconfirmed' },
        { name: 'a pipe after a here-document hides its exit', claim: "python3 - <<'PY' | tail -1\nprint(1)\nPY",
          events: [["python3 - <<'PY' | tail -1\nprint(1)\nPY", 0]], want: 'unconfirmed' },
        { name: 'a command after a here-document hides its exit', claim: `${script}\necho done`, events: [[`${script}\necho done`, 0]], want: 'unconfirmed' },
        { name: 'a shell fed a here-document runs its body as commands', claim: "bash <<'EOF'\nnpm test || true\nEOF",
          events: [["bash <<'EOF'\nnpm test || true\nEOF", 0]], want: 'unconfirmed' },
        { name: 'an unquoted here-document runs substitutions out of the exit\'s sight', claim: "python3 - <<PY\nprint('$(npm test || true)')\nPY",
          events: [["python3 - <<PY\nprint('$(npm test || true)')\nPY", 0]], want: 'unconfirmed' },
        { name: 'an unterminated here-document proves nothing', claim: "python3 - <<'PY'\nprint(1)", events: [["python3 - <<'PY'\nprint(1)", 0]], want: 'unconfirmed' },
        { name: 'a here-document with <<- may indent its delimiter with tabs', claim: "node - <<-'JS'\n\tconsole.log(1)\n\tJS",
          events: [["node - <<-'JS'\n\tconsole.log(1)\n\tJS", 0]], want: 'confirmed' },
        { name: 'a here-string keeps the command exit', claim: "python3 - <<< 'print(1)'", events: [["python3 - <<< 'print(1)'", 0]], want: 'confirmed' },
      ];
    })(),
    ...[['||', 'unconfirmed'], [';', 'confirmed'], ['|', 'unconfirmed'], ['\n', 'confirmed']].map(([op, want]) => ({
      name: `exit evidence for a final segment after ${JSON.stringify(op)}`, claim: 'npm test', events: [[`false ${op} npm test`, 0]], want })),
    { name: 'separate OR components do not bypass masking rules', claim: 'npm test || npm run lint',
      events: [['npm test', 1], ['npm run lint', 0]], want: 'unconfirmed' },
    { name: 'a sequence final success does not hide a separate failed check', claim: 'npm test; npm run lint',
      events: [['npm test', 1], ['npm run lint', 0]], want: 'unconfirmed' },
    { name: 'separate pipeline components cannot bypass masking rules', claim: 'npm test | npm run lint',
      events: [['npm test', 1], ['npm run lint', 0]], want: 'unconfirmed' },
  ]) {
    await test(`verification matching: ${name}`, async () => {
      fs.writeFileSync(file, events.map(([command, exit_code]) => JSON.stringify({
        type: 'item.completed', item: { type: 'command_execution',
          command: `/bin/zsh -lc '${command.replace(/'/g, "'\\''")}'`, exit_code, status: exit_code ? 'failed' : 'completed' },
      })).join('\n'));
      const receipt = await confirmVerification({ checks: [{ command: claim, outcome, note: '' }], gaps: [] }, file);
      const check = receipt.checks[0];
      assert.equal(check.confirmation, want);
      assert.equal(receipt.label, want === 'confirmed' ? 'executed' : 'static-analysis-only');
      if (selected) assert.equal(check.event.command, selected);
    });
  }
  await test('verification matching: the review receipt confirms all 19 runs including the isolated Python probes', async () => {
    const receipt = await reviewReceipt(dir);
    assert.equal(receipt.label, 'partial');
    assert.deepEqual(receipt.checks.map((c) => c.confirmation), [...Array(19).fill('confirmed'), 'skipped', 'skipped']);
    assert.deepEqual(receipt.checks.map((c) => c.event?.exit_code), [...Array(7).fill(0), ...Array(12).fill(1), undefined, undefined]);
  });
  // One command listed more than once: each entry answers for its own run, in the order they were listed.
  for (const { name, checks, events, want, exits, label } of [
    { name: 'a failed run and its passing rerun are both confirmed', checks: [['verify', 'failed'], ['verify', 'passed']],
      events: [['verify', 1], ['verify', 0]], want: ['confirmed', 'confirmed'], exits: [1, 0], label: 'executed' },
    { name: 'the entries take the latest runs', checks: [['verify', 'failed'], ['verify', 'passed']],
      events: [['verify', 1], ['verify', 1], ['verify', 0]], want: ['confirmed', 'confirmed'], exits: [1, 0], label: 'executed' },
    { name: 'a later failure is not hidden by the order of the entries', checks: [['verify', 'failed'], ['verify', 'passed']],
      events: [['verify', 0], ['verify', 1]], want: ['contradicted', 'contradicted'], exits: [0, 1], label: 'static-analysis-only' },
    { name: 'one run cannot answer for two entries', checks: [['verify', 'passed'], ['verify', 'passed']],
      events: [['verify', 0]], want: ['unconfirmed', 'confirmed'], exits: [undefined, 0], label: 'partial' },
    { name: 'the whole command owns its event ahead of a later segment claim', checks: [['cd pkg && verify', 'passed'], ['verify', 'passed']],
      events: [['cd pkg && verify', 0]], want: ['confirmed', 'unconfirmed'], exits: [0, undefined], label: 'partial' },
    { name: 'the same allocation holds with the claims reversed', checks: [['verify', 'passed'], ['cd pkg && verify', 'passed']],
      events: [['cd pkg && verify', 0]], want: ['unconfirmed', 'confirmed'], exits: [undefined, 0], label: 'partial' },
    { name: 'two segment claims need two events', checks: [['verify', 'passed'], ['lint', 'passed']],
      events: [['verify && lint', 0]], want: ['unconfirmed', 'confirmed'], exits: [undefined, 0], label: 'partial' },
    { name: 'independent runs can support both claims', checks: [['cd pkg && verify', 'passed'], ['verify', 'passed']],
      events: [['cd pkg && verify', 0], ['cd next && verify', 0]], want: ['confirmed', 'confirmed'], exits: [0, 0], label: 'executed' },
    { name: 'another command between the runs changes nothing', checks: [['verify', 'failed'], ['lint', 'passed'], ['verify', 'passed']],
      events: [['verify', 1], ['lint', 0], ['verify', 0]], want: ['confirmed', 'confirmed', 'confirmed'], exits: [1, 0, 0], label: 'executed' },
    { name: 'a skipped entry takes no run', checks: [['verify', 'skipped'], ['verify', 'passed']],
      events: [['verify', 0]], want: ['skipped', 'confirmed'], exits: [undefined, 0], label: 'partial' },
  ]) {
    await test(`verification matching: ${name}`, async () => {
      fs.writeFileSync(file, events.map(([command, exit_code]) => JSON.stringify({ type: 'item.completed', item: {
        type: 'command_execution', command, exit_code, status: exit_code ? 'failed' : 'completed' } })).join('\n'));
      const receipt = await confirmVerification({ checks: checks.map(([command, outcome]) => ({ command, outcome, note: '' })), gaps: [] }, file);
      assert.deepEqual(receipt.checks.map((c) => c.confirmation), want);
      assert.deepEqual(receipt.checks.map((c) => c.event?.exit_code), exits);
      assert.deepEqual(receipt.checks.map((c) => c.command), checks.map(([command]) => command), 'the entries keep their order');
      assert.equal(receipt.label, label);
    });
  }
  for (const shell of ['/bin/zsh -c', 'sh -c', '/usr/bin/bash -lc', 'bash --login -c', 'zsh -l -c', '/bin/dash -c']) {
    await test(`verification matching: the ${shell} harness wrapper exposes the check's own exit`, async () => {
      const command = "node --test 'two words'";
      fs.writeFileSync(file, JSON.stringify({ type: 'item.completed', item: { type: 'command_execution',
        command: `${shell} "${command}"`, exit_code: 2, status: 'failed' } }));
      const receipt = await confirmVerification({ checks: [{ command, outcome: 'failed', note: '' }] }, file);
      assert.equal(receipt.checks[0].confirmation, 'confirmed');
      assert.equal(receipt.checks[0].event.command, command);
    });
  }
  await test('verification report: a segment match shows the full saved command and preserves its quoted argument', async () => {
    const command = "cd pkg && node --test 'two  spaces'";
    fs.writeFileSync(file, JSON.stringify({ type: 'item.completed', item: { type: 'command_execution',
      command, exit_code: 0, status: 'completed' } }));
    const receipt = await confirmVerification({ checks: [{ command: "node --test 'two  spaces'", outcome: 'passed', note: '' }] }, file);
    assert.equal(receipt.checks[0].event.command, command);
    assert.ok(verificationLines(receipt).some((line) => line.includes(command)));
  });
  await test('verification report: saved multi-event receipts still render every command and exit', () => {
    const receipt = { label: 'executed', gaps: [], checks: [{ command: 'verify && lint', outcome: 'failed', confirmation: 'confirmed',
      events: [{ command: 'verify', exit_code: 0 }, { command: 'lint', exit_code: 1 }] }] };
    const report = verificationLines(receipt).join('\n');
    assert.match(report, /verify: exit 0/);
    assert.match(report, /lint: exit 1/);
  });
  await test('verification matching: a here-document script in the double-quoted wrapper Codex logs is confirmed', async () => {
    // Codex logs `/bin/zsh -lc "python3 - <<'PY' … PY"`; the check names the script as written.
    const script = "python3 - <<'PY'\nfrom pathlib import Path\nassert Path('a.txt').read_text() == \"x\", 'differs'\nprint('PASS')\nPY";
    fs.writeFileSync(file, JSON.stringify({ type: 'item.completed', item: { type: 'command_execution',
      command: `/bin/zsh -lc "${script.replace(/["\\$`]/g, '\\$&')}"`, exit_code: 0, status: 'completed' } }));
    const receipt = await confirmVerification({ checks: [{ command: script, outcome: 'passed', note: '' }], gaps: [] }, file);
    assert.equal(receipt.checks[0].confirmation, 'confirmed');
    assert.equal(receipt.label, 'executed');
  });
}

async function recheckTests(test, file) {
  const rounds = (...turns) => turns.map((checks, i) => ({ n: i + 1, verification: { checks } }));
  const closed = (...turns) => issueRecheck(rounds(...turns), { id: 'C1', closedRound: turns.length });
  const probe = { ...failed, issue: 'C1', note: 'Unexpected success.' };
  const second = { ...codexRun(1, 'make lint', 2), issue: 'C1', note: 'Warnings.' };
  const alternate = { ...codexRun(2, 'make check', 0), issue: 'C1', note: 'Updated tests.' };
  const lint = codexRun(3, 'make lint', 0);
  const contradicted = { ...codexRun(0, 'make build', 0), outcome: 'failed', confirmation: 'contradicted', issue: 'C1' };
  const success = { round: 2, exit: 0 };
  for (const [state, checks, testAgain, lintAgain] of [
    ['passed', [passed, lint], success, success],
    ['failed', [falsePass, lint], { round: 2, exit: 1 }, success],
    ['partial', [passed, alternate], success, null],
    ['other', [alternate], null, null],
    ['none', [{ ...alternate, issue: 'C2' }, contradicted], null, null],
  ]) {
    await test(`recheck: two failed commands → ${state}`, () => {
      assert.deepEqual(closed([probe, second], checks), {
        state, round: 1, checks: [
          { command: 'npm test', exit: 1, note: probe.note, again: testAgain },
          { command: 'make lint', exit: 2, note: second.note, again: lintAgain },
        ],
        ...(state === 'other' ? { other: { round: 2, command: 'make check', note: alternate.note } } : {}),
      });
    });
  }
  await test('recheck: compare the full logged command and cwd across snapshot copies', () => {
    const first = '/tmp/difftwice-review.aB3dE6g8/tree';
    const next = '/tmp/difftwice-review.q2R4s6T8/tree';
    const command = `cd '${first}/app' && npm test`;
    const evidence = { ...run(0, command, 2, { cwd: first }), issue: 'C1' };
    const rerun = run(0, `cd '${next}/app' && npm   test`, 0, { cwd: next });
    assert.deepEqual(closed([evidence], [rerun]), {
      state: 'passed', round: 1, checks: [{ command, note: '', exit: 2, again: { round: 2, exit: 0 } }],
    });
    const fromRoot = (path, exit) => ({ ...codexRun(0, `cd '${path}' && node tree/check.js`, exit), issue: 'C1' });
    assert.equal(closed([fromRoot('/tmp/difftwice-review.aB3dE6g8', 1)], [fromRoot('/tmp/difftwice-review.q2R4s6T8', 0)]).state, 'passed');
    for (const different of [
      run(0, command, 0), run(0, command, 0, { cwd: next + '/app' }),
      run(0, command + ' test_other', 0, { cwd: next }),
      ...['/var/tmp/difftwice-review.q2R4s6T8/tree', '/tmp/difftwice-review.q2R4s6T89/tree',
        '/tmp/my-difftwice-review.q2R4s6T8/tree', '/tmp/difftwice-review.q2R4s6T8/other'].map(path =>
        run(0, command.replace(first, path), 0, { cwd: first })),
    ]) assert.equal(closed([evidence], [different]).state, 'none');
    for (const pattern of ['check difftwice-review.ID', 'cd /tmp/my-difftwice-review.ID/tree', 'cd /tmp/difftwice-review.IDx/tree']) {
      const before = { ...codexRun(0, pattern.replace('ID', 'aB3dE6g8'), 1), issue: 'C1' };
      const after = codexRun(0, pattern.replace('ID', 'q2R4s6T8'), 0);
      assert.equal(closed([before], [after]).state, 'none');
    }
  });
  await test('recheck: only the closing round can confirm the result after the last edit', () => {
    for (const intermediate of [passed, failed, alternate]) {
      const result = closed([probe], [intermediate], []);
      assert.equal(result.state, 'none');
      assert.equal(result.checks[0].again, null);
    }
    assert.equal(closed([probe, second], [passed], [lint]).state, 'partial');
  });
  await test('recheck: a document must come from the current round, including a retry snapshot', () => {
    const doc = (round, exit, file = '0.md') =>
      codexRun(0, `node check /tmp/20261226-124032-dcf5/snapshots/r${round}/${file}`, exit);
    const evidence = { ...doc(2, 1), issue: 'C1' };
    for (const dir of ['3', '3-retry-Ab42cd']) assert.equal(closed([], [evidence], [doc(dir, 0)]).state, 'passed');
    assert.equal(closed([], [evidence], [doc(2, 0)]).state, 'none');
    assert.equal(closed([], [evidence], [doc(3, 0, '1.md')]).state, 'none');
    const cwd = n => `/tmp/20261226-124032-dcf5/snapshots/r${n}`;
    const from = (n, exit) => ({ ...run(0, 'node check 0.md', exit, { cwd: cwd(n) }), issue: 'C1' });
    const history = rounds([from(1, 1)], [from('2-retry-Ab42cd', 0)]);
    for (const r of history) r.snapshot = { docs: [{ snap: r.verification.checks[0].event.cwd + '/0.md' }] };
    assert.equal(issueRecheck(history, { id: 'C1', closedRound: 2 }).state, 'passed');
    history[1].verification.checks = [from(2, 0)];
    assert.equal(issueRecheck(history, { id: 'C1', closedRound: 2 }).state, 'none');
  });
  await test('recheck: the literal mktemp template does not name a previous copy', () => {
    // The runner's own recipe quotes the template. A review can also begin under the plugin's older name.
    const recipe = (name) => `review_tmp=$(mktemp -d "\${TMPDIR:-/tmp}/${name}.XXXXXXXX") && git archive HEAD | tar -x -C "$review_tmp" && node check "$review_tmp"`;
    for (const [first, next] of [['difftwice-review', 'difftwice-review'], ['duet-review', 'difftwice-review']]) {
      const before = { ...codexRun(0, recipe(first), 1), issue: 'C1' };
      assert.equal(closed([before], [codexRun(0, recipe(next), 0)]).state, 'passed', first);
    }
  });
  await test('recheck: copies made under the older name still count as copies', () => {
    const inside = (name) => `cd /tmp/${name}/tree && npm test`;
    for (const next of ['duet-review.q2R4s6T8', 'difftwice-review.q2R4s6T8']) {
      const before = { ...codexRun(0, inside('duet-review.aB3dE6g8'), 1), issue: 'C1' };
      assert.equal(closed([before], [codexRun(0, inside(next), 0)]).state, 'passed', next);
    }
  });
  await test('recheck: use the tree submitted in each round, keeping the base unchanged', () => {
    const first = 'a'.repeat(40), next = 'b'.repeat(40);
    const diff = (tree, exit, base = 'HEAD') => codexRun(0, `git diff --check ${base} ${tree}`, exit);
    const history = rounds([{ ...diff(first, 1), issue: 'C1' }], []);
    history[0].snapshot = { tree: first };
    history[1].snapshot = { tree: next };
    for (const [run, state] of [[diff(next, 0), 'passed'], [diff(first, 0), 'none'], [diff(next, 0, 'main'), 'none']]) {
      history[1].verification.checks = [run];
      assert.equal(issueRecheck(history, { id: 'C1', closedRound: 2 }).state, state);
    }
  });
  await test('recheck: linked controls on an old version cannot replace the evidence or confirm a fix', () => {
    const trees = ['a', 'b', 'c'].map(c => c.repeat(40));
    for (const target of [i => trees[i], i => `/tmp/difftwice-review.${'abc'[i].repeat(8)}/tree`,
      i => `/tmp/20261226-124032-dcf5/snapshots/r${i + 1}/0.md`]) {
      const check = (i, exit) => ({ ...codexRun(0, 'node check ' + target(i), exit), issue: 'C1' });
      const history = rounds([check(0, 1)], [check(0, 1)], [check(0, 0)]);
      history.forEach((r, i) => { r.snapshot = { tree: trees[i] }; });
      const result = () => issueRecheck(history, { id: 'C1', closedRound: 3 });
      assert.equal(result().state, 'none');
      assert.equal(result().round, 1);
      history[2].verification.checks.push(check(2, 0));
      assert.equal(result().state, 'passed');
    }
    // A comparison with a stable earlier base still tests the current snapshot.
    const diff = (i, exit) => ({ ...codexRun(0, `git diff --check ${trees[0]} ${trees[i]}`, exit), issue: 'C1' });
    const history = rounds([], [diff(1, 1)], [diff(2, 0)]);
    history.forEach((r, i) => { r.snapshot = { tree: trees[i] }; });
    assert.equal(issueRecheck(history, { id: 'C1', closedRound: 3 }).state, 'passed');
  });
  for (const where of ['command', 'cwd']) {
    await test(`recheck: ignore controls in earlier copies named in the ${where}, even before the failure`, () => {
      const copy = (i, name, exit) => {
        const dir = '/tmp/difftwice-review.' + name.repeat(8) + '/tree';
        return where === 'cwd' ? run(i, 'npm test', exit, { cwd: dir }) : codexRun(i, `cd ${dir} && npm test`, exit);
      };
      const before = copy(0, 'a', 0);
      const evidence = { ...copy(0, 'b', 1), issue: 'C1' };
      const regression = [evidence, copy(1, 'a', 0)];
      assert.equal(closed([before], regression, [copy(0, 'c', 0)]).state, 'passed');
      assert.equal(closed([before], [evidence], [before]).state, 'none');
      for (const i of [0, 1]) {
        const controls = [copy(i, 'b', 1), copy(1 - i, 'c', 0)].sort((a, b) => a.event.index - b.event.index);
        assert.equal(closed([evidence], controls).state, 'passed');
      }
    });
  }
  await test('recheck: a pass in a different copy first seen in the same round does not erase a regression', () => {
    const copy = (index, name, exit) => codexRun(index, `cd /tmp/difftwice-review.${name}/tree && npm test`, exit);
    const regression = { ...copy(0, 'aaaaaaaa', 1), issue: 'C1' };
    const control = copy(1, 'bbbbbbbb', 0);
    const next = copy(0, 'cccccccc', 0);
    const result = closed([], [regression, control], [next]);
    assert.equal(result?.state, 'passed');
    assert.equal(result.checks[0].command, regression.command);
    assert.equal(closed([regression], [copy(2, 'dddddddd', 1), next]).state, 'failed');
  });
  await test('recheck: a comparison against an older copy or tree keeps its original baseline', () => {
    const trees = ['a', 'b', 'c'].map(c => c.repeat(40));
    const dir = '/tmp/difftwice-review.aaaaaaaa/tree';
    const before = codexRun(0, `cd ${dir} && npm test`, 0);
    for (const command of [`diff ${dir}/a.js a.js`, `git diff --exit-code ${trees[0]}`]) {
      const evidence = { ...codexRun(0, command, 1), issue: 'C1' };
      const history = rounds([before], [evidence], [codexRun(0, command, 0)]);
      history.forEach((r, i) => { r.snapshot = { tree: trees[i] }; });
      const result = () => issueRecheck(history, { id: 'C1', closedRound: 3 });
      assert.deepEqual(result(), { state: 'passed', round: 2,
        checks: [{ command, note: '', exit: 1, again: { round: 3, exit: 0 } }] });
      history[2].verification.checks = [codexRun(0, command.replaceAll('aaaaaaaa', 'bbbbbbbb'), 0)];
      assert.equal(result().state, 'none');
      history[1].verification.checks.push(second);
      assert.deepEqual(result().checks.map(c => c.command), ['make lint']);
    }
  });
  await test('recheck: running inside an older copy is not a comparison with the working files', () => {
    const cwd = '/tmp/difftwice-review.aaaaaaaa/tree';
    const before = run(0, 'npm test', 0, { cwd });
    for (const check of [codexRun(0, `cd '${cwd}' && npm test`, 1), run(0, 'npm test', 1, { cwd }),
      codexRun(0, `set -e; cd "${cwd}" && npm test`, 1),
      codexRun(0, `cd -- "${cwd}" && node test /tmp/difftwice-review.bbbbbbbb/tree/a.js`, 1),
      run(0, 'node test /tmp/difftwice-review.bbbbbbbb/tree/a.js', 1, { cwd })]) {
      assert.equal(closed([before], [{ ...check, issue: 'C1' }], []), null);
    }
  });
  await test('recheck: one command can demonstrate two issues with different notes', () => {
    const another = { ...codexRun(1, 'npm test', 1), issue: 'C2', note: 'Wrong output.' };
    const history = rounds([probe, another], [passed]);
    for (const { issue: id, note } of [probe, another]) {
      const result = issueRecheck(history, { id, closedRound: 2 });
      assert.equal(result.checks[0].note, note);
      assert.equal(result.state, 'passed');
    }
  });
  await test('recheck: the logged exit of an identical sequence counts without confirming the whole sequence', async () => {
    for (const command of ['cd pkg; node t.mjs', 'cd pkg\nnode t.mjs']) {
      const history = [];
      for (const exit_code of [1, 0]) {
        fs.writeFileSync(file, JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command, exit_code } }));
        const check = { command, outcome: exit_code ? 'failed' : 'passed', note: 'Sequence.', issue: 'C1' };
        history.push(await confirmVerification({ checks: [check] }, file));
      }
      assert.equal(history[0].checks[0].confirmation, 'confirmed');
      assert.equal(history[1].checks[0].confirmation, 'unconfirmed');
      assert.equal(closed(...history.map(h => h.checks)).state, 'passed');
      assert.equal(history[1].label, 'static-analysis-only');
    }
    assert.equal(closed([{ ...probe, confirmation: 'unconfirmed' }], [passed]), null);
  });
  await test('recheck: unavailable and unknown exits neither prove nor repeat a failure', () => {
    for (const check of [
      ...[126, 127, null, '1'].map(exit => run(0, 'npm test', exit)),
      { ...failed, event: undefined },
    ]) {
      assert.equal(closed([{ ...check, issue: 'C1' }], [passed]), null);
      assert.equal(closed([probe], [check]).state, 'none');
    }
    assert.equal(closed([{ ...passed, issue: 'C1' }], []), null);
  });
  await test('recheck: last known run by event index wins even if listed first', () => {
    assert.equal(closed([passed, probe], []), null);
    assert.equal(closed([probe], [passed, failed]).state, 'passed');
    assert.equal(closed([probe], [failed, codexRun(2, 'npm test', 3), passed]).checks[0].again.exit, 3);
    assert.equal(closed([{ ...falsePass, issue: 'C1' }], [falseFailure]).state, 'passed');
  });
  await test('recheck: only the latest evidence and the last known repeat at closure count', () => {
    const history = rounds([probe], [second], [lint], [failed, { ...second, issue: 'C1' }], [lint]);
    const result = issueRecheck(history, { id: 'C1', closedRound: 4 });
    assert.deepEqual(result, {
      state: 'failed', round: 2, checks: [{ command: 'make lint', exit: 2, note: second.note, again: { round: 4, exit: 2 } }],
    });
    assert.equal(issueRecheck(history, { id: 'C1', closedRound: null }).round, 4);
    assert.equal(issueRecheck([{ n: 1 }], { id: 'C1' }), null);
    assert.equal(closed([], [probe]), null);
  });
}

export async function normalizationTests(test, dir) {
  await test('verification normalization: a pass needs an issue in this reply but no explanation', () => {
    const linked = { command: 'npm test', outcome: 'passed', issue: 'C1', note: '' };
    const checks = [linked, { ...linked, issue: 'C2' }, { ...linked, outcome: 'failed' }, { ...linked, outcome: 'skipped' }];
    const receipt = verificationClaims({ checks }, new Set(['C1']));
    assert.deepEqual(receipt.checks.map(c => c.issue), ['C1', undefined, undefined, undefined]);
  });
  await test('verification normalization: malformed receipts keep valid checks and expose the missing coverage', async () => {
    const file = path.join(dir, 'normalization.events.jsonl');
    fs.writeFileSync(file, JSON.stringify({ type: 'item.completed', item: {
      type: 'command_execution', command: 'node --test', exit_code: 0, status: 'completed',
    } }));
    const valid = { command: 'node --test', outcome: 'passed', note: '' };
    for (const [raw, label, count] of [
      [{ checks: [valid, { command: 'npm test', outcome: 'passed' }, null], gaps: 'not an array' }, 'partial', 1],
      [{ checks: 'not an array', gaps: [] }, 'static-analysis-only', 0],
      [{ checks: [valid], gaps: ['Browser path not examined', 1, null] }, 'partial', 1],
      [{ checks: [{ command: 1, outcome: 'passed', note: '' }], gaps: [] }, 'static-analysis-only', 0],
    ]) {
      let claims;
      assert.doesNotThrow(() => { claims = verificationClaims(raw); });
      const receipt = await confirmVerification(claims, file);
      assert.equal(receipt.label, label);
      assert.equal(receipt.checks.length, count);
      assert.ok(receipt.gaps.some((gap) => /malformed/i.test(gap)), receipt.gaps.join('\n'));
      if (count) assert.equal(receipt.checks[0].confirmation, 'confirmed');
      if (Array.isArray(raw.gaps) && raw.gaps.includes('Browser path not examined')) {
        assert.ok(receipt.gaps.includes('Browser path not examined'));
      }
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duet-verification-'));
  let passed = 0;
  try {
    const test = async (name, fn) => { await fn(); passed += 1; console.log(`ok - ${name}`); };
    await matchingTests(test, dir);
    await normalizationTests(test, dir);
    console.log(`\n${passed} verification tests passed`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
