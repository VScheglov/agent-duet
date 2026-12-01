#!/usr/bin/env node
// Regenerates the README images assets/duet-pane.svg, assets/duet-pane.ru.svg and assets/duet-pane.zh.svg.
//
// What is real: scripts/duet.mjs runs a three-round code review of a throwaway repository and keeps its
// ledger; hooks/register.tsx draws the /duet pane and the status band from that session, on the same
// stand-in for Claude Code's plugin runtime that tests/mod.mjs uses.
// What is staged: the delegate is assets/capture/demo-codex.mjs with scripted replies, and the round
// timings are set here, since a scripted round takes milliseconds.
//
//   ESBUILD="$(npm root -g)/esbuild" node assets/capture/pane.mjs
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const DUET = path.join(ROOT, 'scripts', 'duet.mjs');
const { boot, compile } = await import(path.join(ROOT, 'tests', 'mod-engine.mjs'));

const TEXT = {
  en: {
    file: 'duet-pane.svg',
    label: 'agent-duet: Codex reviews a diff, Claude answers each issue, and the one deadlock comes to you',
    steps: ['Codex reviews your diff', 'Claude fixes or disputes each issue', 'Deadlock? You decide in one click'],
    c1: ['parse_rows() crashes on an empty file', 'lines[0] raises IndexError when the upload is empty.', 'Return [] for an empty file and add a test.'],
    c2: ['dedupe() lowercases every column, not only the email', 'Names lose their case: "McDonald" is stored as "mcdonald".', 'Lowercase only the key used for matching.'],
    c3: ['No test covers a header that starts with a UTF-8 BOM', 'Excel exports start with a BOM, so the first column name never matches.', 'Add a BOM fixture.'],
    narration: 'The new parser handles the happy path. Next: the empty file, and what dedupe does to columns other than the email.',
    plan: ['Read the diff and the import spec', 'Run the test suite', 'Probe edge cases: empty file, BOM, mixed case', 'Write up issues with evidence'],
    summaries: ['The parser and dedupe work on the happy path; three gaps.', 'C1 and C3 are fixed. C2 stands.', 'C2 is still open after two exchanges.'],
    fixed1: 'parse_rows() now returns [] for an empty file; test_empty_file added.',
    fixed3: 'Decoding with utf-8-sig, plus test_bom_header.',
    dispute: ['The spec says emails match case-insensitively (docs/import.md §3), and test_dedupe_case passes.',
      'Storing normalized values keeps later joins reliable; the matching rule in the spec implies it.'],
    counter: ['The spec covers matching only. It does not say stored values are rewritten, and the export now shows "mcdonald".',
      'Rewriting stored names is a product decision the spec does not make, and no test says it is wanted.'],
    verified: ['Verified: an empty file returns [] and test_empty_file passes.', 'Verified: test_bom_header passes.'],
    changes: ['Guarded the empty file, added BOM handling and two tests.', 'No code change.'],
  },
  ru: {
    file: 'duet-pane.ru.svg',
    label: 'agent-duet: Codex ревьюит дифф, Claude отвечает на каждое замечание, а единственный тупик приходит к тебе',
    steps: ['Codex ревьюит твой дифф', 'Claude исправляет или спорит', 'Тупик? Решаешь в один клик'],
    c1: ['parse_rows() падает на пустом файле', 'lines[0] бросает IndexError, если загрузили пустой файл.', 'Возвращать [] для пустого файла и добавить тест.'],
    c2: ['dedupe() переводит в нижний регистр все колонки, а не только email', 'Имена теряют регистр: «McDonald» сохраняется как «mcdonald».', 'Приводить к нижнему регистру только ключ сравнения.'],
    c3: ['Нет теста на заголовок с UTF-8 BOM в начале', 'Excel пишет BOM в начало файла, и имя первой колонки не совпадает.', 'Добавить фикстуру с BOM.'],
    narration: 'Новый парсер справляется с обычным файлом. Дальше проверю пустой файл и что dedupe делает с остальными колонками.',
    plan: ['Прочитать дифф и спецификацию импорта', 'Запустить тесты', 'Проверить края: пустой файл, BOM, разный регистр', 'Описать замечания с доказательствами'],
    summaries: ['Парсер и dedupe работают на обычных данных; три пробела.', 'C1 и C3 исправлены. C2 остаётся.', 'C2 открыто после двух обменов.'],
    fixed1: 'parse_rows() теперь возвращает [] для пустого файла; добавлен test_empty_file.',
    fixed3: 'Чтение через utf-8-sig и тест test_bom_header.',
    dispute: ['По спецификации email сравниваются без учёта регистра (docs/import.md §3), test_dedupe_case проходит.',
      'Нормализованные значения нужны для надёжных соединений дальше; это следует из правила сравнения в спецификации.'],
    counter: ['Спецификация говорит только о сравнении. О перезаписи сохранённых значений там ничего нет, а в выгрузке теперь «mcdonald».',
      'Переписывать сохранённые имена — продуктовое решение, которого в спецификации нет, и ни один тест этого не требует.'],
    verified: ['Проверено: пустой файл возвращает [], test_empty_file проходит.', 'Проверено: test_bom_header проходит.'],
    changes: ['Защита от пустого файла, обработка BOM и два теста.', 'Код не менялся.'],
  },
  zh: {
    file: 'duet-pane.zh.svg',
    label: 'agent-duet：Codex 审查改动，Claude 逐条回应，唯一的僵局交给你裁决',
    steps: ['Codex 审查你的改动', 'Claude 逐条修复或提出异议', '僵局？由你一键裁决'],
    c1: ['parse_rows() 遇到空文件会崩溃', '上传空文件时 lines[0] 抛出 IndexError。', '空文件返回 []，并补充测试。'],
    c2: ['dedupe() 把所有列都转成小写，而不只是 email', '姓名丢失大小写：“McDonald”被存成“mcdonald”。', '只把用于匹配的键转成小写。'],
    c3: ['没有测试覆盖以 UTF-8 BOM 开头的表头', 'Excel 导出的文件以 BOM 开头，第一列的列名因此无法匹配。', '添加带 BOM 的测试数据。'],
    narration: '新的解析器能处理正常文件。接下来检查空文件，以及 dedupe 对 email 以外的列做了什么。',
    plan: ['阅读改动和导入规格', '运行测试', '检查边界情况：空文件、BOM、大小写混合', '附上证据写出问题'],
    summaries: ['解析器和 dedupe 在正常数据上可用；有三处缺口。', 'C1 和 C3 已修复，C2 仍然成立。', '两轮交换后 C2 仍未关闭。'],
    fixed1: 'parse_rows() 现在对空文件返回 []，并新增 test_empty_file。',
    fixed3: '改用 utf-8-sig 解码，并新增 test_bom_header。',
    dispute: ['规格规定 email 匹配不区分大小写（docs/import.md §3），test_dedupe_case 通过。',
      '保存规范化后的值能让后续关联更可靠，规格中的匹配规则已隐含这一点。'],
    counter: ['规格只谈匹配，没有说要改写保存的值，而导出结果里现在是“mcdonald”。',
      '改写保存的姓名是产品决策，规格没有做出这一决定，也没有测试要求这样做。'],
    verified: ['已验证：空文件返回 []，test_empty_file 通过。', '已验证：test_bom_header 通过。'],
    changes: ['增加空文件保护、BOM 处理和两个测试。', '代码没有改动。'],
  },
};

