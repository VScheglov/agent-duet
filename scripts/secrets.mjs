import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';

const SAMPLE = /(^|[._-])(example|sample|template|tmpl|tpl|dist|defaults?|schema)([._-]|$)/;
const names = new Set(['.netrc', '_netrc', '.pgpass', '.git-credentials', '.pypirc', '.htpasswd', 'credentials',
  'credentials.csv', 'kubeconfig', 'master.key', 'key.properties', 'keystore.properties', 'local.settings.json']);

const field = /^.*?:(?:[ \t]+|$)/;
const comment = /(?:^|[ \t])#[^]*$/;
const block = /^[|>][-+\d]*$/;
const protectedPart = /ENC\[[^\[\]]*\]|\{\{[^{}]*\}\}|\$\{\w+\}/g;
const secretKind = /^["']?kind["']?:[ \t]*["']?Secret\b/m;

function readableValue(value) {
  if (!value || block.test(value) || /^(?:""|''|[[\]{},]+)$/.test(value)) return false;
  return !/\{\{|^["']?(?:ENC\[|\$\{?\w+\}?["']?$)/.test(value);
}

// Template actions and comments can span lines. A search for their ends stays quick on any text.
function withoutTemplates(text) {
  // Delimiters in YAML comments do not enclose the values on intervening lines.
  text = text.replace(/^[ \t]*#(?!})[^\r\n]*/gm, line => /\*\/|[#}]}/.test(line) ? line : ''); // It can end a template comment.
  // Helm comments can contain example actions. Hide the body before looking for the outer }}.
  text = text.split('*/').map((part, i, parts) => i === parts.length - 1 ? part
    : part.replace(/\{\{-?\s*\/\*[^]*$/, '{{/*')).join('*/');
  for (const [open, close, mark] of [['{{', '}}', '{{}}'], ['{%', '%}', ''], ['{#', '#}', '']]) {
    text = text.split(open).map((part, i) => {
      // A quoted "{{" on its own is a setting for delimiters.
      const end = i && !/^["']\s/.test(part) ? part.indexOf(close) : -1;
      return !i ? part : end < 0 ? open + part : mark + part.slice(end + 2);
    }).join('');
  }
  return text;
}

// Outside a Secret's data, settings and references often name keys. Check only names that hold the value itself.
function clearPassword(doc) {
  const password = /^([ \t]*(?:-[ \t]+)*)["']?[\p{L}\p{N}_./@-]*(?:pass(?:word|wd|phrase)?|token|(?:api|access|private)-?key|client-?secret|_(?:secret|key)(?:_base)?)["']?[ \t]*:[ \t]*/iu;
  let indent = null;
  for (const raw of doc.split(/\r\n?|\n/)) {
    if (indent !== null) {
      if (!raw.trim()) continue;
      if (raw.search(/\S/) > indent) {
        if (readableValue(raw.trim())) return true;
        continue;
      }
      indent = null;
    }
    // Check inline mappings too, without splitting templates or encrypted values.
    const line = raw.replace(comment, '');
    const masked = line.includes('{') ? line.replace(protectedPart, 'ENC[]') : line;
    for (const part of masked.includes('{') ? masked.split(/[{},]/) : [line]) {
      const key = password.exec(part);
      if (!key) continue;
      // Test the value only once, even after a long run of spaces.
      const value = part.slice(key[0].length).trim();
      if (block.test(value)) indent = key[1].length;
      else if (!/^(?:true|false|null|~)$|^[&*![{]|^(["']?)\$[\w.:-]+\1$/i.test(value) && readableValue(value)) return true;
    }
  }
  return false;
}

// Inspect every key in a Secret's data. In plain secrets YAML only SOPS metadata is exempt.
function readableSecret(doc, manifest) {
  let data = !manifest;
  for (const raw of doc.split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line === '...') continue;
    if (/^["']?[\p{L}\d_][^:]*:/u.test(raw)) {
      data = manifest ? /^["']?(?:data|stringData)["']?[ \t]*:/.test(line) : !/^["']?sops["']?[ \t]*:/.test(line);
    }
    if (!data) continue;
    // Include continuations of block scalars, and don't let a comment hide a clear value.
    const value = line.replace(/^-(?:[ \t]+|$)/, '').replace(field, '').replace(comment, '').trim();
    if (/^(?:\{(?!\{)|\[)/.test(value)) {
      // Hide commas inside encrypted values and templates before checking inline siblings.
      const members = value.slice(1, -1).replace(protectedPart, '{{}}').split(',');
      if (members.some(item => readableValue(item.trim().replace(field, '')))) return true;
    } else if (readableValue(value)) return true;
  }
  return false;
}

export function looksSecret(file, text) {
  const n = basename(file).toLowerCase();
  text = text.replace(/^\uFEFF/, '');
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
      const value = match[2].replace(/(?:^|\s)#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2');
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
    // Everything beside inline vault text is readable, whatever its name.
    if (text.includes('$ANSIBLE_VAULT')) return 'name';
    const protectedValues = /ENC\[|\{\{/.test(text);
    if (!protectedValues && (secretKind.test(text) || !/^kind:[ \t]*["']?(?:SealedSecret|ExternalSecret)\b/m.test(text))) return 'name';
    const yaml = /\.ya?ml$/.test(n);
    for (const doc of withoutTemplates(text).split(/^---(?=\s|$)/m)) {
      const manifest = secretKind.test(doc), kind = manifest || /^["']?kind["']?:/m.test(doc);
      if (!manifest && !yaml) continue;
      if (kind && !/^["']?kind["']?:[ \t]*["']?SealedSecret\b/m.test(doc) && clearPassword(doc)) return 'name';
      if (protectedValues && (manifest || !kind) && readableSecret(doc, manifest)) return 'name';
    }
    return null;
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

export function inspectFiles(cwd, files, { git, untracked, tolerateErrors = false } = {}) {
  const buffer = Buffer.allocUnsafe(100 * 1024);
  const hits = [];
  let count = 0, marked;
  function indexBlobs() {
    const blobs = new Map();
    // Use the index version only for paths Git still treats as marked in this checkout.
    for (const row of git(['ls-files', '-v', '--stage', '-z'], { cwd }).stdout.split('\0')) {
      const match = /^[hSs] 100(?:644|755) (\w+) 0\t([^]*)$/.exec(row);
      if (match) blobs.set(match[2], match[1]);
    }
    return blobs;
  }
  for (const file of files) {
    const full = join(cwd, file);
    try {
      const blob = git && !untracked?.has(file) ? (marked ??= indexBlobs()).get(file) : null;
      if (!blob && !fs.lstatSync(full, { throwIfNoEntry: false })?.isFile()) continue;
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
  const { hits, skipped } = inspectFiles(cwd, files, { git, untracked: others });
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
