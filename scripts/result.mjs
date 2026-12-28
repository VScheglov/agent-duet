import { failedChecks, failedChecksSummary, runsTests, testName } from './verification.mjs';

// Count answers, not issues. A fix without a response is still waiting for review.
export function fixCounts(st) {
  const author = st.kind === 'build' ? 'codex' : 'claude';
  let fixed = 0, sentBack = 0;
  for (const { history = [] } of Object.values(st.issues ?? {})) history.forEach((answer, i) => {
    if (answer.by !== author || answer.action !== 'fixed') return;
    const next = history.slice(i + 1).find((e) => e.by !== author && e.by !== 'owner');
    if (!next) return;
    fixed++;
    if (next.status === 'open') sentBack++;
  });
  return { fixed, sentBack };
}

export function resultFacts(st, receipt) {
  if (!['done', 'finished'].includes(st.phase) || !['plan', 'code', 'file', 'build'].includes(st.kind)) return;
  const verdict = st.rounds.findLast(r => r.verdict)?.verdict;
  const by = st.finish?.unreviewed ? 'unreviewed' : st.decision?.cause === 'as-is' ? 'as-is' : verdict === 'approve' ? 'reviewer' : 'owner';
  const issues = Object.values(st.issues ?? {});
  const count = status => issues.filter(i => i.status === status).length;
  const result = {
    by, resolved: count('resolved'), withdrawn: count('withdrawn'), open: count('open'), sentBack: fixCounts(st).sentBack,
  };
  // An older reply without a receipt says nothing about whether checks ran.
  if (receipt.label === 'unknown') return result;
  const checks = receipt.checks.filter(c => c.outcome !== 'skipped');
  // A command whose last run failed did not pass, whatever an earlier run showed.
  const skippedFailures = receipt.checks.filter(c => c.outcome === 'skipped' && c.exit_code);
  const failed = new Set([...failedChecks(checks), ...skippedFailures, ...(receipt.unreported ?? [])].map(c => testName(c.command)));
  const passed = new Set(checks.filter(c => c.outcome === 'passed' && c.confirmation === 'confirmed' && !failed.has(testName(c.command))).map(c => c.command));
  const unconfirmed = checks.filter(c => c.confirmation === 'unconfirmed').length;
  const test = [...passed].find(c => c.length <= 40 && !/[\r\n]/.test(c) && runsTests(c));
  return { ...result, ran: checks.length + (receipt.unreported?.length ?? 0), passed: passed.size, unconfirmed, ...(test ? { test } : {}) };
}

export function resultText(result, engine, build, receipt) {
  const { by, resolved, withdrawn, open, sentBack, ran, passed, unconfirmed, test } = result;
  const parts = [failedChecksSummary(receipt), by === 'unreviewed' ? 'finished by the owner without an approval'
    : by === 'as-is' ? 'ended by the owner as is'
    : by === 'owner' ? "settled by the owner's decisions" : `${build ? 'Claude' : engine} approved`];
  if (by === 'reviewer' && !resolved && !withdrawn && !open) parts.push('no issues found');
  if (resolved) parts.push(`${resolved} issue${resolved === 1 ? '' : 's'} resolved`);
  if (withdrawn) parts.push(`${withdrawn} withdrawn`);
  if (open) parts.push(`${open} left open`);
  if (sentBack) parts.push(`${sentBack} ${sentBack === 1 ? 'fix' : 'fixes'} sent back`);
  if (ran === 0) parts.push('no checks reported in the last round');
  if (passed) {
    const checks = passed === 1 && test ? `${test} passed`
      : `${passed} check${passed === 1 ? '' : 's'} passed${test ? ', including ' + test : ''}`;
    parts.push(build ? `${engine}: ${checks}` : checks);
  }
  if (unconfirmed) parts.push(`${unconfirmed} check${unconfirmed === 1 ? '' : 's'} not confirmed`);
  return parts.filter(Boolean).join(' · ');
}
