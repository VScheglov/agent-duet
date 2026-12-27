import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { quote } from './secrets.mjs';

const MAX_PATCH = 20 * 1024 * 1024;
const MAX_CHANGES = 100;
const docs = st => st.kind === 'plan' || st.kind === 'file';
const diff = ['-c', 'diff.autoRefreshIndex=true', 'diff', '--no-renames', '--ignore-submodules=all', '--no-ext-diff', '--no-textconv'];
const patchArgs = [...diff, '-p', '-U3', '--inter-hunk-context=0', '--binary', '--full-index', '--no-color', '--src-prefix=a/', '--dst-prefix=b/'];
const lateNote = 'The runner was killed, so the list can include edits made after the review stopped.';

function copyIndex(from, index) {
  fs.copyFileSync(from, index);
  const { atimeMs, mtimeMs } = fs.statSync(from);
  fs.utimesSync(index, atimeMs / 1000, mtimeMs / 1000);
}

// Don't let checkout or add set assume-unchanged, or status refresh the owner's index.
export const gitEnv = {
  GIT_OPTIONAL_LOCKS: '0',
  GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.ignorestat', GIT_CONFIG_VALUE_0: 'false',
};

let supportsSparse;
export function stageFiles(git, { cwd, env }, kind) {
  if (kind === 'build') revealChanges(git, { cwd, env });
  if (supportsSparse === undefined) {
    const [, major, minor] = /git version (\d+)\.(\d+)/.exec(git(['--version'], { cwd }).stdout) ?? [];
    supportsSparse = Number(major) > 2 || (major === '2' && Number(minor) >= 34);
  }
  git(['add', '-A', ...(supportsSparse ? ['--sparse'] : []), '--', '.'], { cwd, env });
}

// Only clear these bits on a private index or in the build's own worktree.
// In particular, a missing skip-worktree path represents a sparse omission.
function markedPaths(git, opts) {
  const assumed = [], skipped = [];
  const missing = new Set();
  for (const row of git(['ls-files', '-v', '-z'], opts).stdout.split('\0')) {
    if (!row || row[0] === 'H') continue;
    const file = row.slice(2);
    if (row[0].toUpperCase() === 'S') {
      const dir = path.dirname(file);
      if (missing.has(dir)) continue;
      if (obstruction(opts.cwd, file) || !stat(path.join(opts.cwd, dir))?.isDirectory()) {
        missing.add(dir);
        continue;
      }
      if (!stat(path.join(opts.cwd, file))) continue;
      skipped.push(file);
    }
    if (/[a-z]/.test(row[0])) assumed.push(file);
  }
  return { assumed, skipped };
}

export function revealChanges(git, opts, { assumed, skipped } = markedPaths(git, opts)) {
  for (const [flag, paths] of [['--no-assume-unchanged', assumed], ['--no-skip-worktree', skipped]]) {
    if (paths.length) git(['update-index', flag, '-z', '--stdin'], { ...opts, input: paths.join('\0') + '\0' });
  }
}

const userIndex = (cwd, git) => path.resolve(cwd, git(['rev-parse', '--git-path', 'index'], { cwd }).stdout.trim());