// ---------------------------------------------------------------- the demo session

const TEST = 'python -m pytest -q';
function demoScript(t, hold) {
  const issue = (id, status, severity, [title, body, recommendation], location, more = {}) => ({
    id, status, severity, title, body, recommendation, location, confidence: 0.9, reply: '',
    path: location.split(':')[0], line: Number(location.split(':')[1] ?? 0), quote: '', ...more,
  });
  const open = [
    issue('C1', 'open', 'high', t.c1, 'importer/parse_rows.py:2', { quote: '    header = lines[0].split(",")' }),
    issue('C2', 'open', 'medium', t.c2, 'importer/dedupe.py:4', { quote: '        seen[row["email"].lower()] = {k: v.lower() for k, v in row.items()}' }),
    issue('C3', 'open', 'low', t.c3, 'tests/test_importer.py'),
  ];
  const reply = (summary, issues) => ({
    verdict: 'revise', summary, issues, request_check: { status: 'no-brief', notes: 'No owner brief supplied.' },
    checks: [{ command: TEST, outcome: 'passed', note: '' }], gaps: [],
  });
  return [
    { narration: t.narration, plan: t.plan.map((text, i) => ({ text, completed: i === 0 })), holdOn: hold,
      commands: [{ command: 'git diff HEAD --stat' }, { command: TEST }], reply: reply(t.summaries[0], open),
      usage: { input_tokens: 182_000, output_tokens: 6_400 } },
    { commands: [{ command: TEST }], usage: { input_tokens: 96_000, output_tokens: 3_100 },
      reply: reply(t.summaries[1], [
        { ...open[0], status: 'resolved', reply: t.verified[0] },
        { ...open[1], reply: t.counter[0] },
        { ...open[2], status: 'resolved', reply: t.verified[1] },
      ]) },
    { commands: [{ command: TEST }], usage: { input_tokens: 41_000, output_tokens: 1_900 },
      reply: reply(t.summaries[2], [{ ...open[1], reply: t.counter[1] }]) },
  ];
}

