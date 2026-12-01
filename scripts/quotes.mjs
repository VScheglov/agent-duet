// Quote checks read only the reviewed tree objects or the round's saved document copies.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const substantial = (line) => line.length >= 12;

function quoteFragment(rawQuote) {
  const quote = rawQuote.replaceAll('\r\n', '\n').trim();
  if (quote.length < 6) return [];
  const lines = quote.split('\n').map((line) => line.trim()).filter(Boolean);
  // With no substantial line the legacy fallback is the entire literal quote.
  return (lines.some(substantial) ? lines : [quote]).map((line) => {
    const stripped = /^[+\-]/.test(line) && line.slice(1).trim();
    return stripped ? [line, stripped] : [line];
  });
}

const content = (text) => text.includes('\0') ? { binary: true } : { text: text.replaceAll('\r\n', '\n') };

function locateFragment(text, fragment, citedLine) {
  if (fragment.length === 1) {
    // One-line quotes and the short literal fallback prefer an actual diff marker.
    const needle = fragment[0].find((variant) => text.includes(variant));
    if (!needle) return {};
    let first = 0;
    let number = 1;
    let counted = 0;
    for (let hit = text.indexOf(needle); hit !== -1; hit = text.indexOf(needle, hit + 1)) {
      if (!citedLine) return { mark: 'ok' };
      while (counted < hit) {
        if (text[counted] === '\n') number += 1;
        counted += 1;
      }
      if (Math.abs(number - citedLine) <= 3) return { mark: 'ok' };
      first ||= number;
    }
    return { mark: `moved:${first}` };
  }
  const lines = [];
  for (const [i, body] of text.split('\n').entries()) {
    if (body.trim()) lines.push({ body, number: i + 1 });
  }
  const matches = (at, variants) => at < lines.length && variants.some((v) => lines[at].body.includes(v));
  const partialNeedles = fragment.flat().filter(substantial);
  let first = 0;
  let partial = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (fragment.every((variants, offset) => matches(i + offset, variants))) {
      if (!citedLine || Math.abs(lines[i].number - citedLine) <= 3) return { mark: 'ok' };
      first ||= lines[i].number;
    } else if (!partial && matches(i, partialNeedles)) {
      partial = lines[i].number;
    }
  }
  return { mark: first ? `moved:${first}` : null, partial };
}

function quoteSource(st, snapshot) {
  const cache = new Map();
  const cached = (file, read) => {
    if (!cache.has(file)) {
      try { cache.set(file, read()); } catch { cache.set(file, {}); }
    }
    return cache.get(file);
  };
  if (['code', 'build'].includes(st.kind)) {
    const tree = snapshot?.tree;
    if (!/^[\da-f]{40,64}$/.test(tree ?? '')) return null;
    const cwd = st.kind === 'build' && !fs.existsSync(st.cwd) ? st.subject.repo : st.cwd;
    const git = (args) => {
      try { return spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 }); }
      catch { return { status: null, stdout: '' }; }
    };
    const searches = new Map();
    return {
      resolve(file) {
        if (!file || path.isAbsolute(file) || file.includes('\0')) return null;
        const normalized = path.posix.normalize(file);
        return normalized === '.' || normalized === '..' || normalized.startsWith('../') ? null : normalized;
      },
      label: (file) => file,
      read: (file) => cached(file, () => {
        // An empty successful listing proves absence. A failed lookup or an unreadable blob cannot.
        const entry = git(['--literal-pathspecs', 'ls-tree', '--full-tree', '-z', '--name-only', tree, '--', file]);
        if (entry.status !== 0 || entry.error) return {};
        if (!entry.stdout) return { missing: true };
        if (entry.stdout !== `${file}\0`) return {};
        const r = git(['cat-file', 'blob', `${tree}:${file}`]);
        return r.status === 0 && !r.error ? content(r.stdout) : {};
      }),
      others(needle) {
        if (!searches.has(needle)) {
          const r = git(['grep', '--no-color', '--no-textconv', '--full-name', '-F', '-l', '-I', '-z', '-e', needle, tree, '--']);
          // -l -z emits only NUL-terminated tree:path names, including those with newlines.
          const files = (r.stdout ?? '').split('\0').slice(0, -1).map((name) => name.slice(tree.length + 1));
          // Git can find one blob and report a read error on another in the same search.
          searches.set(needle, { files, complete: !r.error && [0, 1].includes(r.status) && !r.stderr });
        }
        return searches.get(needle);
      },
    };
  }
  if (!Array.isArray(snapshot?.docs)) return null;
  const docs = snapshot.docs;
  return {
    resolve(file) {
      if (!file) return docs.length === 1 ? docs[0].path : null;
      if (file.includes('\0')) return null;
      const absolute = path.resolve(st.cwd, file);
      return docs.find((d) => file === d.listed || absolute === d.path || file === d.snap || absolute === d.snap
        || (d.listed && d.listed !== '-' && absolute === path.resolve(st.cwd, d.listed)))?.path ?? file;
    },
    label: (file) => {
      const d = docs.find((d) => d.path === file);
      return d?.listed && d.listed !== '-' ? d.listed : file;
    },
    read: (file) => cached(file, () => {
      const d = docs.find((d) => d.path === file);
      if (!d || d.exists === false) return { missing: true };
      return d.snap ? content(fs.readFileSync(d.snap, 'utf8')) : {};
    }),
    others: () => ({ files: docs.filter((d) => d.exists !== false).map((d) => d.path), complete: true }),
  };
}