// Let Git compare modes and clean-filtered content without storing private blobs.
export function hiddenChanges(cwd, dir, git) {
  const run = limited(git);
  const marks = markedPaths(run, { cwd });
  if (!marks.assumed.length && !marks.skipped.length) return [];
  const tmp = fs.mkdtempSync(path.join(dir, 'hidden-'));
  try {
    const index = path.join(tmp, 'index');
    copyIndex(userIndex(cwd, run), index);
    const opts = { cwd, env: { GIT_INDEX_FILE: index } };
    revealChanges(run, opts, marks);
    const marked = new Set([...marks.assumed, ...marks.skipped]);
    return run([...diff, '--name-only', '-z', '--'], opts).stdout.split('\0').filter(file => marked.has(file));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Start like the user's index, including force-added files and staged removals.
export function fillIndex({ cwd, kind }, index, git, store) {
  fs.rmSync(index, { force: true });
  fs.rmSync(index + '.lock', { force: true });
  const env = { GIT_INDEX_FILE: index, ...store };
  const user = userIndex(cwd, git);
  if (fs.existsSync(user)) copyIndex(user, index);
  else {
    const head = git(['rev-parse', '--verify', '-q', 'HEAD'], { cwd, allowFail: true });
    git(['read-tree', head.status ? '--empty' : 'HEAD'], { cwd, env });
  }
  stageFiles(git, { cwd, env }, kind);
  return env;
}

function limited(git) {
  const end = Date.now() + 10_000;
  return (args, opts) => {
    const timeout = end - Date.now();
    if (timeout <= 0) throw new Error('comparison timed out');
    if (args) return git(args, { ...opts, timeout });
  };
}

// A clean filter can wait for seconds. Keep the runner able to receive cancellation
// and close Git and its filters together, without losing the completed answer.
function comparisonGit(signal) {
  const end = Date.now() + 10_000;
  return (args, { cwd, env }, limit = 512 * 1024 * 1024) => new Promise((resolve, reject) => {
    if (signal?.aborted || Date.now() >= end) return reject(new Error('comparison interrupted'));
    const child = spawn('git', args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const output = [];
    let size = 0, cancelled = false;
    const stop = () => {
      cancelled = true;
      if (child.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    };
    const timer = setTimeout(stop, end - Date.now());
    signal?.addEventListener('abort', stop);
    child.stdout.on('data', chunk => {
      if ((size += chunk.length) > limit) stop();
      else output.push(chunk);
    });
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (code !== 0 || cancelled) reject(new Error('comparison failed'));
      else resolve(Buffer.concat(output));
    });
  });
}

export function stat(file) {
  try { return fs.lstatSync(file, { throwIfNoEntry: false }); }
  catch (err) {
    if (err.code !== 'ENOTDIR') throw err;
  }
}

// Check from the root down. Looking through a replacement link can point
// cleanup advice at the owner's real file, possibly outside this checkout.
export function obstruction(cwd, file) {
  for (let i = file.indexOf('/'); i >= 0; i = file.indexOf('/', i + 1)) {
    const parent = file.slice(0, i);
    const entry = stat(path.join(cwd, parent));
    if (!entry) break;
    if (!entry.isDirectory()) return parent;
  }
}

function document(file) {
  if (!stat(file)?.isFile()) return null;
  return fs.readFileSync(file);
}

function warning(pending, message = 'Could not check whether files changed during the review.') {
  pending.changeWarning = 'WARNING: ' + message;
}

// A fresh retry can be refused in the queue. Keep the pending snapshot intact.
export const snapshotBase = (dir, n, tree) => path.join(dir, 'snapshot-' + n + '-' + tree);
const store = base => base + '.objects';
function options(cwd, base, extra) {
  const index = base + '.index';
  if (!fs.statSync(index).isFile()) throw new Error('comparison index missing');
  const env = { ...gitEnv, GIT_INDEX_FILE: index };
  if (fs.existsSync(store(base))) env.GIT_OBJECT_DIRECTORY = store(base);
  if (extra && fs.existsSync(store(extra))) env.GIT_ALTERNATE_OBJECT_DIRECTORIES = JSON.stringify(store(extra));
  return { cwd, env };
}

export function forgetComparison(base) {
  try {
    for (const suffix of ['.index', '.index.lock']) fs.rmSync(base + suffix, { force: true });
    fs.rmSync(store(base), { recursive: true, force: true });
  } catch {} // Cleanup cannot invalidate a paid answer.
}

export function cleanupComparisons(dir) {
  for (const file of fs.readdirSync(dir)) {
    const match = /^(snapshot-[\w-]+|round-\d+\.attempt-\d+)\.(?:index(?:\.lock)?|objects)$/.exec(file);
    if (match) forgetComparison(path.join(dir, match[1]));
  }
}

// Keep throwaway objects and interrupted tmp_pack files out of the user's object
// store. Git can reuse all the stat information and objects from the submitted index.
export function startComparison(st, dir, git) {
  const p = st.pending;
  const name = 'round-' + p.round + '.attempt-' + ((p.turnAttempts?.length ?? 0) + 1);
  const base = path.join(dir, name);
  const run = limited(git);
  try {
    if (docs(st)) {
      st.subject.paths.forEach((file, i) => {
        run();
        const text = document(file);
        const before = base + '.' + i + '.before';
        if (text) fs.writeFileSync(before, text);
        else fs.rmSync(before, { force: true });
      });
    } else {
      forgetComparison(base);
      const snapshot = snapshotBase(dir, p.round, p.snapshot.tree) + '.index';
      const cwd = st.cwd;
      const objects = path.resolve(cwd, run(['rev-parse', '--git-path', 'objects'], { cwd }).stdout.trim());
      fs.mkdirSync(path.join(store(base), 'info'), { recursive: true });
      fs.writeFileSync(path.join(store(base), 'info', 'alternates'), objects + '\n');
      if (fs.existsSync(snapshot)) copyIndex(snapshot, base + '.index');
      else run(['read-tree', p.snapshot.tree], { cwd, env: { GIT_INDEX_FILE: base + '.index' } });
      stageFiles(run, options(cwd, base), st.kind);
    }
    p.comparing = name;
  } catch {
    forgetComparison(base);
    warning(p);
  }
}

function compareDocs(st, base, snapshot, save = false) {
  const changes = [];
  st.subject.paths.forEach((file, i) => {
    const before = document(base + '.' + i + '.before');
    const doc = snapshot?.docs[i];
    const after = doc && !doc.exists ? null : document(doc?.snap ?? file);
    if (before === after || (after && before?.equals(after))) return;
    if (save && after) fs.writeFileSync(base + '.' + i + '.after', after);
    const change = !before ? 'added' : !after ? 'removed' : 'changed';
    changes.push({ path: path.relative(st.cwd, file), change });
  });
  return changes;
}

function changesFrom(records) {
  const fields = records.toString().split('\0');
  const changes = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const change = fields[i] === 'D' ? 'removed' : fields[i] === 'A' ? 'added' : 'changed';
    changes.push({ path: fields[i + 1], change });
  }
  return changes;
}

const statusArgs = [...diff, '--name-status', '-z'];
const newArgs = ['ls-files', '--others', '--exclude-standard', '--directory', '--no-empty-directory', '-z'];

function replacements(cwd, changes) {
  const paths = new Set(changes.map(c => c.path));
  for (const c of changes) {
    if (c.change !== 'removed') continue;
    const file = obstruction(cwd, c.path) || (stat(path.join(cwd, c.path))?.isDirectory() && c.path + '/');
    if (file && !paths.has(file)) {
      paths.add(file);
      changes.push({ path: file, change: 'added' });
    }
  }
  return changes;
}

async function compareCode(opts, run) {
  const changes = changesFrom(await run(statusArgs, opts));
  const others = (await run(newArgs, opts)).toString().split('\0').filter(Boolean);
  let populated;
  if (others.some(f => f.endsWith('/'))) {
    // Without --directory Git prints nested repositories as paths ending in /.
    const all = await run(['ls-files', '--others', '--exclude-standard', '-z'], opts);
    populated = withFolders(all.toString().split('\0').filter(f => !f.endsWith('/')));
  }
  for (const file of others) {
    if (!file.endsWith('/') || populated.has(file)) changes.push({ path: file, change: 'added' });
  }
  return replacements(opts.cwd, changes);
}

function attemptChanges(turn, attempt, dir) {
  if (attempt.files) return JSON.parse(fs.readFileSync(path.join(dir, attempt.files), 'utf8'));
  // Sessions saved before per-attempt lists were available.
  const i = turn.turnAttempts.indexOf(attempt);
  return turn.turnChanges.slice(turn.turnAttempts[i - 1]?.end ?? 0, attempt.end);
}

// The file list on disk also records whether the working copy was touched
// again later. Never put this metadata in state.json or a model prompt.
function stamp(cwd, file, checkTime) {
  checkTime();
  if (obstruction(cwd, file)) return null;
  const full = path.resolve(cwd, file);
  const s = stat(full);
  if (!s) return null;
  // A checkout or stash can recreate the same file with entirely new metadata.
  const hash = createHash('sha256');
  if (s.isSymbolicLink()) hash.update('link:').update(fs.readlinkSync(full));
  else if (s.isDirectory()) hash.update('dir:').update(JSON.stringify(fs.readdirSync(full).sort()));
  else if (s.isFile()) {
    hash.update(s.mode & 0o111 ? 'exec:' : 'file:');
    // Reading gigabytes would hold up an answer that is not saved yet.
    if (s.size > 50 * 1024 * 1024) return hash.update(s.size + ':' + s.mtimeMs).digest('hex');
    const fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const buf = Buffer.allocUnsafe(Math.min(s.size, 64 * 1024));
      for (let n; (n = fs.readSync(fd, buf));) {
        checkTime();
        hash.update(buf.subarray(0, n));
      }
    } finally { fs.closeSync(fd); }
  } else return null;
  return hash.digest('hex');
}

