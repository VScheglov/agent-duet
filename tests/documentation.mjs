import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => fs.readFileSync(path.resolve(root, file), 'utf8');
const markdown = file => read(file).replace(/^ *```[^\n]*\n[^]*?^ *``` *$/gm, '');
const headings = file => [...markdown(file).matchAll(/^(#{1,6}) +(.+)$/gm)];

// GitHub keeps spaces as individual hyphens and numbers repeated heading IDs.
function anchors(file) {
  const ids = new Set();
  for (const [, , title] of headings(file)) {
    const base = title.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/<[^>]+>/g, '')
      .toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replaceAll(' ', '-');
    let id = base;
    for (let n = 1; ids.has(id); n++) id = `${base}-${n}`;
    ids.add(id);
  }
  return ids;
}

// Inventory from the last single-page reference, independent of the current split.
const reference = [
  'Installation details',
  'Requirements',
  'Supported platforms',
  'Installing',
  'Unattended sessions',
  'Usage',
  'How negotiation works',
  'Stop policy (`scripts/policy.mjs`)',
  'Build mode: the delegate writes, Claude reviews',
  'Audit mode',
  'Long turns, retries and parallel tasks',
  'Verification and integrity checks',
  'The `/difftwice` pane and safeguards',
  'Keeping the loop going',
  'Git write guard',
  'Context after compaction',
  'Pane commands',
  'Engine differences',
  'Choosing an agy model',
  'Choosing a Codex model',
  'Fast (Codex only)',
  'Language',
  'Security',
  'File layout',
  'Environment variables',
  'Upgrading from agent-duet',
  'Troubleshooting',
  'agy (tested with 1.5.10)',
  'Codex CLI pitfalls (0.159)',
  'Development',
  'Tests',
  'Disable or uninstall',
  'License',
];

export function documentation() {
  const security = 'https://github.com/VScheglov/difftwice/security/advisories/new';
  const config = read('.github/ISSUE_TEMPLATE/config.yml');
  assert.match(config, /^blank_issues_enabled: true\ncontact_links:\n  - name: .+\n    url: /);
  assert.ok(config.includes('    url: ' + security + '\n    about: '));
  const form = read('.github/ISSUE_TEMPLATE/problem.yml');
  assert.match(form, /^name: .+\ndescription: .+\nbody:\n/);
  const [, privacy, stage, reviewer, happened, expected, versions, doctor] = form.split(/^  - type: /m);
  assert.match(privacy, /^markdown\n[^]*Do not paste source code, session logs, prompts or account details\.[^]*security.*privately/);
  assert.ok(privacy.includes(security));
  const options = field => [...field.matchAll(/^        - (.+)$/gm)].map(m => m[1]);
  assert.deepEqual(options(stage), ['Installing', 'Demo', 'Doctor', 'Starting a review', 'During a review',
    'Committing after approval', 'A build or an audit', 'Something else']);
  assert.deepEqual(options(reviewer), ['Codex', 'agy', 'Both', 'None yet']);
  for (const field of [stage, reviewer, happened, expected, versions, doctor]) {
    assert.match(field, /^(dropdown|textarea)\n    id: \w+\n    attributes:\n      label: .+/);
    if (field !== doctor) assert.match(field, /\n    validations:\n      required: true\n$/);
  }
  assert.match(happened, /What happened/);
  assert.match(expected, /What did you expect/);
  assert.match(versions, /DiffTwice.*Claude Code.*reviewer's CLI.*operating system/);
  assert.match(doctor, /\/difftwice doctor \(optional\)/);
  assert.doesNotMatch(doctor, /required: true/);

  const skill = read('skills/run/SKILL.md');
  const runner = '"${CLAUDE_PLUGIN_ROOT}/scripts/difftwice.mjs"';
  assert.deepEqual(skill.match(/^allowed-tools:.+$/gm), [`allowed-tools: Bash(${runner} *) Bash(node ${runner} *)`]);
  const files = dir => fs.readdirSync(path.join(root, dir), { recursive: true })
    .filter(name => name.endsWith('.md')).map(name => path.join(dir, name));
  const docs = files('docs');
  assert.doesNotMatch(read('docs/verification.md'), /raises no warning/);
  for (const file of ['skills/run/SKILL.md', ...files('references'), ...docs]) {
    const text = read(file).replace(/^allowed-tools:.*$/m, '');
    assert.doesNotMatch(text, /node "[^"\n]*\/scripts\/difftwice\.mjs"|TWICE_JSON|"(?:responses|issues|owner)":/, file);
  }
  for (const suffix of ['', '.ru', '.zh-CN']) {
    const settings = /^```json\n([^]*?)\n```$/m.exec(read(`docs/security${suffix}.md`));
    assert.deepEqual(JSON.parse(settings[1]), { permissions: {
      allow: ['Bash("/Users/you/.claude/plugins/cache/difftwice/difftwice/*/scripts/difftwice.mjs" *)'],
    } });
  }
  const pages = new Set(['guide', 'pane', 'verification', 'engines', 'configuration', 'security', 'troubleshooting', 'development']);
  for (const file of docs) pages.add(file.slice('docs/'.length).replace(/(?:\.ru|\.zh-CN)?\.md$/, ''));
  const inventory = [];
  for (const page of pages) {
    const english = headings(`docs/${page}.md`);
    inventory.push(...english.map(h => h[2]));
    const levels = list => list.map(h => h[1]).filter(level => ['##', '###'].includes(level));
    for (const lang of ['ru', 'zh-CN']) {
      const file = `docs/${page}.${lang}.md`;
      assert.deepEqual(levels(headings(file)), levels(english), file);
    }
  }
  for (const title of reference) assert.equal(inventory.filter(t => t === title).length, 1, title);

  const readmes = ['README.md', 'README.ru.md', 'README.zh-CN.md'];
  // One minimum Claude Code: the manifest, the README before its install command, the requirements and CI.
  const oldest = /^>=(\d+\.\d+\.\d+)$/.exec(JSON.parse(read('.claude-plugin/plugin.json')).engines['claude-code'])[1];
  for (const file of readmes) assert.ok(read(file).split('/plugin install')[0].includes(`Claude Code ${oldest} `), file);
  for (const suffix of ['', '.ru', '.zh-CN']) assert.ok(read(`docs/configuration${suffix}.md`).includes(`\n- Claude Code ${oldest} `), suffix);
  assert.ok(read('.github/workflows/tests.yml').includes(`npm install -g @anthropic-ai/claude-code@${oldest}\n`));
  assert.ok(read('README.md').trim().split(/\s+/).length < 600);
  assert.deepEqual(headings('README.md').map(h => h[2]),
    ['Try it', 'Three ways to use it', 'Why you can trust the result', 'Learn more']);
  for (const file of readmes) {
    assert.deepEqual(headings(file).map(h => h[1]), ['##', '##', '##', '##'], file);
    const [intro, start, modes, trust, more] = read(file).split(/^## .+$/m);
    assert.match(modes, /Medium.*Low/);
    assert.match(start, /\/plugin install[^]*\/difftwice demo[^]*`1`.*`2`.*`\/difftwice`[^]*\/difftwice doctor[^]*\/difftwice:run code/);
    const animation = read(/src="(assets\/review[^"]*\.svg)"/.exec(intro)[1]);
    assert.match(animation, /exit 1<[^]*exit 0<[^]*\/difftwice demo</, file);
    assert.equal(animation.match(/<g class="scene /g).length, 3, file);
    assert.match(animation, /prefers-reduced-motion/, file);
    assert.match(intro, /\]\(docs\/guide[^)]*#/, 'the real build comes before the installation');
    const card = read(/src="(assets\/decision-card[^"]*\.svg)"/.exec(start)[1]);
    assert.match(card, /C3 · [^]*>1:<[^]*>2:<[^]*C1 · Claude[^]*C2 · Codex/);
    assert.doesNotMatch(card, /\/difftwice/);
    assert.deepEqual([...start.matchAll(/^```[^\n]*\n([^]*?)\n^```/gm)].map(([, block]) => block), [
      '/plugin install difftwice --marketplace VScheglov/difftwice',
      '/difftwice demo', '/difftwice doctor', '/difftwice:run code', '/difftwice:run code --engine agy', '/difftwice verify',
    ], file);
    assert.equal(modes.match(/\]\(docs\/guide[^)]*#/g)?.length, 3, file);
    assert.equal(trust.match(/^- /gm)?.length, 5, file);
    for (const page of pages) assert.ok(more.includes(`(docs/${page}${file.slice(6)})`), file);
  }

  // The counted fixes: the rows add up to the total, and the chart has one dot for each fix.
  for (const [suffix, chart] of [['', ''], ['.ru', '.ru'], ['.zh-CN', '.zh']]) {
    const rows = [...read(`docs/guide${suffix}.md`).matchAll(/^\|[^|]+\| \**(\d+)\** \| \**(\d+)\** \|$/gm)].map(row => [Number(row[1]), Number(row[2])]);
    const total = rows.pop();
    assert.deepEqual(total, [286, 93], suffix);
    assert.deepEqual([0, 1].map(i => rows.reduce((sum, row) => sum + row[i], 0)), total, suffix);
    const dots = name => read(`assets/fixes${chart}.svg`).split(`<circle class="${name}" `).length - 1;
    assert.deepEqual([dots('back') + dots('kept'), dots('back')], total, suffix);
  }

  for (const file of [...readmes, ...docs, ...files('references'), 'skills/run/SKILL.md', 'SECURITY.md', 'CHANGELOG.md']) {
    const links = /\]\(<?([^\s)>]+)|\b(?:src|href)=["']([^"']+)["']|^ *\[[^\]]+\]: +<?([^\s>]+)/gmi;
    for (const [, inline, html, definition] of markdown(file).matchAll(links)) {
      const url = inline ?? html ?? definition;
      if (/^(?:[a-z]+:|\/\/)/i.test(url)) continue;
      const [pathname, fragment] = url.split('#');
      const target = pathname ? path.join(path.dirname(file), decodeURIComponent(pathname.split('?')[0])) : file;
      const message = `${file} -> ${url}`;
      assert.ok(fs.statSync(path.join(root, target), { throwIfNoEntry: false })?.isFile(), message);
      if (fragment) assert.ok(anchors(target).has(decodeURIComponent(fragment)), message);
    }
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) documentation();