function checkQuote(source, file, fragment, line) {
  if (!source || !file || !fragment.length) return 'unchecked';
  const body = source.read(file);
  if (!body.missing && body.text == null) return 'unchecked';
  const { mark, partial } = locateFragment(body.text ?? '', fragment, line);
  if (mark) return mark;

  // Every full match contains this line. Let Git narrow the files to read.
  const anchor = fragment.reduce((a, b) => a.at(-1).length >= b.at(-1).length ? a : b);
  let unreadable = false;
  for (const variant of anchor) {
    const { files, complete } = source.others(variant);
    if (!complete) unreadable = true;
    for (const other of files) {
      if (other === file) continue;
      const body = source.read(other);
      if (body.binary) continue;
      if (body.text == null) { unreadable = true; continue; }
      if (body.text.includes(variant) && (fragment.length === 1 || locateFragment(body.text, fragment, 0).mark)) {
        return `other_file:${source.label(other)}`;
      }
    }
  }
  if (unreadable) return 'unchecked';
  return partial ? `partial:${partial}` : 'MISSING';
}

// A repeated citation describes the snapshot where it was raised, even after the author fixes the line.
export function recitesQuote(issue, previous) {
  return issue.status === 'open' && Boolean(issue.quote.trim())
    && (!previous || issue.quote !== (previous.quote ?? '') || issue.path !== (previous.path ?? ''));
}

// Mutate only the reply's evidence. Neither issue status nor the stop policy depends on these marks.
export function checkQuotes(st, reply, snapshot, round) {
  let source;
  const checks = {};
  for (const issue of reply.issues) {
    const previous = st.issues[issue.id];
    const recited = recitesQuote(issue, previous);
    if (previous && !recited) {
      issue.quoteCheck = previous.quoteCheck ?? { mark: 'unchecked', round, path: previous.path ?? '' };
    } else {
      if (recited) source ??= quoteSource(st, snapshot);
      const file = recited ? source?.resolve(issue.path) : null;
      issue.quoteCheck = {
        mark: recited ? checkQuote(source, file, quoteFragment(issue.quote), issue.line) : 'unchecked',
        round,
        path: file ? source.label(file) : issue.path,
        ...(snapshot?.tree ? { tree: snapshot.tree } : {}),
      };
    }
    checks[issue.id] = issue.quoteCheck;
  }
  return checks;
}

export function quoteCheckLine(issue, { includeOk = false, includeUnchecked = false } = {}) {
  const check = issue.quoteCheck;
  const mark = check?.mark ?? 'unchecked';
  if ((mark === 'ok' && !includeOk) || (mark === 'unchecked' && !includeUnchecked)) return '';
  const file = check?.path || issue.path;
  const at = check?.tree ? ` at snapshot ${check.tree.slice(0, 10)}` : check?.round ? ` at snapshot r${check.round}` : '';
  const detail = mark === 'MISSING' ? `not found${file ? ` in ${file}` : ''}`
    : mark.startsWith('moved:') ? `moved to line ${mark.slice(6)}${file ? ` in ${file}` : ''}`
      : mark.startsWith('other_file:') ? `found in ${mark.slice(11)}${file ? ` instead of ${file}` : ''}`
        : mark.startsWith('partial:') ? `only part matches at line ${mark.slice(8)}${file ? ` in ${file}` : ''}`
          : file || '';
  const context = `${detail}${at}`.trim();
  const request = mark.startsWith('partial:') ? '. Supply a fresh contiguous quote.' : '';
  return `Quote check: ${mark}${context ? ` — ${context}` : ''}${request}`;
}