function allChanges(turn, dir, attempts = turn?.turnAttempts, submittedOnly = false) {
  const byPath = new Map();
  if (!attempts) return turn?.turnChanges ?? [];
  for (const attempt of attempts) {
    const omitted = submittedOnly && attempt.reverted && new Set(attempt.reverted);
    for (const [i, item] of attemptChanges(turn, attempt, dir).entries()) {
      if (!omitted || !omitted.has(i)) byPath.set(item.path, item);
    }
  }
  return [...byPath.values()].sort((a, b) => Number(a.change === 'added') - Number(b.change === 'added'));
}

export async function finishComparison(st, dir, { late = false, signal } = {}) {
  const p = st.pending;
  if (!p?.comparing) return;
  const name = p.comparing;
  const { tree, docs: documents } = p.comparingSnapshot ?? p.snapshot ?? {};
  delete p.comparing;
  delete p.comparingSnapshot;
  const base = path.join(dir, name);
  const run = comparisonGit(signal);
  const checkTime = limited();
  try {
    const opts = docs(st) ? null : options(st.cwd, base);
    const changes = docs(st) ? compareDocs(st, base, null, true) : await compareCode(opts, run);
    if (!changes.length) return base; // Remove only after the new state is durable.
    const attempt = { name, files: name + '.changes.json', snapshot: { tree, docs: documents }, ...(late ? { late } : {}) };
    if (!docs(st)) {
      // A file can become unreadable. Keep the names even if hashing fails.
      try { for (const c of changes) c.stamp = stamp(st.cwd, c.path, checkTime); }
      catch { warning(p, 'Could not check the contents of every changed file. Inspect the changes manually.'); }
    }
    fs.writeFileSync(path.join(dir, attempt.files), JSON.stringify(changes));
    (p.turnAttempts ??= []).push(attempt);
    const all = allChanges(p, dir);
    p.turnChanges = all.slice(0, MAX_CHANGES).map(({ path, change }) => ({ path, change }));
    if (all.length > MAX_CHANGES) p.turnChangesTotal = all.length;
    if (docs(st) || changes.every(c => c.change === 'added')) return;
    try {
      const file = p.turnAttempts.some(a => a.patch) ? name : 'round-' + p.round;
      const patch = await run(patchArgs, opts, MAX_PATCH);
      if (patch.length) {
        fs.writeFileSync(path.join(dir, file + '.changes.patch'), patch);
        attempt.patch = file + '.changes.patch';
      }
    } catch { warning(p, 'Could not save the patch (20 MB or 10 second limit). Inspect the changes manually.'); }
  } catch {
    warning(p);
    if (!p.turnAttempts?.some(a => a.name === name)) return base;
  }
}