async function until(test, what) {
  for (let i = 0; i < 400; i++) {
    if (test()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

// Runs the review and hands back a state home per captured moment.
async function demoSession(t, tmp) {
  const repo = path.join(tmp, 'acme', 'csv-import');
  const home = path.join(tmp, 'state');
  const hold = path.join(tmp, 'go');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:AGENT|CODEX)_DUET_/.test(key))),
    AGENT_DUET_ENGINE: 'codex', AGENT_DUET_HOME: home, AGENT_DUET_CODEX_BIN: path.join(HERE, 'demo-codex.mjs'),
    DEMO_CODEX_SCRIPT: path.join(tmp, 'script.json'), DEMO_CODEX_STATE: path.join(tmp, 'calls'),
    CODEX_HOME: path.join(tmp, 'codex-home'), CLAUDE_CODE_SESSION_ID: 'claude-me',
    GIT_AUTHOR_NAME: 'demo', GIT_AUTHOR_EMAIL: 'demo@example.invalid', GIT_COMMITTER_NAME: 'demo', GIT_COMMITTER_EMAIL: 'demo@example.invalid',
  };
  const run = (cmd, args, input = '') => {
    const r = spawnSync(cmd, args, { cwd: repo, env, input, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr || r.stdout}`);
    return r.stdout;
  };
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  write('importer/parse_rows.py', 'def parse_rows(lines):\n    return [line.split(",") for line in lines]\n');
  write('importer/dedupe.py', 'def dedupe(rows):\n    return list({tuple(r) for r in rows})\n');
  run('git', ['init', '-q', '-b', 'main']);
  run('git', ['add', '-A']);
  run('git', ['commit', '-q', '-m', 'init']);
  write('importer/parse_rows.py', 'def parse_rows(lines):\n    header = lines[0].split(",")\n    return [dict(zip(header, line.split(","))) for line in lines[1:]]\n');
  write('importer/dedupe.py', 'def dedupe(rows):\n    seen = {}\n    for row in rows:\n        seen[row["email"].lower()] = {k: v.lower() for k, v in row.items()}\n    return list(seen.values())\n');
  write('tests/test_importer.py', 'def test_parse():\n    assert True\n');
  fs.writeFileSync(env.DEMO_CODEX_SCRIPT, JSON.stringify(demoScript(t, hold)));

  const frames = [];
  const keep = (name, edit) => {
    const copy = path.join(tmp, `home-${name}`);
    fs.cpSync(home, copy, { recursive: true });
    const id = fs.readdirSync(copy).find((d) => fs.existsSync(path.join(copy, d, 'state.json')));
    const file = path.join(copy, id, 'state.json');
    const st = JSON.parse(fs.readFileSync(file, 'utf8'));
    edit(st);
    fs.writeFileSync(file, JSON.stringify({ ...st, updatedAt: new Date().toISOString() }));
    frames.push({ home: copy, repo });
  };
  // A scripted round takes milliseconds: give the rounds the length of real ones.
  const lasting = (st, seconds) => st.rounds.forEach((round, i) => {
    round.startedAt = new Date(Date.parse(round.finishedAt) - seconds[i] * 1000).toISOString();
  });

  // 1. Round 1 is running: the delegate holds in the middle of its test run.
  const first = spawn(process.execPath, [DUET, 'start', '--kind', 'code', '--model', 'gpt-6.2-sol', '--effort', 'high'], { cwd: repo, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let complaint = '';
  first.stderr.on('data', (chunk) => { complaint += chunk; });
  const done = new Promise((resolve) => first.on('exit', resolve));
  void done.then((code) => { if (code) console.error(`the runner exited with ${code}: ${complaint.trim()}`); });
  const events = () => fs.readdirSync(home).map((d) => path.join(home, d, 'round-1.events.jsonl')).find((f) => fs.existsSync(f));
  await until(() => fs.existsSync(home) && events() && fs.readFileSync(events(), 'utf8').includes('pytest'), 'the delegate to start its tests');
  keep('running', (st) => { st.pending.startedAt = new Date(Date.now() - 161_000).toISOString(); });
  frames.at(-1).live = { release: () => fs.writeFileSync(hold, ''), done };
  return {
    frames,
    async rest() {
      // 2. Round 1 is over: three issues wait for Claude.
      if (await done !== 0) throw new Error('the first round failed');
      keep('issues', (st) => lasting(st, [372]));
      const id = fs.readdirSync(home).find((d) => fs.existsSync(path.join(home, d, 'state.json')));
      const reply = (changes, responses) => run(process.execPath, [DUET, 'reply', '--session', id, '--responses', '-'], JSON.stringify({ changes, responses }));
      reply(t.changes[0], [
        { id: 'C1', action: 'fixed', note: t.fixed1 },
        { id: 'C2', action: 'disputed', note: t.dispute[0] },
        { id: 'C3', action: 'fixed', note: t.fixed3 },
      ]);
      // 3. The delegate rejected the second dispute too: the deadlock goes to the owner.
      reply(t.changes[1], [{ id: 'C2', action: 'disputed', note: t.dispute[1] }]);
      keep('decision', (st) => lasting(st, [372, 220, 125]));
    },
  };
}

// ---------------------------------------------------------------- a drawn tree to rows of text

const WIDE = new Set([0x231A, 0x231B, 0x23E9, 0x23EA, 0x23EB, 0x23EC, 0x23F0, 0x23F3, 0x2705, 0x270A, 0x270B, 0x2728, 0x274C, 0x2753, 0x2757, 0x2B50, 0x2B55]);
function cells(text) {
  let n = 0;
  const chars = [...text];
  chars.forEach((ch, i) => {
    const cp = ch.codePointAt(0);
    if (cp === 0xFE0F || cp === 0x200D || (cp >= 0x300 && cp <= 0x36F)) return;
    const wide = cp >= 0x1F000 || WIDE.has(cp) || chars[i + 1] === '️'
      || (cp >= 0x2E80 && cp <= 0xA4CF) || (cp >= 0xAC00 && cp <= 0xD7A3) || (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0xFF00 && cp <= 0xFF60);
    n += wide ? 2 : 1;
  });
  return n;
}
const isCjk = (ch) => { const cp = ch.codePointAt(0); return (cp >= 0x2E80 && cp <= 0xA4CF) || (cp >= 0xFF00 && cp <= 0xFF60); };

// Styled runs to wrapped lines of segments: [{ col, text, w, ...style }].
function wrap(runs, width) {
  const atoms = [];
  for (const run of runs) {
    for (const part of run.text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { atoms.push({ ...run, text: part, space: true }); continue; }
      let word = '';
      for (const ch of part) {
        if (isCjk(ch)) {
          if (word) atoms.push({ ...run, text: word });
          atoms.push({ ...run, text: ch });
          word = '';
        } else word += ch;
      }
      if (word) atoms.push({ ...run, text: word });
    }
  }
  const lines = [[]];
  let used = 0;
  for (const atom of atoms) {
    const w = cells(atom.text);
    if (!atom.space && used + w > width && used > 0) {
      while (lines.at(-1).at(-1)?.space) lines.at(-1).pop();
      lines.push([]);
      used = 0;
    }
    if (atom.space && used === 0 && lines.length > 1) continue;
    lines.at(-1).push(atom);
    used += w;
  }
  return lines.map((line) => {
    const segs = [];
    let col = 0;
    for (const { text, space, ...style } of line) {
      const last = segs.at(-1);
      const same = last && last.color === style.color && last.dim === style.dim && last.bold === style.bold && last.code === style.code;
      if (same) { last.text += text; last.w += cells(text); } else segs.push({ col, text, w: cells(text), ...style });
      col += cells(text);
    }
    return segs;
  });
}

const widthOf = (lines) => Math.max(0, ...lines.map((line) => Math.max(0, ...line.map((s) => s.col + s.w))));
const shift = (line, by) => line.map((s) => ({ ...s, col: s.col + by }));
const isNode = (n) => n && typeof n === 'object' && n.type && n.type !== 'Below';

function layout(node, width) {
  if (node.type === 'Text') {
    const text = node.children.filter((c) => typeof c !== 'object').join('');
    const style = { color: node.props.color, dim: Boolean(node.props.dimColor), bold: Boolean(node.props.weight) };
    return text.split('\n').flatMap((line) => wrap([{ text: line, ...style }], width));
  }
  if (node.type === 'Markdown') {
    return String(node.props.text ?? '').split('\n').flatMap((line) => {
      const runs = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/).filter(Boolean).map((part) => (
        part.startsWith('`') ? { text: part.slice(1, -1), code: true }
          : part.startsWith('**') ? { text: part.slice(2, -2), bold: true } : { text: part }));
      return line.trim() ? wrap(runs, width) : [[]];
    });
  }
  if (node.type === 'Button') {
    const { label, plain, variant, dimColor } = node.props;
    if (plain) return [[{ col: 0, text: label, w: cells(label), dim: Boolean(dimColor), link: true }]];
    return [[{ col: 0, text: label, w: cells(label) + 4, button: variant ?? 'secondary' }]];
  }
  const kids = node.children.flat(Infinity).filter(isNode);
  const gap = node.props.gap ?? 0;
  if (node.props.flexDirection === 'column') {
    const out = [];
    for (const kid of kids) {
      const lines = layout(kid, width);
      if (!lines.length) continue;
      if (out.length) for (let i = 0; i < gap; i++) out.push([]);
      out.push(...lines);
    }
    return out;
  }
  // a row: children side by side, wrapping to a new row when asked to
  const rows = [[]];
  let x = 0;
  for (const kid of kids) {
    const fixed = kid.props?.width;
    let lines = layout(kid, fixed ?? Math.max(8, width - x));
    let w = fixed ?? widthOf(lines);
    if (node.props.flexWrap === 'wrap' && x > 0 && x + w > width) {
      rows.push([]);
      x = 0;
      lines = layout(kid, width);
      w = widthOf(lines);
    }
    if (!lines.length) continue;
    rows.at(-1).push({ x, lines });
    x += w + gap;
  }
  return rows.filter((row) => row.length).flatMap((row) => {
    const height = Math.max(...row.map((b) => b.lines.length));
    return Array.from({ length: height }, (_, i) => row.flatMap((b) => shift(b.lines[i] ?? [], b.x)));
  });
}

