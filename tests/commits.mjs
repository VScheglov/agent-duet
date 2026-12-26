// Compare the saved code approval with real local Git histories and a scripted reviewer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './safeguards.mjs';

const request_check = { status: 'matches', notes: 'Checked' };
const approve = { reply: { verdict: 'approve', issues: [], request_check } };
const list = (...paths) => ({ count: paths.length, paths: paths.slice(0, 20) });
const files = { changed: list(), staged: list(), unreviewed: list() };
const all = 'All approved files are committed.';
const exact = id => `Commit ${id.slice(0, 7)} holds exactly the approved files.`;

function repository({ file, repo }) {
  return fs.readdirSync(repo, { recursive: true }).sort().map(name => {
    const stat = fs.lstatSync(file(name));
    if (stat.isDirectory()) return [name, stat.mode];
    return [name, stat.mode, stat.isSymbolicLink() ? fs.readlinkSync(file(name)) : fs.readFileSync(file(name))];
  });
}

export async function commitTests(test) {
  const scenario = (name, fn) => test('code commits: ' + name, () => {
    const x = fixture();
    const { run, git } = x;
    const start = (...args) => run(['start', '--kind', 'code', ...args]);
    const head = () => git('rev-parse', 'HEAD');
    const write = (name, value) => fs.writeFileSync(x.file(name), value);
    const verify = (...args) => JSON.parse(run(['verify', '--json', ...args]));
    const text = (sentence, status = 0) => {
      const output = run(['verify'], '', status);
      assert.ok(output.includes(sentence), output);
      const saved = fs.readFileSync(path.join(x.home, x.state().id, 'report.md'), 'utf8');
      assert.ok(saved.includes(sentence), saved);
      const report = run(['report']);
      assert.ok(report.includes(sentence), report);
      return output;
    };
    try {
      fs.writeFileSync(x.script, JSON.stringify([approve, approve]));
      fn({ ...x, head, start, write, verify, text });
    } finally { fs.rmSync(x.dir, { recursive: true, force: true }); }
  });

  await scenario('one commit preserves modes, deletions, symlinks and unusual paths regardless of Git display settings', x => {
    const { env, git, file, head, start, state, write, verify, text } = x;
    env.CLAUDE_CODE_SESSION_ID = 'owner';
    git('config', 'core.filemode', 'true');
    git('restore', 'a');
    write('old', 'rename');
    git('add', 'old');
    git('commit', '-qm', 'before approval');
    fs.renameSync(file('old'), file('-new "name"'));
    fs.chmodSync(file('a'), 0o755);
    fs.symlinkSync('a', file('link'));
    write('tab\tand\n:colon\x01with a space', 'added');
    start();
    const before = state();
    assert.equal(before.approval.head, head());
    assert.equal(before.approval.commit, undefined);
    assert.equal(before.owner, 'owner');
    assert.ok(before.ownedAt);
    env.CLAUDE_CODE_SESSION_ID = 'other';
    git('add', '-A');
    git('commit', '-qm', 'all files');
    git('config', 'color.ui', 'always');
    git('config', 'log.showSignature', 'true');
    git('config', 'diff.renames', 'true');
    git('config', 'log.decorate', 'full');
    git('config', 'core.abbrev', '5');
    const original = repository(x);
    const { commit } = verify();
    assert.equal(new Date(commit.at).toISOString(), commit.at);
    assert.deepEqual(commit, { head: head(), at: commit.at, single: true, total: 5, same: 5,
      left: list(), stale: list(), other: list(), outside: list() });
    before.approval.commit = commit;
    assert.deepEqual(state(), before);
    text(exact(head()));
    assert.deepEqual(repository(x), original);
  });

  await scenario('partial commit, then a second commit settles the record', ({ git, head, start, state, states, write, verify, text }) => {
    write('b', 'added');
    write('README.md', 'added');
    start();
    git('add', 'a', 'b');
    git('commit', '-qm', 'first');
    text('Committed so far: 2 of 3 approved files. Not committed: "README.md".');
    const partial = state().approval.commit;
    assert.deepEqual(partial, { head: head(), at: partial.at, single: true, total: 3, same: 2,
      left: list('README.md'), stale: list(), other: list(), outside: list() });
    const broken = state();
    broken.approval.commit = { ...partial, same: 0, total: 0, left: list() };
    fs.writeFileSync(states()[0], JSON.stringify(broken));
    assert.equal(verify('--committed').commit.same, 2, 'an impossible zero-file commit cannot settle a review');
    // Work on files already committed must not compete with the remaining file in the pane.
    write('a', 'new work');
    git('add', 'a');
    write('b', 'new work');
    assert.deepEqual(verify().files, files);
    git('restore', '--staged', '--worktree', 'a', 'b');
    git('add', 'README.md');
    git('commit', '-qm', 'second');
    text(all);
    const done = state().approval.commit;
    assert.equal(done.single, false);
    assert.equal(done.same, 3);
    assert.deepEqual(done.left, list());
  });

  await scenario('an old staged copy is news only once and can be fixed with --amend', ({ git, head, start, write, verify, text }) => {
    write('a', 'old staged copy');
    git('add', 'a');
    write('a', 'approved');
    start();
    assert.deepEqual(verify(), { commit: null, news: false, files: { ...files, staged: list('a') } });
    git('commit', '-qm', 'stale');
    const result = verify('--committed');
    assert.deepEqual(result, { news: true, commit: { head: head(), at: result.commit.at, single: true, total: 1, same: 0,
      left: list(), stale: list('a'), other: list(), outside: list() } });
    assert.equal(verify().news, false);
    text('Commit ' + head().slice(0, 7) + ' holds another version of "a". The approved one is in the working files. '
      + 'Commit it, or amend that commit if it has not been pushed.', 1);
    git('add', 'a');
    git('commit', '--amend', '--no-edit', '-q');
    text(exact(head()));
    assert.equal(verify('--committed').commit.same, 1);
  });

  await scenario('unseen edits can be sent for another round that starts at the new HEAD', ({ git, head, start, state, write, run, text }) => {
    start();
    write('a', 'after the approval');
    git('commit', '-qam', 'changed');
    const out = text('Commit ' + head().slice(0, 7) + ' holds a version of "a" that Codex has not seen.', 1);
    assert.ok(out.includes('reply --session ' + state().id + ' --responses -'));
    assert.deepEqual(state().approval.commit.other, list('a'));
    run(['reply', '--responses', '-'], { changes: 'Also review the commit.', responses: [] });
    const { approval } = state();
    assert.equal(approval.round, 2);
    assert.equal(approval.head, head());
    assert.equal(approval.commit.total, 0);
    assert.equal(approval.commit.same, 0);
    assert.deepEqual(approval.commit.other, list());
    text(all);
  });

  await scenario('an unrelated commit gives no record, a commit on another branch counts without naming it', ({ git, run, start, state, write, verify }) => {
    start();
    const { approval } = state();
    assert.equal(run(['verify']), [
      'Approved tree: ' + approval.tree, 'Working tree: ' + approval.tree, '- covered: "a"',
      'Index compared with the approved tree:', '- not staged: "a"', 'Working tree: matches the approved tree', '',
    ].join('\n'));
    assert.match(run(['verify', '--committed'], '', 2), /--json/);
    assert.deepEqual(verify(), { commit: null, news: false, files });
    write('b', 'unrelated');
    git('add', 'b');
    git('commit', '-qm', 'unrelated');
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
    assert.deepEqual(verify(), { commit: null, news: false, files });
    assert.deepEqual(state().approval, approval);
    git('checkout', '-qb', 'other');
    git('commit', '-qam', 'not reachable');
    git('checkout', '-q', 'main');
    const result = verify();
    assert.equal(result.commit.single, false);
    assert.equal(result.commit.same, 1);
    assert.deepEqual(result.files, files);
  });

  await scenario('an older change brought in by a merge does not count as a new commit of the reviewed file', ({ git, start, verify, write }) => {
    git('checkout', '-qb', 'side');
    git('commit', '-qam', 'before approval');
    git('checkout', '-q', 'main');
    write('a', 'approved');
    start();
    git('restore', 'a');
    git('merge', '--no-ff', '-qm', 'merge side', 'side');
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
  });

  await scenario('amending HEAD does not count the files already in it as outside the review', ({ git, head, start, write, verify, text }) => {
    write('existing', 'already in the commit');
    git('add', 'existing');
    git('commit', '-qm', 'existing commit');
    start();
    git('commit', '--amend', '-qa', '--no-edit');
    text(exact(head()));
    assert.deepEqual(verify().commit.outside, list());
  });

  await scenario('a single commit can also contain unreviewed files', ({ git, head, start, write, verify, text }) => {
    start();
    write('b', 'outside');
    write('c', 'outside');
    git('add', '-A');
    assert.deepEqual(verify().files, { ...files, unreviewed: list('b', 'c') });
    git('commit', '-qm', 'with extras');
    const result = verify();
    assert.equal(result.news, false);
    assert.equal(result.commit.same, 1);
    assert.deepEqual(result.commit.outside, list('b', 'c'));
    assert.deepEqual(result.files, files);
    // The existing working-tree comparison still sees the two extra files.
    text('Commit ' + head().slice(0, 7) + ' holds all approved files, and 2 more that were not reviewed: "b", "c".', 1);
  });

  await scenario('later work before and after the first comparison cannot undo a match', ({ git, head, start, write, verify, state }) => {
    start();
    git('commit', '-qam', 'approved');
    const reviewed = head();
    write('a', 'next task');
    git('commit', '-qam', 'new work');
    const result = verify();
    assert.equal(result.news, false);
    assert.equal(result.commit.single, true);
    assert.equal(result.commit.head, reviewed);
    assert.equal(result.commit.same, 1);
    assert.deepEqual(result.files, files);
    write('a', 'third commit');
    git('commit', '-qam', 'more work');
    write('a', 'new staged work');
    git('add', 'a');
    assert.deepEqual(verify(), result);
    write('a', 'submitted\n');
    git('commit', '-qam', 'another copy of the approved file');
    write('a', 'new work again');
    git('commit', '-qa', '--amend', '--no-edit');
    assert.deepEqual(verify(), result);
    assert.deepEqual(state().approval.commit, result.commit);
  });

  await scenario('--base changes already committed are settled at approval', ({ git, head, start, state, text }) => {
    git('commit', '-qam', 'already committed');
    start('--base', 'HEAD^');
    const { approval } = state();
    assert.equal(approval.head, head());
    assert.deepEqual(approval.commit, { head: head(), at: approval.commit.at, single: false, total: 0, same: 0,
      left: list(), stale: list(), other: list(), outside: list() });
    text(all);
  });

  await scenario('the first commit on an unborn branch is counted even with log.showRoot off', ({ git, head, start, state, verify, text }) => {
    git('checkout', '-q', '--orphan', 'unborn');
    git('config', 'log.showRoot', 'false');
    start();
    assert.equal(state().approval.head, null);
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
    git('commit', '-qam', 'root');
    text(exact(head()));
    assert.equal(state().approval.commit.same, 1);
  });

  await scenario('a new root never inherits a reviewed file from the previous branch', ({ git, start, verify }) => {
    git('checkout', '-q', '--orphan', 'unborn');
    start();
    git('read-tree', '--empty');
    git('commit', '--allow-empty', '-qm', 'empty root');
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
  });

  await scenario('outside files for a new root come from that commit alone', ({ git, start, write, verify }) => {
    write('previous', 'other branch');
    git('add', 'previous');
    git('commit', '-qm', 'previous branch');
    start();
    git('checkout', '-q', '--orphan', 'unborn');
    git('read-tree', '--empty');
    git('add', 'a');
    git('commit', '-qm', 'root');
    const { commit } = verify('--committed');
    assert.equal(commit.same, 1);
    assert.deepEqual(commit.outside, list());
  });

  await scenario('a review ended as is uses the version the owner accepted', ({ git, head, start, script, run, state, write, text }) => {
    const issue = { id: 'C1', status: 'open', severity: 'high', title: 'Fix', path: 'a', line: 1, quote: 'submitted' };
    fs.writeFileSync(script, JSON.stringify([{ reply: { verdict: 'revise', issues: [issue], request_check } }]));
    start('--max-rounds', '1');
    write('a', 'accepted');
    run(['reply', '--responses', '-'], { responses: [{ id: 'C1', action: 'fixed', note: 'Fixed.' }] });
    run(['reply', '--as-is']);
    const { approval, rounds } = state();
    assert.equal(approval.head, head());
    assert.equal(approval.by, 'owner');
    assert.notEqual(approval.tree, rounds[0].snapshot.tree);
    git('commit', '-qam', 'accepted');
    text('Commit ' + head().slice(0, 7) + ' holds exactly the accepted files.');
  });

  await scenario('overruling the reviewer also means acceptance by the owner', ({ git, head, start, script, run, state, write, text }) => {
    const issue = { id: 'C1', status: 'open', severity: 'high', title: 'Fix', path: 'a', line: 1, quote: 'submitted' };
    fs.writeFileSync(script, JSON.stringify([{ reply: { verdict: 'revise', issues: [issue], request_check } }]));
    start('--max-rounds', '1');
    run(['reply', '--responses', '-'], { responses: [{ id: 'C1', action: 'owner-decided', note: 'Keep it.' }] });
    assert.equal(state().approval.by, 'owner');
    assert.notEqual(state().decision.cause, 'as-is');
    write('a', 'changed');
    git('commit', '-qam', 'changed');
    text('Commit ' + head().slice(0, 7) + ' does not hold the accepted version of "a".', 1);
    write('a', 'submitted\n');
    git('commit', '-qa', '--amend', '--no-edit');
    text('Commit ' + head().slice(0, 7) + ' holds exactly the accepted files.');
  });

  await scenario('a 0.23.0 approval without head keeps the old verify output and no record', ({ git, run, start, state, states }) => {
    start();
    const legacy = state();
    delete legacy.approval.head;
    delete legacy.approval.since;
    delete legacy.approval.reflog;
    fs.writeFileSync(states()[0], JSON.stringify(legacy));
    git('add', 'a');
    const before = run(['verify']);
    git('commit', '-qm', 'after legacy approval');
    assert.equal(run(['verify']), before);
    assert.deepEqual(state(), legacy);
  });

  await scenario('the commit-only check skips working files, and both forms leave the index and object store alone', x => {
    const { git, start, write, verify } = x;
    write('b', 'also approved');
    start();
    git('commit', '-qam', 'only a');
    write('b', 'unapproved staged copy');
    git('add', 'b');
    write('b', 'unapproved working file');
    write('local', 'private untracked content');
    write('.git/info/attributes', 'b filter=reject\n');
    git('config', 'filter.reject.required', 'true');
    git('config', 'filter.reject.clean', 'exit 1');
    const before = repository(x);
    const result = verify('--committed');
    assert.equal(result.commit.same, 1);
    assert.deepEqual(result.commit.left, list('b'));
    assert.deepEqual(repository(x), before);
    write('.git/info/attributes', '');
    const unfiltered = repository(x);
    assert.deepEqual(verify().files, { changed: list('b'), staged: list('b'), unreviewed: list('local') });
    assert.deepEqual(repository(x), unfiltered);
  });

  await scenario('several commits distinguish a stale copy from a new edit and report a change of category', ({ git, start, write, verify, text }) => {
    write('b', 'approved');
    start();
    write('a', 'edited');
    git('commit', '-qam', 'edited a');
    write('b', 'partial');
    git('add', 'b');
    write('b', 'approved');
    git('commit', '-qm', 'partial b');
    const { commit, news } = verify();
    assert.equal(news, true);
    assert.equal(commit.single, false);
    assert.deepEqual(commit.other, list('a'));
    assert.deepEqual(commit.stale, list('b'));
    assert.deepEqual(commit.outside, list());
    text('The commits since the approval hold a version of "a" that Codex has not seen.', 1);
    text('The commits since the approval hold another version of "b".', 1);
    assert.equal(verify('--committed').news, false);
    write('b', 'edited');
    write('a', 'submitted\n');
    const next = verify();
    assert.equal(next.news, true);
    assert.deepEqual(next.commit.other, list('b'));
    assert.deepEqual(next.commit.stale, list('a'));
  });

  await scenario('lists stop at 20 paths but growth beyond the cutoff is still news', ({ git, start, write, verify }) => {
    const names = Array.from({ length: 21 }, (_, i) => 'file-' + (i + 10));
    for (const name of names) write(name, 'approved');
    start();
    for (const name of names) write(name, 'edited');
    git('add', ...names.slice(0, 20));
    git('commit', '-qm', 'first twenty');
    const first = verify();
    assert.deepEqual(first.files.changed, list(names.at(-1)));
    assert.deepEqual(first.commit.other, list(...names.slice(0, 20)));
    assert.equal(first.news, true);
    git('add', names.at(-1));
    git('commit', '-qm', 'one more');
    const next = verify();
    assert.deepEqual(next.commit.other, list(...names));
    assert.equal(next.news, true);
    assert.equal(verify('--committed').news, false);
  });

  await scenario('a submodule update counts even when Git normally hides it', ({ git, repo, start, write, verify }) => {
    git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', repo, 'lib');
    git('commit', '-qm', 'add submodule');
    write('lib/a', 'updated library');
    git('-C', 'lib', 'commit', '-qam', 'update');
    start();
    git('add', 'lib');
    git('commit', '-qm', 'only the library');
    git('config', 'diff.ignoreSubmodules', 'all');
    const { commit } = verify('--committed');
    assert.equal(commit.total, 2);
    assert.equal(commit.same, 1);
    assert.deepEqual(commit.left, list('a'));
  });

  await scenario('working files outside a sparse cone keep their approved content during verification', x => {
    const { file, git, start, write, verify } = x;
    fs.mkdirSync(file('lib'));
    write('lib/b', 'original');
    write('lib/omitted', 'preserved');
    git('add', 'lib');
    git('commit', '-qm', 'library');
    git('sparse-checkout', 'set', '--cone', '--sparse-index', 'app');
    fs.mkdirSync(file('lib'), { recursive: true });
    write('lib/b', 'submitted');
    start();
    const original = repository(x);
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
    assert.deepEqual(repository(x), original);
    assert.deepEqual(verify().files, files);
    assert.deepEqual(repository(x), original);
    write('lib/b', 'changed');
    assert.deepEqual(verify().files.changed, list('lib/b'));
  });

  await scenario('verification uses the same line endings as git add for files already stored with CRLF', ({ git, start, write, verify }) => {
    git('config', 'core.autocrlf', 'false');
    write('windows.txt', 'original\r\n');
    git('add', 'windows.txt');
    git('commit', '-qm', 'windows');
    write('.gitattributes', '*.txt text=auto\n');
    write('windows.txt', 'approved\r\n');
    start();
    assert.deepEqual(verify().files, files);
  });

  await scenario('a split index is unchanged by verification', x => {
    x.start();
    x.git('update-index', '--split-index');
    const original = repository(x);
    assert.deepEqual(x.verify().files, files);
    assert.deepEqual(repository(x), original);
  });

  await scenario('a temporary index neither creates a shared index nor triggers post-index-change', x => {
    x.start();
    x.write('a', 'older');
    x.git('commit', '-qam', 'older copy');
    x.write('a', 'submitted\n');
    // Turn the setting on before the first index write that would create a shared file.
    x.git('config', 'core.splitIndex', 'true');
    x.git('config', 'core.hooksPath', x.file('.git/hooks'));
    fs.writeFileSync(x.file('.git/hooks/post-index-change'), '#!/bin/sh\ntouch .git/touched\n', { mode: 0o755 });
    const original = repository(x);
    assert.deepEqual(x.verify('--committed').commit.stale, list('a'));
    assert.deepEqual(x.verify().files, files);
    x.run(['verify'], '', 1);
    assert.deepEqual(repository(x), original);
  });

  await scenario('a return to the same HEAD in the same second cannot hide a commit on another branch', x => {
    x.env.GIT_COMMITTER_DATE = new Date().toISOString();
    x.git('commit', '--allow-empty', '-qm', 'anchor');
    x.start();
    x.git('checkout', '-qb', 'other');
    x.git('commit', '-qam', 'approved');
    x.git('checkout', '-q', 'main');
    const result = x.verify('--committed');
    assert.equal(result.commit.same, 1);
    assert.equal(result.commit.single, false);
  });

  await scenario('rewording the previous commit does not commit its old version of a reviewed file', ({ git, head, start, verify }) => {
    const before = head();
    start();
    git('commit', '--amend', '-qm', 'better description');
    assert.notEqual(head(), before);
    assert.deepEqual(verify(), { commit: null, news: false, files });
  });

  await scenario('completing a merge by hand does not blame a file brought in by the other side', ({ git, start, write, verify }) => {
    git('checkout', '-qb', 'side');
    git('commit', '-qam', 'other side');
    git('checkout', '-q', 'main');
    write('a', 'approved');
    start();
    git('restore', 'a');
    git('merge', '--no-ff', '--no-commit', '-q', 'side');
    git('commit', '-qm', 'finish merge');
    assert.equal(git('show', 'HEAD:a'), 'submitted');
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
  });

  for (const amend of [false, true]) {
    await scenario(`a merge with extra files never claims an exact match (amend: ${amend})`, ({ git, start, write, verify, text }) => {
      git('checkout', '-qb', 'side');
      write('peer', 'remote work');
      git('add', 'peer');
      git('commit', '-qm', 'upstream');
      git('checkout', '-q', 'main');
      if (amend) git('merge', '--no-ff', '-qm', 'merge', 'side');
      start();
      if (!amend) git('merge', '--no-ff', '--no-commit', '-q', 'side');
      write('extra', 'also committed');
      git('add', '-A');
      git('commit', '-q', '--no-edit', ...(amend ? ['--amend'] : []));
      const { commit } = verify('--committed');
      assert.equal(commit.same, 1);
      assert.equal(commit.single, false);
      assert.deepEqual(commit.outside, list());
      text(all, 1);
      write('a', 'other');
      git('commit', '-qa', '--amend', '--no-edit');
      assert.deepEqual(verify('--committed'), { commit: null, news: false });
    });
  }

  for (const included of [false, true]) {
    await scenario(`a conflict in another file does not count as a reviewed edit (included in merge: ${included})`, ({ git, start, write, verify }) => {
      git('checkout', '-qb', 'side');
      write('conflict', 'side');
      git('add', 'conflict');
      git('commit', '-qm', 'side');
      git('checkout', '-q', 'main');
      write('conflict', 'local');
      git('add', 'conflict');
      git('commit', '-qam', 'local version of a');
      write('a', 'approved');
      start();
      assert.throws(() => git('merge', '--no-edit', 'side'), err => err.status === 1);
      assert.ok(git('ls-files', '-u', '--', 'conflict'));
      write('conflict', 'resolved');
      git('add', 'conflict');
      if (included) git('add', 'a');
      git('commit', '-qm', 'resolve conflict');
      const { commit, news } = verify('--committed');
      assert.equal(news, false);
      if (!included) assert.equal(commit, null);
      else {
        assert.equal(commit.same, 1);
        assert.deepEqual(commit.outside, list());
      }
    });
  }

  await scenario('a manual commit during a stopped rebase replays an earlier version without warning', ({ git, start, write, verify }) => {
    git('checkout', '-qb', 'upstream');
    write('conflict', 'upstream');
    git('add', 'conflict');
    git('commit', '-qm', 'upstream');
    git('checkout', '-q', 'main');
    write('conflict', 'local');
    git('add', 'conflict');
    git('commit', '-qam', 'first local version');
    write('a', 'second local version');
    git('commit', '-qam', 'second local version');
    write('a', 'approved');
    start();
    assert.throws(() => git('rebase', '--autostash', 'upstream'), err => err.status === 1);
    assert.ok(git('ls-files', '-u', '--', 'conflict'));
    write('conflict', 'resolved');
    git('add', 'conflict');
    git('commit', '-qm', 'resolve conflict');
    assert.equal(git('show', 'HEAD:a'), 'submitted');
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
    git('rebase', '--continue');
    write('a', 'new edit');
    git('commit', '-qam', 'after rebase');
    assert.deepEqual(verify('--committed').commit.other, list('a'));
  });

  const pull = (git, ...args) => git('-c', 'protocol.file.allow=always', 'pull', '-q', ...args, '.', 'upstream');
  await scenario('pull --rebase --autostash before committing replays only the old version', ({ git, head, start, write, verify }) => {
    git('checkout', '-qb', 'upstream');
    write('peer', 'remote work');
    git('add', 'peer');
    git('commit', '-qm', 'upstream');
    git('checkout', '-q', 'main');
    git('commit', '-qam', 'local version of a');
    const before = head();
    write('a', 'approved');
    start();
    pull(git, '--rebase', '--autostash');
    assert.notEqual(head(), before);
    assert.deepEqual(verify(), { commit: null, news: false, files });
    git('commit', '-qam', 'approved');
    assert.equal(verify().commit.same, 1);
  });

  await scenario('a pull --rebase after a commit cannot add another author’s edits to the comparison', ({ git, head, start, write, verify }) => {
    const base = 'first\n1\n2\n3\n4\n5\nlast\n';
    write('a', base);
    git('commit', '-qam', 'shared version');
    git('checkout', '-qb', 'upstream');
    write('a', base.replace('first', 'peer'));
    write('peer', 'remote work');
    git('add', '-A');
    git('commit', '-qm', 'upstream');
    git('checkout', '-q', 'main');
    write('a', base.replace('last', 'approved'));
    start();
    git('commit', '-qam', 'approved');
    const reviewed = head();
    pull(git, '--rebase');
    assert.notEqual(head(), reviewed);
    assert.match(git('show', 'HEAD:a'), /^peer[\s\S]*approved$/);
    const result = verify();
    assert.equal(result.news, false);
    assert.equal(result.commit.same, 1);
    assert.equal(result.commit.single, false);
    assert.deepEqual(result.commit.outside, list());
    assert.deepEqual(result.files, files);
  });

  await scenario('amending a rebased commit can replace the approved version', ({ git, head, start, write, verify }) => {
    git('checkout', '-qb', 'upstream');
    write('peer', 'remote work');
    git('add', 'peer');
    git('commit', '-qm', 'upstream');
    git('checkout', '-q', 'main');
    start();
    git('commit', '-qam', 'approved');
    const before = head();
    assert.equal(verify().commit.same, 1);
    pull(git, '--rebase');
    assert.notEqual(head(), before);
    assert.equal(git('show', 'HEAD:a'), 'submitted');
    write('a', 'different');
    git('commit', '-qa', '--amend', '--no-edit');
    const { commit, news } = verify('--committed');
    assert.equal(news, true);
    assert.deepEqual(commit.other, list('a'));
    assert.equal(commit.head, head());
  });

  await scenario('squashing old commits with reset --soft does not commit the reviewed edit', ({ git, start, write, verify }) => {
    write('b', 'earlier work');
    git('add', 'b');
    git('commit', '-qm', 'first');
    git('commit', '-qam', 'old version of a');
    write('a', 'approved');
    start();
    git('reset', '--soft', 'HEAD~2');
    git('commit', '-qm', 'squashed');
    assert.deepEqual(verify(), { commit: null, news: false, files });
  });

  for (const amend of [false, true]) {
    await scenario(`squashing later work preserves the match without naming the new commit (amend: ${amend})`, ({ git, start, write, verify }) => {
      start();
      git('commit', '-qam', 'approved');
      assert.equal(verify().commit.single, true);
      write('a', 'later work');
      git('commit', '-qam', 'later work');
      git('reset', '--soft', amend ? 'HEAD~1' : 'HEAD~2');
      git('commit', '-qm', 'squashed', ...(amend ? ['--amend'] : []));
      const { commit, news } = verify('--committed');
      assert.equal(news, false);
      assert.equal(commit.same, 1);
      assert.equal(commit.single, false);
    });

    await scenario(`squashing a full revert removes the only approved copy (amend: ${amend})`, ({ git, start, write, verify }) => {
      start();
      git('commit', '-qam', 'approved');
      write('a', 'original\n');
      git('commit', '-qam', 'later work');
      assert.equal(verify().commit.same, 1);
      git('reset', '--soft', amend ? 'HEAD~1' : 'HEAD~2');
      git('commit', '--allow-empty', '-qm', 'squashed', ...(amend ? ['--amend'] : []));
      assert.deepEqual(verify('--committed'), { commit: null, news: false });
    });
  }

  for (const wrong of [false, true]) {
    await scenario(`reset clears the result for a discarded commit (wrong version: ${wrong})`, ({ git, run, start, state, write, verify }) => {
      start();
      if (wrong) write('a', 'different');
      git('commit', '-qam', 'temporary');
      const before = verify('--committed');
      assert.equal(before.news, wrong);
      assert.equal(before.commit.same, wrong ? 0 : 1);
      const old = 'Commit ' + before.commit.head.slice(0, 7);
      assert.ok(run(['report']).includes(old));
      git('reset', '-q', 'HEAD~1');
      assert.ok(!run(['verify'], '', wrong ? 1 : 0).includes(old));
      assert.equal(state().approval.commit, undefined);
      assert.ok(!run(['report']).includes(old));
      assert.deepEqual(verify('--committed'), { commit: null, news: false });
      assert.deepEqual(verify().files.changed, wrong ? list('a') : list());
    });
  }

  await scenario('resetting only a correction exposes the earlier staged copy again', ({ git, head, start, write, verify }) => {
    start();
    write('a', 'older');
    git('commit', '-qam', 'older copy');
    const older = head();
    write('a', 'submitted\n');
    assert.deepEqual(verify().commit.stale, list('a'));
    git('commit', '-qam', 'correction');
    assert.equal(verify().commit.same, 1);
    git('reset', '--soft', 'HEAD^');
    const { commit, news } = verify('--committed');
    assert.equal(news, true);
    assert.equal(commit.head, older);
    assert.deepEqual(commit.stale, list('a'));
  });

  await scenario('a new commit after a soft reset can replace the approved version', ({ git, head, start, write, verify }) => {
    start();
    git('commit', '-qam', 'approved');
    assert.equal(verify().commit.same, 1);
    git('reset', '--soft', 'HEAD~1');
    write('a', 'different');
    git('commit', '-qam', 'replaced');
    const { commit, news } = verify('--committed');
    assert.equal(news, true);
    assert.equal(commit.head, head());
    assert.deepEqual(commit.other, list('a'));
  });

  for (const amend of [false, true]) {
    await scenario(`another branch keeps the approved commit after ${amend ? 'amend' : 'reset'}`, ({ git, start, write, verify }) => {
      start();
      git('commit', '-qam', 'approved');
      assert.equal(verify().commit.single, true);
      git('branch', 'keep');
      if (amend) {
        write('a', 'different');
        git('commit', '-qa', '--amend', '--no-edit');
      } else git('reset', '-q', 'HEAD~1');
      const { commit, news } = verify('--committed');
      assert.equal(news, false);
      assert.equal(commit.same, 1);
      assert.equal(commit.single, false);
    });
  }

  // Pause after the reviewer has received the snapshot, then resume the same round.
  function interrupt({ script, run }) {
    fs.writeFileSync(script, JSON.stringify([{ interrupt: true }, approve]));
    run(['start', '--kind', 'code'], '', 1);
  }
  for (const action of ['pull', 'checkout']) {
    await scenario(`a ${action} during review cannot change which files are due`, x => {
      const { git, head, run, state, write, verify } = x;
      git('checkout', '-qb', 'upstream');
      write('peer', 'another file');
      git('add', 'peer');
      git('commit', '-qm', 'upstream');
      git('checkout', '-q', 'main');
      const before = head();
      interrupt(x);
      const { snapshot } = state().pending;
      assert.equal(snapshot.head, before);
      assert.ok(Number.isFinite(Date.parse(snapshot.at)));
      if (action === 'pull') pull(git, '--ff-only');
      else git('checkout', '-q', 'upstream');
      assert.notEqual(head(), before);
      run(['retry']);
      const { approval } = state();
      assert.equal(approval.head, before);
      assert.equal(approval.since, snapshot.at);
      assert.deepEqual(verify(), { commit: null, news: false, files });
      git('commit', '-qam', 'approved');
      const { commit } = verify();
      assert.equal(commit.same, 1);
      assert.equal(commit.total, 1);
      assert.deepEqual(commit.outside, list());
    });
  }

  await scenario('a round started in 0.23.0 never guesses the branch tip from the retry', x => {
    interrupt(x);
    const old = x.state();
    old.pending.snapshot = { tree: old.pending.snapshot.tree };
    fs.writeFileSync(x.states()[0], JSON.stringify(old));
    x.run(['retry']);
    const { approval } = x.state();
    assert.equal(approval.head, undefined);
    assert.equal(approval.since, undefined);
    x.git('commit', '-qam', 'approved');
    assert.doesNotMatch(x.run(['verify']), /Commit [0-9a-f]+ holds/);
    assert.equal(x.state().approval.commit, undefined);
  });

  await scenario('amending a settled commit can replace the approved version', ({ git, head, start, write, verify }) => {
    start();
    git('commit', '-qam', 'approved');
    assert.equal(verify().commit.same, 1);
    write('a', 'later edit');
    git('commit', '--amend', '-qa', '--no-edit');
    const result = verify();
    assert.equal(result.news, true);
    assert.equal(result.commit.head, head());
    assert.deepEqual(result.commit.other, list('a'));
    assert.deepEqual(result.files, files);
  });

  await scenario('amending a settled commit back to the original version makes the file due again', ({ git, start, verify }) => {
    start();
    git('commit', '-qam', 'approved');
    assert.equal(verify().commit.same, 1);
    git('restore', '--source=HEAD^', '--staged', '--worktree', 'a');
    git('commit', '--amend', '--allow-empty', '--no-edit', '-q');
    assert.deepEqual(verify(), { commit: null, news: false, files: { ...files, changed: list('a') } });
  });

  await scenario('an amendment can remove one file from a complete commit without creating a warning', ({ git, start, write, verify }) => {
    write('extra', 'approved');
    start();
    git('add', '-A');
    git('commit', '-qm', 'complete');
    assert.equal(verify().commit.same, 2);
    git('rm', '--cached', '-q', 'extra');
    git('commit', '--amend', '--no-edit', '-q');
    const result = verify();
    assert.equal(result.news, false);
    assert.equal(result.commit.same, 1);
    assert.deepEqual(result.commit.left, list('extra'));
    assert.deepEqual(result.files, files);
  });

  for (const amend of [false, true]) {
    await scenario(`restoring a file after an approved deletion (amend: ${amend})`, ({ git, file, start, verify }) => {
      fs.rmSync(file('a'));
      start();
      git('commit', '-qam', 'approved deletion');
      const deleted = verify('--committed');
      assert.equal(deleted.commit.same, 1);
      git('restore', '--source=HEAD^', '--staged', '--worktree', 'a');
      if (amend) git('commit', '-q', '--amend', '--no-edit', '--allow-empty');
      else git('commit', '-qm', 'restore');
      assert.deepEqual(verify('--committed'), amend ? { commit: null, news: false } : deleted);
    });
  }

  await scenario('with the journal disabled HEAD confirms only approved versions and reflects reset', ({ git, file, start, write, verify }) => {
    git('config', 'core.logAllRefUpdates', 'false');
    fs.rmSync(file('.git/logs'), { recursive: true });
    start();
    write('a', 'different');
    git('commit', '-qam', 'other');
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
    write('a', 'submitted\n');
    git('commit', '-qam', 'approved');
    assert.equal(git('reflog', 'show', 'HEAD'), '');
    const { commit } = verify();
    assert.equal(commit.same, 1);
    assert.equal(commit.single, false);
    git('reset', '-q', 'HEAD~2');
    assert.deepEqual(verify(), { commit: null, news: false, files });
    git('commit', '-qam', 'approved again');
    assert.equal(verify().commit.same, 1);
    write('a', 'amended');
    git('commit', '-qa', '--amend', '--no-edit');
    assert.deepEqual(verify('--committed'), { commit: null, news: false });
  });

  await scenario('the first commit in a detached worktree counts when its journal begins after approval', ({ dir, git, run }) => {
    const bare = path.join(dir, 'bare');
    const tree = path.join(dir, 'linked');
    git('clone', '--quiet', '--bare', '.', bare);
    git('--git-dir=' + bare, 'config', 'core.logAllRefUpdates', 'false');
    git('--git-dir=' + bare, 'worktree', 'add', '--detach', '-q', tree);
    const linked = (...args) => git('-C', tree, ...args);
    assert.equal(linked('reflog', 'show', 'HEAD'), '');
    fs.writeFileSync(path.join(tree, 'a'), 'approved');
    fs.writeFileSync(path.join(tree, 'b'), 'also approved');
    run(['start', '--kind', 'code'], '', 0, tree);
    linked('config', 'core.logAllRefUpdates', 'true');
    linked('commit', '-qam', 'first');
    linked('add', 'b');
    linked('commit', '-qm', 'second');
    fs.writeFileSync(path.join(tree, 'a'), 'later work');
    linked('commit', '-qam', 'later work');
    const { commit, news } = JSON.parse(run(['verify', '--json', '--committed'], '', 0, tree));
    assert.equal(news, false);
    assert.equal(commit.same, 2);
    assert.equal(commit.single, false);
  });

  await scenario('an expired journal leaves a saved warning alone', ({ git, start, write, verify }) => {
    start();
    write('a', 'different');
    git('commit', '-qam', 'not approved');
    const { commit, news } = verify();
    assert.equal(news, true);
    git('reflog', 'expire', '--expire=2099-01-01', '--all');
    assert.equal(git('reflog', 'show', 'HEAD'), '');
    assert.deepEqual(verify(), { commit, news: false, files });
  });

  await scenario('text verify still checks working files when the snapshot’s starting commit is gone', ({ run, start, state, states }) => {
    start();
    const saved = state();
    saved.approval.head = 'f'.repeat(40);
    fs.writeFileSync(states()[0], JSON.stringify(saved));
    const output = run(['verify']);
    assert.match(output, /^The commits could not be compared: .+\nWorking tree: /m);
    assert.match(output, /Working tree: matches the approved tree/);
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await commitTests(async (name, fn) => { await fn(); console.log('ok - ' + name); });
}