export function changeFields(turn) {
  const { turnChanges, turnChangesTotal, turnAttempts, changeWarning, comparing } = turn ?? {};
  const comparingSnapshot = comparing ? turn.comparingSnapshot ?? turn.snapshot : undefined;
  return { turnChanges, turnChangesTotal, turnAttempts, changeWarning, comparing, comparingSnapshot };
}

const covers = (file, item) => item.path === file || (item.path.endsWith('/') && file.startsWith(item.path));

export function reviewPaths(turn, dir, differing) {
  try {
    const all = allChanges(turn, dir, turn?.turnAttempts?.filter(a => !a.submitted));
    return differing.length > 0 && differing.every(p => all.some(c => covers(p.path, c)));
  } catch { return false; }
}

// Git lists the files in a new directory when comparing two trees, but
// the review reports that directory just once.
function withFolders(files) {
  const paths = new Set(files);
  for (const file of files) {
    for (let i = file.indexOf('/'); i >= 0; i = file.indexOf('/', i + 1)) paths.add(file.slice(0, i + 1));
  }
  return paths;
}

// On resume the engine already has the submitted snapshot and its original
// warnings. Check only outstanding edits since delivery, before the queue.
export function changePrompt(st, dir, git, previous, pending, tag, prior) {
  const run = limited(git);
  const remaining = new Map();
  let delayed = false;
  const { promptDelivered: carry, snapshot } = pending;
  try {
    for (const turn of carry ? [pending] : [previous, pending]) {
      if (!turn?.turnAttempts?.length) continue;
      // A fresh retry can replace pending.snapshot while still in the queue.
      // All unsubmitted attempts belong to the same delivered version.
      const first = turn.turnAttempts.find(a => !a.submitted);
      if (!first) continue;
      const from = first.snapshot ?? (turn === pending ? prior?.snapshot : turn.snapshot);
      const delta = from && (carry ? differingPaths(st, { ...prior, snapshot: from }, dir, run)
        : docs(st) ? differentDocs(st, from, snapshot)
          : changesFrom(run([...statusArgs, from.tree, snapshot.tree], { cwd: st.cwd }).stdout).map(c => c.path));
      const submitted = delta && withFolders(delta);
      for (const attempt of turn.turnAttempts) {
        if (attempt.submitted) continue;
        const base = path.join(dir, attempt.name);
        const paths = attemptChanges(turn, attempt, dir);
        const opts = docs(st) ? null : options(st.cwd, base);
        const changed = docs(st) ? compareDocs(st, base, carry ? null : snapshot).map(c => c.path)
          : carry ? workingPaths(run, opts)
            : changesFrom(run([...statusArgs, '--cached', '-R', snapshot.tree], opts).stdout).map(c => c.path);
        const names = withFolders(changed), reverted = [];
        for (const [i, c] of paths.entries()) {
          if (!names.has(c.path) || (submitted && !submitted.has(c.path))) {
            reverted.push(i);
            continue;
          }
          remaining.set(c.path, { path: c.path, change: c.change });
          if (attempt.late) delayed = true;
        }
        // Keep the full history for the report. Don't label undone edits as resubmitted.
        if (turn === pending && !carry) attempt.reverted = reverted.length ? reverted : undefined;
      }
    }
  } catch { warning(pending); return null; }
  if (!remaining.size) return null;
  const intro = delayed ? 'The files in changes_during_review changed after the review started. ' + lateNote
    : 'The files in changes_during_review changed while the reviewer was working, before the author answered.';
  const scope = carry ? 'They changed after the submitted snapshot and are not part of your verdict.'
    : 'The author may not have made these edits. Judge them like any other change.';
  const more = remaining.size - MAX_CHANGES;
  const list = JSON.stringify([...remaining.values()].slice(0, MAX_CHANGES), null, 2)
    + (more > 0 ? '\nand ' + more + ' more files changed the same way' : '');
  return { rule: intro + ' ' + scope, data: tag('changes_during_review', '', list) };
}