// ---------------------------------------------------------------- rows of text to SVG

const COLS = 100;
const CELL = 7.82;
const LINE = 20;
const PAD = 24;
const ROWS = 25;
const WIDTH = Math.round(PAD * 2 + COLS * CELL);
const INK = { fg: '#e6edf3', dim: '#8b949e', yellow: '#e3b341', cyan: '#56d4dd', green: '#3fb950', red: '#ff7b72', magenta: '#d2a8ff', blue: '#79c0ff' };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function drawLine(line, y) {
  return line.map((s) => {
    const x = (PAD + s.col * CELL).toFixed(1);
    if (s.button) {
      const primary = s.button === 'primary';
      const w = (s.w * CELL).toFixed(1);
      return `<rect x="${x}" y="${y - 14}" width="${w}" height="19" rx="5" fill="${primary ? '#1f6feb' : '#21262d'}" stroke="${primary ? '#388bfd' : '#3d444d'}"/>`
        + `<text x="${(PAD + (s.col + 2) * CELL).toFixed(1)}" y="${y}" fill="${primary ? '#ffffff' : INK.fg}"${primary ? ' font-weight="600"' : ''}>${esc(s.text)}</text>`;
    }
    const fill = s.code ? INK.cyan : INK[s.color] ?? (s.dim ? INK.dim : INK.fg);
    return `<text x="${x}" y="${y}" fill="${fill}"${s.bold ? ' font-weight="600"' : ''}${s.dim && s.color ? ' opacity=".8"' : ''}>${esc(s.text)}</text>`;
  }).join('');
}

