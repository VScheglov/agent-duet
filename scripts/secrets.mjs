import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';

const SAMPLE = /(^|[._-])(example|sample|template|tmpl|tpl|dist|defaults?|schema)([._-]|$)/;
const names = new Set(['.netrc', '_netrc', '.pgpass', '.git-credentials', '.pypirc', '.htpasswd', 'credentials',
  'credentials.csv', 'kubeconfig', 'master.key', 'key.properties', 'keystore.properties', 'local.settings.json']);

// A readable value in a field for a secret, beside template or encrypted values.
const literal = /^[ \t-]*["']?[\w.-]*(?:pass|secret|token|key)[\w.-]*["']?:[ \t]+(?![^\n]*(?:\{\{|ENC\[))(?!["']?\$|["']{2}|[|>&*![{#])\S/im;

export function looksSecret(file, text) {
  const n = basename(file).toLowerCase();
  // Armored exports can have blank lines, version or encryption headers before the key.
  // A digit and a capital tell a key from a path or a long name.
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----(?:(?!-----END)[^]){0,400}?(?=[a-zA-Z+/]{0,39}\d)(?=[a-z0-9+/]{0,39}[A-Z])[a-zA-Z0-9+/]{40}/.test(text)) return 'text';
  if (text.startsWith('$ANSIBLE_VAULT')) return null;
  if (n === '.npmrc' || n === '.yarnrc.yml') return /(_auth(token)?|_password|npmauthtoken)[ \t]*[:=][ \t]*["']?(?!\$)[^\s"']/i.test(text) ? 'text' : null;
  if (n === 'local.properties') return /(key|token|secret|password)[ \t]*=[ \t]*\S/i.test(text) ? 'text' : null;
  if (n === '.envrc') {
    for (const line of text.split('\n')) {
      const match = /^\s*(?:export\s+)?(\w+)\s*=\s*(.*)$/.exec(line);
      if (!match || match[1] === 'PATH') continue;
      const value = match[2].replace(/(?:^|\s+)#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2');
      if (value && !/^\$(?:\w+|\{\w+\}|\(.*\))$/.test(value)) return 'text';
    }
    return null;
  }
  if (n === '.env.vault' || /^\.env(?:\..+)?\.encrypted$/.test(n) || n === 'debug.keystore') return null;
  const sampleName = /\.(p12|pfx)$/.test(n) ? n.replace(/(^|[._-])dist(?=[._-])/g, '$1') : n;
  if (SAMPLE.test(sampleName)) return null;
  if (n === '.env' || n === '.dev.vars' || n.startsWith('.env.') || n.endsWith('.env')) return 'name';
  if (/^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/.test(n) || names.has(n)) return 'name';
  if (n.endsWith('.key') && dirname(file).toLowerCase().endsWith('credentials')) return 'name';
  if (/^credentials.*\.json$/.test(n)) return /"[^"]*(?:private[_-]?key|secret|access[_-]?key|api[_-]?key|token|pass)[^"]*"[ \t]*:/i.test(text) ? 'text' : null;
  if (/^(service[-_]?account|client_secret).*\.json$/.test(n)) return 'name';
  if (/^secrets?\.(.*\.)?(json|yaml|yml|toml|env|properties|xcconfig|plist)$/.test(n)) {
    const manifest = /^kind:[ \t]*["']?Secret\b/m.test(text), vault = text.includes('$ANSIBLE_VAULT');
    if (vault || /ENC\[|\{\{/.test(text)) return (vault || manifest) && literal.test(text) ? 'name' : null;
    if (manifest) return 'name';
    return /^kind:[ \t]*["']?(?:SealedSecret|ExternalSecret)\b/m.test(text) ? null : 'name';
  }
  if (/\.(p12|pfx|jks|keystore|kdbx|ppk|tfstate|tfstate\.backup|tfvars|tfvars\.json)$/.test(n)) return 'name';
  return null;
}

function sample(file, buffer) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!fs.fstatSync(fd).isFile()) return '';
    return buffer.toString('utf8', 0, fs.readSync(fd, buffer));
  } finally { fs.closeSync(fd); }
}

export function inspectFiles(cwd, files, { git, tolerateErrors = false } = {}) {
  const buffer = Buffer.allocUnsafe(100 * 1024);
  const hits = [];
  let count = 0, sparse;
  function indexBlobs() {
    const blobs = new Map();
    for (const row of git(['ls-files', '-t', '--stage', '-z'], { cwd }).stdout.split('\0')) {
      const match = /^S 100(?:644|755) (\w+) 0\t([^]*)$/.exec(row);
      if (match) blobs.set(match[2], match[1]);
    }
    return blobs;
  }
  for (const file of files) {
    const full = join(cwd, file);
    try {
      const stat = fs.lstatSync(full, { throwIfNoEntry: false });
      if (stat && !stat.isFile()) continue;
      const blob = !stat && git ? (sparse ??= indexBlobs()).get(file) : null;
      if (!stat && !blob) continue;
      let text = '';
      if (++count <= 2000) {
        text = blob ? git(['cat-file', 'blob', blob], { cwd, maxBuffer: buffer.length, sample: true }).stdout
          : sample(full, buffer);
      } else if (tolerateErrors) {
        hits.push({ file, reason: 'unchecked' });
        continue;
      }
      const reason = looksSecret(file, text);
      if (reason) hits.push({ file, reason, ...(blob ? { blob } : {}) });
    } catch (err) {
      if (tolerateErrors) hits.push({ file, reason: 'unchecked' });
      else if (!['ENOENT', 'ENOTDIR'].includes(err.code)) throw err;
    }
  }
  return { hits, skipped: Math.max(0, count - 2000) };
}

export const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
export const gitPath = file => quote(/^:|[*?\[\\]/.test(file) ? ':(literal)' + file : file);

// No git add (even to a temporary index) before this check. It would store the secret as a blob.
export function checkSecrets(st, git, previous, allow) {
  const { cwd, subject: { base } } = st;
  const paths = args => git(args, { cwd }).stdout.split('\0').filter(Boolean);
  const diff = ['diff', '--name-only', '--no-ext-diff', '--no-textconv', '--no-renames', '-z'];
  const added = [...diff, '--diff-filter=A', base];
  const others = new Set(paths(['ls-files', '--others', '--exclude-standard', '-z']));
  const files = new Set([...paths([...added, '--']), ...others]);
  for (const tree of new Set(previous.filter(Boolean))) {
    for (const file of paths([...added, tree, '--'])) files.delete(file);
  }
  const { hits, skipped } = inspectFiles(cwd, files, { git });
  // Moving an existing fixture need not disclose its contents. Removing it from the diff could.
  const known = new Map(), copies = new Map();
  if (hits.length) {
    const deleted = new Set(paths([...diff, '--diff-filter=D', base, '--']));
    for (const row of paths(['ls-tree', '-r', '-z', base])) {
      const [, blob, file] = /^\d+ blob (\w+)\t([^]*)$/.exec(row) ?? [];
      if (blob) {
        if (!known.has(blob)) known.set(blob, []);
        known.get(blob).push(file);
      }
    }
    for (const hit of hits) {
      const hash = hit.blob ?? git(['hash-object', '--', hit.file], { cwd }).stdout.trim();
      copies.set(hash, (copies.get(hash) ?? 0) + 1);
      const old = known.get(hash);
      if (old?.every(file => deleted.has(file) && !others.has(file))) hit.moved = hash;
    }
  }
  const fresh = hits.filter(h => !h.moved || copies.get(h.moved) > known.get(h.moved).length);
  const warning = skipped ? 'Checked names only for ' + skipped + ' new files. The content check stops at 2,000 files.' : '';
  const refused = fresh.filter(({ file }) => allow !== true && !(allow instanceof Set && allow.has(file)));
  if (refused.length) {
    const head = git(['rev-parse', '--verify', '-q', 'HEAD'], { cwd, allowFail: true });
    const committed = new Set(head.status ? [] : paths([...added, 'HEAD', '--']));
    const lines = ['Possible secrets in new files. Nothing was sent. Paths are relative to the repository root ' + quote(cwd) + '.'];
    for (const { file, reason, blob } of refused) {
      const label = reason === 'name' ? 'file name' : 'looks like a key or credential in the contents';
      const rm = 'Run git -C ' + quote(cwd) + ' rm --cached -f ' + (blob ? '--sparse ' : '') + '-- ' + gitPath(file) + ', then add it to the root .gitignore.';
      const advice = committed.has(file) ? 'Committed on this branch. The secret is already in history. Replace it. ' + rm
        : others.has(file) ? 'Untracked. Add it to the root .gitignore or move it.' : 'Staged. ' + rm;
      lines.push('- ' + JSON.stringify(file) + ' (' + label + '): ' + advice);
    }
    if (warning) lines.push(warning);
    lines.push('Show the owner this list. Only if they confirm these files are safe to send, repeat the command with --allow-secrets.');
    return { refusal: lines.join('\n') };
  }
  return { ...(warning ? { warning } : {}), ...(fresh.length ? { sent: fresh.map(h => h.file) } : {}) };
}