// Recreate each patch against the next baseline (or the current files). A patch
// that still applies with an offset could undo a later edit by the owner.
function patchLines(st, turn, dir, visible, git) {
  const run = limited(git);
  const undo = [], redo = [], lines = [];
  const attempts = turn.turnAttempts ?? [];
  let blocked = false;
  const move = new Set();
  for (let i = attempts.length - 1; i >= 0; i--) {
    const attempt = attempts[i];
    if (attempt.submitted) continue;
    const changes = attemptChanges(turn, attempt, dir).filter(c => c.change !== 'added');
    const paths = changes.map(c => c.path);
    if (!paths.some(f => visible.has(f))) continue;
    for (const c of changes) {
      if (c.change !== 'removed' || !visible.has(c.path)) continue;
      const parent = obstruction(st.cwd, c.path);
      const entry = !parent && stat(path.join(st.cwd, c.path));
      const replacement = parent || (entry && c.path + (entry.isDirectory() ? '/' : ''));
      if (replacement) move.add(replacement);
    }
    if (!attempt.patch) { blocked = true; continue; }
    const file = path.join(dir, attempt.patch);
    const next = attempts[i + 1];
    const other = next && path.join(dir, next.name);
    let safe = !blocked && !move.size && !attempt.late && paths.every(f => visible.has(f));
    try {
      if (safe) {
        const before = path.join(dir, attempt.name);
        const opts = options(st.cwd, other || before, other && before);
        const to = next ? ['--cached', run(['write-tree'], options(st.cwd, before)).stdout.trim()] : [];
        const current = run(['--literal-pathspecs', ...patchArgs, ...to, '--', ...paths],
          { ...opts, encoding: 'buffer', maxBuffer: MAX_PATCH }).stdout;
        if (next) {
          const later = new Set(attempts.slice(i + 1).flatMap(a => attemptChanges(turn, a, dir).map(c => c.path)));
          const final = paths.filter(f => !later.has(f));
          if (final.length) run(['--literal-pathspecs', ...diff, '--quiet', '--', ...final], opts);
        }
        safe = current.equals(fs.readFileSync(file));
        if (safe) run(['apply', '--whitespace=nowarn', '--check', ...(next ? ['--cached'] : []), '-R', file], opts);
      }
    } catch { safe = false; }
    if (!safe) {
      blocked = true;
      lines.push('Inspect the patch manually: ' + quote(file));
      continue;
    }
    const apply = 'git -C ' + quote(st.cwd) + ' apply --whitespace=nowarn ';
    undo.push(apply + '-R ' + quote(file));
    redo.unshift(apply + quote(file));
  }
  if (move.size) {
    const what = [...move].every(f => f.endsWith('/')) ? 'directory' : 'files';
    lines.push('Move the replacement ' + what + ' out of the way before restoring the removed files: '
      + [...move].map(quote).join(', '));
  }
  if (undo.length) lines.push('Inspect the patch first. Undo edits and removals:', ...undo, 'Bring them back:', ...redo);
  return lines;
}

