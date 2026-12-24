import fs from 'node:fs';
import path from 'node:path';
import { inspectFiles } from './secrets.mjs';

const always = new Set(('node_modules bower_components __pycache__ .venv venv .tox .nox .eggs .pytest_cache .mypy_cache'
  + ' .ruff_cache .hypothesis .ipynb_checkpoints .nyc_output htmlcov .next .nuxt .output .nitro .svelte-kit .astro'
  + ' .vite .angular .docusaurus .turbo .nx .parcel-cache .cache .yarn .pnpm-store .vercel .netlify .wrangler .expo'
  + ' test-results playwright-report blob-report .gradle .kotlin .cxx .externalNativeBuild .build .swiftpm DerivedData'
  + ' Pods .dart_tool .bundle _build .elixir_ls .vs TestResults .terraform .phpunit.cache .react-router cdk.out .aws-sam .serverless .sst').split(' '));
const outputs = [
  [/^(bin|obj)$/, /\.(csproj|fsproj|vbproj|sln)$/],
  [/^bin$/, /^(go\.mod|Makefile)$/],
  [/^(bin|dist|build|out|coverage|logs)$/, /^((build|settings)\.gradle(\.kts)?|CMakeLists\.txt)$/],
  [/^target$/, /^(Cargo\.toml|pom\.xml)$/],
  [/^vendor$/, /^(composer\.json|go\.mod|Gemfile)$/],
  [/^(deps|cover)$/, /^mix\.exs$/],
  [/^(dist|build|out|coverage|logs)$/, /^(package\.json|pyproject\.toml|setup\.(py|cfg)|requirements.*\.txt|pubspec\.yaml)$/],
];
const MAX_OUTPUT = 10 * 1024 * 1024;

function folder(root, dir, entries) {
  const name = path.basename(dir);
  if (always.has(name) || name.endsWith('.egg-info') || /(^|\/)tmp\/cache$/.test(dir) || fs.existsSync(path.join(root, dir, 'CACHEDIR.TAG'))) return 'cache';
  // A tracked ignore rule can hide the very file the owner asked for.
  if (entries.has(dir + '/') || entries.has(dir + '/.gitignore')) {
    const file = path.join(root, dir, '.gitignore');
    try { if (fs.lstatSync(file).isFile() && fs.readFileSync(file, 'utf8').trim() === '*') return 'cache'; } catch {}
  }
  const markers = outputs.filter(([dirs]) => dirs.test(name)).map(([, marker]) => marker);
  if (markers.length && fs.readdirSync(path.dirname(path.join(root, dir)), { withFileTypes: true })
    .some(f => f.isFile() && markers.some(m => m.test(f.name)))) return { path: dir + '/', size: 0, count: 0 };
}

function* contents(root, dir) {
  for (const item of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) yield* contents(root, file);
    else yield file;
  }
}

export function ignoredFiles(root, git) {
  const raw = git(['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--no-renames', '--ignored=matching', '--untracked-files=all'], { cwd: root });
  const entries = new Set(raw.stdout.split('\0').filter(s => s.startsWith('!! ')).map(s => s.slice(3)));
  const folders = new Map(), candidates = [], links = [];
  for (const entry of entries) {
    const files = [];
    let group, unreadable = false;
    try {
      if (fs.lstatSync(path.join(root, entry)).isSymbolicLink()) { links.push(entry); continue; }
      const parts = entry.split('/');
      if (parts.pop() === '.rspec_status') continue;
      const parents = parts.map((_, i) => {
        const dir = parts.slice(0, i + 1).join('/');
        if (!folders.has(dir)) folders.set(dir, folder(root, dir, entries));
        return folders.get(dir);
      });
      if (parents.includes('cache')) continue;
      // Git may list a whole output folder or its contents one at a time.
      group = parents.find(Boolean);
      for (const file of entry.endsWith('/') ? contents(root, entry) : [entry]) {
        if (group) {
          group.size += fs.lstatSync(path.join(root, file)).size;
          group.count++;
        }
        files.push(file);
      }
    } catch {
      unreadable = true; // Still move an unreadable directory intact.
      if (group) group.incomplete = true;
    }
    candidates.push({ entry, files, group, unreadable });
  }
  const large = new Set([...folders.values()].filter(g => g?.size > MAX_OUTPUT && !g.incomplete));
  const kept = candidates.filter(c => !large.has(c.group)).sort((a, b) => !!a.group - !!b.group);
  // Don't spend the entire reading budget on one directory.
  const files = [...kept].sort((a, b) => a.files.length - b.files.length).flatMap(item => item.files);
  const { hits } = inspectFiles(root, files, { tolerateErrors: true });
  const suspect = new Set(), unchecked = new Set();
  for (const hit of hits) (hit.reason === 'unchecked' ? unchecked : suspect).add(hit.file);
  return { links, large: [...large], kept: kept.map(({ entry, files, unreadable }) => ({
    entry, count: unreadable ? null : files.length,
    secret: files.some(f => suspect.has(f)), unchecked: unreadable || files.some(f => unchecked.has(f)),
  })) };
}