function svg(t, shots) {
  const top = 44;                       // under the title bar
  const paneBottom = top + ROWS * LINE + 8;
  const bandY = paneBottom + 26;
  const windowBottom = bandY + 52;
  const stripY = windowBottom + 22;
  const height = stripY + 44;
  const seconds = 5;
  const total = shots.length * seconds;
  const chip = (text, i, active) => {
    const w = (WIDTH - PAD * 2 - 16 * (shots.length - 1)) / shots.length;
    const x = PAD + i * (w + 16);
    // readable on GitHub's light and dark pages alike: the strip sits outside the dark window
    return `<rect x="${x.toFixed(1)}" y="${stripY}" width="${w.toFixed(1)}" height="32" rx="16" fill="${active ? '#1f6feb' : 'none'}" stroke="${active ? '#1f6feb' : '#8b949e'}"${active ? '' : ' stroke-opacity=".55"'}/>`
      + `<text x="${(x + w / 2).toFixed(1)}" y="${stripY + 21}" text-anchor="middle" class="ui" fill="${active ? '#ffffff' : '#8b949e'}"${active ? ' font-weight="600"' : ''}>${i + 1} · ${esc(text)}</text>`;
  };
  const frames = shots.map((shot, n) => {
    const rows = shot.pane.slice(0, ROWS);
    if (shot.pane.length > ROWS) rows[ROWS - 1] = [{ col: 0, text: '…', w: 1, dim: true }];
    return `<g class="shot s${n + 1}">`
      + rows.map((line, i) => drawLine(line, top + 16 + i * LINE)).join('')
      + drawLine(shot.band[0] ?? [], bandY)
      + t.steps.map((text, i) => chip(text, i, i === n)).join('')
      + '</g>';
  });
  const share = 100 / shots.length;
  return `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}" role="img" aria-labelledby="t d" xml:space="preserve">
<title id="t">${esc(t.label)}</title>
<desc id="d">The /duet pane and the status band as the plugin's own code (hooks/register.tsx) draws them for a demo code review run by scripts/duet.mjs. The delegate's replies are scripted and the round timings are set by assets/capture/pane.mjs, which regenerates this file. ${shots.length} moments, ${seconds} seconds each.</desc>
<style>
text { font: 13px ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace; white-space: pre; }
text.ui { font: 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif; }
${shots.map((_, n) => {
    // No delays: every moment has its own keyframes over the whole loop, so a viewer that does not
    // animate SVG shows the last moment (the decision) instead of an empty window.
    const from = n * share, to = (n + 1) * share, last = n === shots.length - 1;
    const stops = n === 0
      ? `0% { opacity: 1; } ${(to - 1.5).toFixed(1)}% { opacity: 1; } ${to.toFixed(1)}% { opacity: 0; } 98.5% { opacity: 0; } 100% { opacity: 1; }`
      : `0% { opacity: 0; } ${(from - 1.5).toFixed(1)}% { opacity: 0; } ${from.toFixed(1)}% { opacity: 1; } ${(last ? 98.5 : to - 1.5).toFixed(1)}% { opacity: 1; } ${(last ? 100 : to).toFixed(1)}% { opacity: 0; }${last ? '' : ' 100% { opacity: 0; }'}`;
    return `.s${n + 1} { opacity: ${last ? 1 : 0}; animation: s${n + 1} ${total}s infinite; }\n@keyframes s${n + 1} { ${stops} }`;
  }).join('\n')}
@media (prefers-reduced-motion: reduce) { .shot { animation: none; } }
</style>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${windowBottom}" rx="10" fill="#0d1117" stroke="#30363d"/>
<path d="M0.5 32.5h${WIDTH - 1}" stroke="#21262d"/>
<circle cx="20" cy="16.5" r="5.5" fill="#ff5f57"/><circle cx="38" cy="16.5" r="5.5" fill="#febc2e"/><circle cx="56" cy="16.5" r="5.5" fill="#28c840"/>
<text x="${WIDTH / 2}" y="21" text-anchor="middle" class="ui" fill="#8b949e">Claude Code · /duet</text>
<path d="M0.5 ${paneBottom + 0.5}h${WIDTH - 1}" stroke="#21262d"/>
<rect x="${PAD - 8}" y="${bandY + 12}" width="${WIDTH - PAD * 2 + 16}" height="28" rx="7" fill="#161b22" stroke="#30363d"/>
<text x="${PAD + 4}" y="${bandY + 31}" fill="#8b949e">❯</text>
${frames.join('\n')}
</svg>
`;
}