const same = (a, b) => a === b || Boolean(a && b && a.equals(b));

function docLines(st, turn, dir, visible) {
  const lines = [];
  const chains = new Map();
  for (const a of turn.turnAttempts ?? []) {
    if (a.submitted) continue;
    for (const c of attemptChanges(turn, a, dir)) {
      if (!visible.has(c.path)) continue;
      const file = path.resolve(st.cwd, c.path);
      const base = path.join(dir, a.name + '.' + st.subject.paths.indexOf(file));
      const before = base + '.before';
      const chain = chains.get(file) ?? { before, safe: true };
      if (a.late || (chains.has(file) && !same(chain.after, document(before)))) chain.safe = false;
      chain.after = document(base + '.after');
      chains.set(file, chain);
    }
  }
  for (const [file, chain] of chains) {
    if (!stat(chain.before)) continue;
    const args = quote(chain.before) + ' ' + quote(file);
    lines.push('Compare: diff ' + args);
    const entry = stat(file);
    if (chain.safe && !obstruction('/', file.slice(1)) && same(chain.after, document(file)) && (entry ? entry.isFile() : stat(path.dirname(file))?.isDirectory())) {
      lines.push('Restore: cp ' + args);
    }
  }
  return lines;
}

function differentDocs(st, from, to) {
  return st.subject.paths.flatMap((file, i) => {
    const a = from.docs[i], b = to?.docs[i];
    const before = a.exists ? document(a.snap) : null;
    const after = b && !b.exists ? null : document(b?.snap ?? file);
    return same(before, after) ? [] : [path.relative(st.cwd, file)];
  });
}

function differingPaths(st, turn, dir, run) {
  if (docs(st)) return differentDocs(st, turn.snapshot);
  const base = snapshotBase(dir, turn.n ?? turn.round, turn.snapshot.tree);
  const index = base + '.index';
  // Older sessions kept the submitted tree but no private index.
  if (!fs.existsSync(index)) run(['read-tree', turn.snapshot.tree], { cwd: st.cwd, env: { GIT_INDEX_FILE: index } });
  return workingPaths(run, options(st.cwd, base));
}

function workingPaths(run, opts) {
  const paths = replacements(opts.cwd, changesFrom(run(statusArgs, opts).stdout)).map(c => c.path);
  return paths.concat(run(newArgs, opts).stdout.split('\0').filter(Boolean));
}