const fileCount = count => count + (count === 1 ? ' file' : ' files');

export function ignoredLines({ kept, links, large }, dir) {
  const lines = [];
  if (kept.length) {
    lines.push('Git ignores these files, so they are not on the branch. ' +
      (dir ? 'Kept in ' + dir + ':' : 'finish will keep them in the session folder:'));
    for (const { entry, count, secret, unchecked } of kept.slice(0, 20)) {
      const n = count == null ? ' (file count unavailable)' : entry.endsWith('/') ? ' (' + fileCount(count) + ')' : '';
      lines.push('- ' + JSON.stringify(entry) + n + (secret ? ' (possible secret)' : unchecked ? ' (not checked)' : ''));
    }
    if (kept.length > 20) lines.push('and ' + (kept.length - 20) + ' more');
  }
  if (links.length) lines.push('Links not kept. Their targets are untouched: ' + links.map(s => JSON.stringify(s)).join(', '));
  for (const { path, count, size } of large) {
    lines.push('Not kept because of its size: ' + JSON.stringify(path) + ' (' + fileCount(count) + ', ' + Math.round(size / 1024 ** 2) + ' MB).');
  }
  return lines;
}

// Git can unregister the worktree even when it fails to remove a read-only
// directory. Check before removal, after the saved entries are out of the way.
function prepareRemoval(dir) {
  try { fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK); }
  catch { fs.chmodSync(dir, fs.statSync(dir).mode | 0o700); }
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.isDirectory()) prepareRemoval(path.join(dir, item.name));
  }
}

function destination(session) {
  for (let n = 1; ; n++) {
    const dir = path.join(session, n === 1 ? 'ignored' : 'ignored-' + n);
    try { fs.mkdirSync(dir, { mode: 0o700 }); return dir; }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
}

// Use a new destination even after an interrupted finish. Undo moves in reverse order on failure.
export function keepIgnored(root, session, git, remove) {
  const ignored = ignoredFiles(root, git);
  const previous = [];
  for (const item of fs.readdirSync(session, { withFileTypes: true })) {
    if (!item.isDirectory() || !/^ignored(?:-\d+)?$/.test(item.name)) continue;
    const saved = path.join(session, item.name);
    if (fs.readdirSync(saved).length) previous.push('Previously kept in ' + saved);
    else fs.rmdirSync(saved);
  }
  const moved = [], parents = new Set();
  const dir = ignored.kept.length ? destination(session) : null;
  try {
    for (const { entry } of ignored.kept) {
      const from = path.resolve(root, entry), to = path.resolve(dir, entry);
      for (let p = path.dirname(to); p.length > dir.length; p = path.dirname(p)) parents.add(p);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      try { fs.renameSync(from, to); }
      catch (err) {
        if (!['EPERM', 'EACCES'].includes(err.code)) throw err;
        const parent = path.dirname(from);
        fs.chmodSync(parent, fs.statSync(parent).mode | 0o700);
        const source = fs.lstatSync(from);
        if (source.isDirectory()) fs.chmodSync(from, source.mode | 0o700);
        fs.renameSync(from, to);
      }
      moved.push([from, to]);
    }
    prepareRemoval(root);
    remove();
    return [...previous, ...ignoredLines(ignored, dir)];
  } catch (error) {
    for (const [from, to] of moved.reverse()) {
      try {
        fs.mkdirSync(path.dirname(from), { recursive: true });
        if (fs.lstatSync(from, { throwIfNoEntry: false })) throw new Error('a new file is in the way');
        fs.renameSync(to, from);
      }
      catch (err) { error.message += '\nCould not restore ' + from + '. Kept in ' + to + ': ' + err.message; }
    }
    // Only remove empty directories we created. A failed restore can leave real files here.
    if (dir) {
      for (const p of [...parents].sort((a, b) => b.length - a.length).concat(dir)) {
        try { fs.rmdirSync(p); } catch {}
      }
    }
    throw error;
  }
}