// ---------------------------------------------------------------- main

async function capture(language) {
  const t = TEXT[language];
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-duet-capture-')));
  try {
    const compiled = compile(path.join(ROOT, 'hooks', 'register.tsx'), tmp);
    const session = await demoSession(t, tmp);
    const shots = [];
    const shoot = async ({ home, repo }) => {
      const E = await boot(compiled, { options: { language }, env: { HOME: os.homedir(), AGENT_DUET_HOME: home, CODEX_HOME: path.join(tmp, 'codex-home') }, cwd: repo, root: ROOT });
      const view = { surface: 'terminal', isFullscreen: true };
      shots.push({ pane: layout(await E.render('Pane', view), COLS), band: layout(await E.render('AbovePrompt', view), COLS) });
    };
    await shoot(session.frames[0]);          // while the runner and its delegate are alive
    session.frames[0].live.release();
    await session.rest();
    await shoot(session.frames[1]);
    await shoot(session.frames[2]);
    fs.writeFileSync(path.join(ROOT, 'assets', t.file), svg(t, shots));
    // CAPTURE_STILLS=<folder>: one motionless file per moment, for checking the drawing by eye.
    if (process.env.CAPTURE_STILLS) {
      shots.forEach((_, n) => fs.writeFileSync(path.join(process.env.CAPTURE_STILLS, `${language}-${n + 1}.svg`),
        svg(t, shots).replace('</style>', `.shot { animation: none !important; opacity: 0 !important; } .shot.s${n + 1} { opacity: 1 !important; }\n</style>`)));
    }
    console.log(`${t.file}: ${shots.map((s) => `${s.pane.length} rows`).join(', ')}`);
    if (process.env.CAPTURE_DEBUG) {
      for (const s of shots) console.log([...s.pane, [], ...s.band].map((line) => line.map((x) => ' '.repeat(Math.max(0, x.col)) + x.text).join('|')).join('\n'), '\n=====');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

for (const language of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TEXT)) await capture(language);
process.exit(0);