export function changeReport(round) {
  if (!round.turnChanges) return [];
  return [
    `Files changed during round ${round.n} (verdict covers the submitted files):`,
    ...(round.turnAttempts?.some(a => a.late) ? [lateNote] : []),
    ...round.turnChanges.map(c => `- ${c.change}: ${JSON.stringify(c.path)}`),
    ...(round.turnChangesTotal ? [`and ${round.turnChangesTotal - round.turnChanges.length} more`] : []), '',
  ];
}

function listChanges(lines, title, changes, late, limit) {
  lines.push(title);
  if (late) lines.push(lateNote);
  for (const c of changes.slice(0, limit)) lines.push('- ' + c.change + ': ' + JSON.stringify(c.path));
  if (changes.length > limit) lines.push('and ' + (changes.length - limit) + ' more');
}

export function changeLines(st, turn, dir, git, { done, check, staged } = {}) {
  const lines = [];
  if (turn?.changeWarning && !check?.matches) {
    lines.push(turn.changeWarning + (st.kind === 'code' ? ' Run verify after DONE.' : ''));
  }
  if (!turn?.turnChanges) return lines;
  try {
    const run = limited(git);
    const submitted = turn.turnAttempts?.filter(a => a.submitted) ?? [];
    const current = turn.turnAttempts?.filter(a => !a.submitted);
    const sent = allChanges(turn, dir, submitted, true);
    const active = allChanges(turn, dir, current);
    const delta = !active.length ? [] : check ? check.paths.filter(p => p.state !== 'covered').map(p => p.path)
      : differingPaths(st, turn, dir, run);
    const currentPaths = withFolders(delta);
    const changes = active.filter(c => currentPaths.has(c.path));
    // Keep at least one name from each list within the ten-name summary.
    const shown = Math.min(sent.length, Math.max(1, 10 - changes.length));
    if (shown) listChanges(lines, 'Changed during an earlier attempt and submitted again with this version. The verdict covers these files:',
      sent, submitted.some(a => a.late), shown);
    if (!active.length) return lines;
    if (!changes.length) {
      if (done && delta.length) {
        const more = delta.length > 10 ? ' and ' + (delta.length - 10) + ' more' : '';
        lines.push('Still different from the approved version: ' + delta.slice(0, 10).map(f => JSON.stringify(f)).join(', ') + more);
      } else if (!delta.length && !staged?.length && check?.matches !== false) {
        lines.push(done ? 'Files changed during the review, and the working files match the approved version again. Nothing to do.'
          : 'Files changed during this round, and they match the submitted version again. Nothing to do.');
      }
      return lines;
    }
    const late = current?.some(a => a.late);
    listChanges(lines, 'Changed during review, after the files were submitted:', changes, late, 10 - shown);
    lines.push('A command or someone working in the folder may have changed them. The verdict covers the files as submitted.');
    const visible = new Set(changes.map(c => c.path));
    lines.push(...(docs(st) ? docLines(st, turn, dir, visible) : patchLines(st, turn, dir, visible, git)));
    if (done) {
      const verify = 'run verify --session ' + st.id + '.';
      if (late) {
        lines.push('Approval does not cover these changes. Some may be your own work. Send edits that should stay back with reply. '
          + 'Ask the owner before undoing other edits or deleting files' + (docs(st) ? '.' : ', then ' + verify));
      } else if (changes.some(c => c.stamp !== undefined && stamp(st.cwd, c.path, run) !== c.stamp)) {
        lines.push('These files changed during the review and were edited again later. Send edits that should stay back with reply. '
          + 'To drop them, restore the approved version and ' + verify);
      } else {
        lines.push('Approval does not cover these changes. Undo what a command left. Inspect new files before deleting them.');
        if (st.kind === 'code') {
          const onlyReview = delta.every(f => changes.some(c => covers(f, c)));
          lines.push('Then ' + verify + (onlyReview ? ' No new round is needed. Use reply only for edits that should stay.' : ''));
        }
      }
    }
  } catch {
    if (!check?.matches) lines.push('WARNING: Could not check whether files changed during the review.'
      + (st.kind === 'code' ? ' Run verify after DONE.' : ''));
  }
  return lines;
}
