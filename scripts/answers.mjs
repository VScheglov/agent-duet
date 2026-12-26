// Claude's answers as text: a `## C1` section per issue and a `field: value` line per field.
// Claude Code cannot check a command with a quotation mark after an opening brace, so JSON in a
// heredoc stops for the owner's permission every time.
const FORMS = {
  reply: { list: 'responses', top: ['changes', 'request_ruling'], issue: ['action', 'note', 'choice', 'plain'] },
  review: {
    list: 'issues',
    top: ['verdict', 'summary'],
    request_check: ['status', 'notes', 'require', 'accept', 'owner'],
    issue: ['status', 'severity', 'title', 'path', 'line', 'quote', 'location', 'body', 'recommendation', 'choice', 'plain', 'confidence', 'reply', 'owner'],
  },
};
// Text may run on without indentation. Everything else fits on its line.
const TEXT = new Set(['changes', 'request_ruling', 'summary', 'note', 'notes', 'body', 'recommendation', 'reply', 'quote']);
const NAMES = new Set(['verdict', 'action', 'status', 'severity']);
const FENCE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;

export const isJSON = (raw) => /^\ufeff?\s*[{[]/.test(raw);

// Keep source positions for validation against the session without adding keys to the answer.
const positions = new WeakMap();
export function answerLocation(object, field) {
  const at = positions.get(object);
  return at ? `line ${at.lines[field] ?? at.line}, ${at.name}: ` : '';
}

export function parseAnswer(raw, kind) {
  const source = raw.replace(/^\ufeff/, '');
  if (isJSON(raw)) return JSON.parse(source);
  if (!source.trim()) throw new Error('it is empty');
  const form = FORMS[kind];
  const answer = { [form.list]: [] };
  const sections = new Set();
  function start(name, fields, into, line) {
    const lines = {};
    positions.set(into, { name, line, lines });
    return { name, fields, into, lines };
  }
  let section = start('before the first section', form.top, answer, 1);
  let field = null;
  let fence = null;
  const fail = (line, message) => { throw new Error(`line ${line}, ${section.name}: ${message}`); };
  const close = () => {
    if (fence) fail(fence.line, `the code block in ${field.name} has no closing ${fence.mark}`);
    if (field) section.into[field.name] = value(field, (message) => fail(field.line, message));
    field = null;
  };
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    const n = index + 1;
    if (fence) {
      field.more.push(line);
      if (fence.end.test(line)) {
        // An indented block follows the rule for longer values. Any other block is taken as it stands.
        const block = field.more.slice(fence.from);
        if (block.every((l) => !l.trim() || /^(?: {2}|\t)/.test(l))) {
          for (let i = fence.from; i < field.more.length; i++) field.more[i] = outdent(field.more[i]);
        }
        // Only a fence the parser opened can delimit a quote. Indented Markdown is literal.
        if (field.name === 'quote' && fence.first) field.quoteEnd = field.more.length;
        fence = null;
      }
      continue;
    }
    if (!line.trim() || /^[ \t]/.test(line)) {
      if (field) field.more.push(outdent(line));
      else if (line.trim()) fail(n, 'an indented line needs a field above it');
      continue;
    }
    const continues = field && TEXT.has(field.name);
    const indent = continues ? ` Indent the line by two spaces if it belongs to ${field.name}.` : '';
    const heading = /^(#{1,6})[ \t]+(.*?)[ \t]*:?[ \t]*$/.exec(line);
    const id = heading && /^(?:C-?(\d+)|(request_check))$/i.exec(heading[2]);
    if (id) {
      close();
      const name = id[1] ? `C${Number(id[1])}` : 'request_check';
      if (!id[1] && !form.request_check) fail(n, 'request_check belongs to a build review');
      if (sections.has(name)) fail(n, `${name} has a section already`);
      sections.add(name);
      const into = id[1] ? { id: name } : {};
      if (id[1]) answer[form.list].push(into);
      else answer.request_check = into;
      section = start(name, id[1] ? form.issue : form.request_check, into, n);
      continue;
    }
    if (heading && heading[1].length > 1) {
      fail(n, `unknown section "${heading[2]}". A heading holds only an issue id, as in "## C1"${form.request_check ? ', or request_check' : ''}.${indent}`);
    }
    const label = /^([a-z][a-z_]*):(?:[ \t](.*))?$/.exec(line);
    if (label) {
      const [, name, first = ''] = label;
      if (!section.fields.includes(name)) {
        const hint = section.into === answer && form.issue.includes(name) ? ' An issue starts with its id, as in "## C1".' : '';
        fail(n, `unknown field "${name}". Fields here: ${section.fields.join(', ')}.${hint}${indent}`);
      }
      close();
      if (Object.hasOwn(section.into, name)) fail(n, `${name} appears twice. Indent the further lines of a longer value by two spaces.`);
      field = { name, first, more: [], line: n };
      section.lines[name] = n;
    } else if (continues) field.more.push(line);
    else fail(n, `expected one of these fields: ${section.fields.join(', ')}`);
    // An unindented block can hold anything, including headings and lines that look like fields.
    const opening = TEXT.has(field.name) && FENCE.exec(label ? field.first.trim() : line);
    if (opening) {
      const mark = opening[1] ?? opening[2];
      const end = new RegExp(`^(?: {0,3}|\\t)${mark[0]}{${mark.length},}[ \\t]*$`);
      const first = Boolean(label) || (!field.first.trim() && field.more.length === 1);
      fence = { mark, end, line: n, first, from: field.more.length };
    }
  }
  close();
  return answer;
}

const outdent = (line) => line.replace(/^(?: {1,2}|\t)/, '');

function value({ name, first, more, quoteEnd }, fail) {
  while (more.length && !more.at(-1).trim()) more.pop(); // blank lines before the next section
  // YAML habits: a lone | or > before a block, "" for nothing.
  const lines = !first.trim() || (more.length && /^[|>][+-]?$/.test(first.trim())) ? more : [first, ...more];
  const raw = lines.join('\n');
  const text = /^(?:""|'')$/.test(raw.trim()) ? '' : raw.trim();
  if (name === 'quote') return more.length === quoteEnd ? lines.slice(1, -1).join('\n') : text && raw.trimEnd();
  if (name === 'owner') {
    if (!/^(?:true|yes|false|no)?$/i.test(text)) fail(`owner must be true or false, not "${text}"`);
    return /^(?:true|yes)$/i.test(text);
  }
  if (name === 'line') { // A quote can cover a range. The check starts from the first line.
    if (!text) return 0;
    const range = /^(\d+)(?:\s*[-\u2013]\s*\d+)?$/.exec(text);
    if (!range) fail(`line must be a number or a range such as 4-6, not "${text}". Use 0 if unknown.`);
    return Number(range[1]);
  }
  if (name === 'confidence') {
    if (text && !(Number(text) >= 0 && Number(text) <= 1)) fail(`confidence must be a number from 0 to 1, not "${text}"`);
    return text ? Number(text) : null;
  }
  if (NAMES.has(name)) return text.toLowerCase();
  return TEXT.has(name) ? text : text.replace(/\s*\n\s*/g, ' ');
}

export function renderAnswer(answer, kind) {
  const form = FORMS[kind];
  const put = (from, fields) => fields.filter((name) => from[name] !== undefined && from[name] !== null).map((name) => {
    const text = String(from[name]);
    // Beside its label, a first line that opens a code block, is a marker or starts with a space would read differently.
    const beside = !/^(?:\s|`{3}|~{3}|[|>][+-]?[ \t]*\n)/.test(text);
    return `${name}:${beside && text ? ' ' : ''}${beside ? '' : '\n  '}${text.replace(/\n(?!\n|$)/g, '\n  ')}`;
  });
  const parts = [put(answer, form.top)];
  if (answer.request_check) parts.push(['## request_check', ...put(answer.request_check, form.request_check)]);
  for (const item of answer[form.list]) parts.push([`## ${item.id}`, ...put(item, form.issue)]);
  return parts.filter((part) => part.length).map((part) => part.join('\n')).join('\n\n');
}
