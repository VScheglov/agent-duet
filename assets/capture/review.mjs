#!/usr/bin/env node
// Regenerates the README animation: assets/review.svg, assets/review.ru.svg and assets/review.zh.svg.
//
// What is real: Git, the runner, the tests (every exit code comes from a run made here) and the pane. What is staged: what
// Claude and Codex say (Codex reads its replies from a script through assets/capture/demo-codex.mjs), the captions and the
// pointer. The last scene is the decision from /difftwice demo. The pane is cut to the lines each moment is about.
// Dates are fixed, so an unchanged plugin draws the same files again.
//
//   ESBUILD="$(npm root -g)/esbuild" node assets/capture/review.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CELL, INK, esc, layout, place, px } from './pane.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const TWICE = path.join(ROOT, 'scripts', 'difftwice.mjs');
const { boot, compile, lines, nodes } = await import(path.join(ROOT, 'tests', 'mod-engine.mjs'));

const TEXT = {
  en: {
    file: 'review.svg', lang: 'en', columns: 46, headline: 35,
    title: 'An empty file adds a blank contact',
    first: 'An empty file adds no contacts now.',
    still: 'A file with only a header still adds a blank contact.',
    second: 'Any file without rows adds no contacts now.',
    holds: 'Neither file adds a contact.',
    name: 'DiffTwice in Claude Code',
    about: 'Claude fixes the empty file. Codex runs the test and sends the fix back: a file with only a header still adds a blank contact. The second fix passes the same test. When the two cannot agree, two buttons say what each choice does.',
    staged: 'Scripted agents · Real Git & tests',
    captions: {
      failed: ['Claude marked it fixed. ', 'Codex sent it back.'],
      passed: ['Claude tried again. ', 'The same test passed.'],
      decide: ['They can’t agree? ', 'You pick.'],
    },
    free: 'Try this one yourself. No tokens needed.',
  },
  ru: {
    file: 'review.ru.svg', lang: 'ru', columns: 51, headline: 34,
    title: 'Пустой файл добавляет пустой контакт',
    first: 'Пустой файл больше не добавляет контактов.',
    still: 'Файл с одним заголовком всё ещё добавляет пустой контакт.',
    second: 'Любой файл без строк больше не добавляет контактов.',
    holds: 'Оба файла больше не добавляют контактов.',
    name: 'DiffTwice в Claude Code',
    about: 'Claude исправил случай с пустым файлом. Codex запустил тест и вернул правку: файл с одним заголовком всё ещё добавляет пустой контакт. Вторая правка прошла тот же тест. Если они не договорились, на двух кнопках написано, к чему приведёт каждый вариант.',
    staged: 'Ответы заданы · Git и тесты настоящие',
    captions: {
      failed: ['Claude: «исправлено». ', 'Codex вернул правку.'],
      passed: ['Вторая попытка. ', 'Тот же тест прошёл.'],
      decide: ['Не договорились? ', 'Выбираешь ты.'],
    },
    free: 'Попробуй сам, токены не нужны.',
  },
  zh: {
    file: 'review.zh.svg', lang: 'zh-Hans', columns: 47, headline: 36,
    title: '空文件会新增一个空白联系人',
    first: '空文件现在不会新增联系人。',
    still: '只有表头的文件仍会新增一个空白联系人。',
    second: '没有数据行的文件现在都不会新增联系人。',
    holds: '两种文件都不会新增联系人。',
    name: 'Claude Code 中的 DiffTwice',
    about: 'Claude 修复了空文件的情况。Codex 运行测试后退回了修复：只有表头的文件仍会新增一个空白联系人。第二次修复通过了同一项测试。双方无法达成一致时，两个按钮会说明每种选择的结果。',
    staged: '对话为预设 · Git 操作和测试均真实执行',
    captions: {
      failed: ['Claude 说修好了。', 'Codex 退了回去。'],
      passed: ['Claude 再次修复。', '同一项测试通过了。'],
      decide: ['双方意见不一致？', '由你来选。'],
    },
    free: '自己试试，无需消耗 token。',
  },
};
export const LANGUAGES = Object.keys(TEXT);

const TEST = 'node test.cjs';
const SUITE = `const assert = require('node:assert');
const { load } = require('./import.cjs');
assert.equal(load('name\\nAnna').length, 1);
assert.deepEqual(load(''), [], 'an empty file adds no contacts');
assert.deepEqual(load('name\\n'), [], 'a header alone adds no contacts');
`;
const IMPORT = "const { parse } = require('./parse.cjs');\nexports.load = (text) => parse(text);\n";
const ROWS = "  const [head, ...rows] = text.trim().split('\\n');\n";
const BLANK = "return rows.length ? rows.map(contact(head)) : [contact(head)('')];";
const NAIVE = 'if (!text) return [];';                            // covers only the case Codex named
const CAUSE = 'return rows.map(contact(head));';
const parser = (body) => `const contact = (head) => (row) => ({ [head]: row });\nexports.parse = (text) => {\n${body}};\n`;
const VERSIONS = [parser(`${ROWS}  ${BLANK}\n`), parser(`  ${NAIVE}\n${ROWS}  ${BLANK}\n`), parser(`${ROWS}  ${CAUSE}\n`)];

function reviewer(t, exits) {
  const request = { status: 'no-brief', notes: 'No owner brief supplied.', require: '', accept: '' };
  const issue = {
    id: 'C1', status: 'open', severity: 'high', title: t.title, body: t.title, recommendation: t.second, confidence: 0.9,
    reply: '', choice: '', plain: '', location: 'parse.cjs:4', path: 'parse.cjs', line: 4, quote: BLANK,
  };
  const round = (n, verdict, issues, note) => ({
    commands: [{ command: TEST, exit_code: exits[n] }],
    usage: { input_tokens: 48_000 * (n + 1), cached_input_tokens: 30_000 * (n + 1), output_tokens: 2_100 * (n + 1) },
    reply: { verdict, summary: note, issues, request_check: request, gaps: [],
      checks: [{ command: TEST, outcome: exits[n] ? 'failed' : 'passed', issue: 'C1', note }] },
  });
  return [
    round(0, 'revise', [issue], t.title),
    round(1, 'revise', [{ ...issue, location: 'parse.cjs:5', line: 5, reply: t.still }], t.still),
    round(2, 'approve', [{ ...issue, status: 'resolved', reply: t.holds }], t.holds),
  ];
}

// Plays the review in a throwaway repository. Each scene carries the commands of that moment and the pane, cut to the
// lines the scene is about, so a drawing can lay it out at its own width.
export async function story(language, columns) {
  const t = TEXT[language];
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(HERE, '.session-')));
  try {
    const repo = path.join(tmp, 'acme', 'importer');
    const home = path.join(tmp, 'state');
    fs.mkdirSync(repo, { recursive: true });
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:(?:DIFFTWICE|AGENT_DUET|CODEX_DUET)_|GIT_|CLAUDE)/.test(key))),
      DIFFTWICE_ENGINE: 'codex', DIFFTWICE_HOME: home, DIFFTWICE_LANGUAGE: language,
      DIFFTWICE_CODEX_BIN: path.join(HERE, 'demo-codex.mjs'),
      DEMO_CODEX_SCRIPT: path.join(tmp, 'script.json'), DEMO_CODEX_STATE: path.join(tmp, 'calls'),
      CODEX_HOME: path.join(tmp, 'codex-home'), CLAUDE_CODE_SESSION_ID: 'claude-me',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'),
      GIT_AUTHOR_NAME: 'demo', GIT_AUTHOR_EMAIL: 'demo@example.invalid', GIT_AUTHOR_DATE: '2026-12-27T12:00:00Z',
      GIT_COMMITTER_NAME: 'demo', GIT_COMMITTER_EMAIL: 'demo@example.invalid', GIT_COMMITTER_DATE: '2026-12-27T12:00:00Z',
    };
    const attempt = (cmd, args, input = '') => spawnSync(cmd, args, { cwd: repo, env, input, encoding: 'utf8' });
    const run = (cmd, args, input) => {
      const r = attempt(cmd, args, input);
      if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr || r.stdout}`);
      return r.stdout;
    };
    const write = (file, text) => fs.writeFileSync(path.join(repo, file), text);
    const expect = (ok, what) => { if (!ok) throw new Error(`${t.file}: ${what}`); };

    write('test.cjs', SUITE);
    run('git', ['init', '-q', '-b', 'main']);
    run('git', ['add', '-A']);
    run('git', ['commit', '-qm', 'Test the import']);
    write('import.cjs', IMPORT);
    const exits = VERSIONS.map((code) => { write('parse.cjs', code); return attempt('node', ['test.cjs']).status; });
    expect(exits.join() === '1,1,0', `the tests exited with ${exits}`);
    fs.writeFileSync(env.DEMO_CODEX_SCRIPT, JSON.stringify(reviewer(t, exits)));

    const compiled = compile(path.join(ROOT, 'hooks', 'register.tsx'), tmp);
    const engine = () => boot(compiled, {
      options: { language }, cwd: repo, root: ROOT, env: { HOME: tmp, DIFFTWICE_HOME: home, CODEX_HOME: env.CODEX_HOME },
    });
    const view = { surface: 'desktop', isFullscreen: true, bodyColumns: columns, placement: 'dock' };
    const cut = async (E, wanted) => {
      await E.tick();
      const pane = await E.render('Pane', view);
      const parts = nodes(pane).filter((n) => wanted.test(n.props.key ?? ''));
      expect(parts.length, `the pane has no ${wanted}`);
      return { ...pane, children: [pane.children.find((n) => n?.type), ...parts] };
    };
    const closed = new Set(['resolved', 'закрыто', '已解决']);        // the check mark already says it
    const issue = async (E) => {
      const pane = await E.render('Pane', view);
      await E.press(pane, nodes(pane).find((n) => n.type === 'Button' && /^fold-.*:C1$/.test(n.props.key)).props.key);
      const open = await cut(E, /^issue-C1$/);
      for (const n of nodes(open)) n.children = n.children.filter((c) => !closed.has(lines(c ?? {}).join()));
      return open;
    };
    const session = () => fs.readdirSync(home).find((d) => fs.existsSync(path.join(home, d, 'state.json')));
    const answer = (n, note) => {
      write('parse.cjs', VERSIONS[n]);
      run(process.execPath, [TWICE, 'reply', '--session', session(), '--responses', '-'],
        JSON.stringify({ changes: note, responses: [{ id: 'C1', action: 'fixed', note }] }));
    };
    const claude = (code) => ({ who: 'Claude', command: `+ ${code}` });
    const codex = (exit) => ({ who: 'Codex', command: TEST, result: `exit ${exit}`, ok: exit === 0 });
    const prompt = (command) => ({ who: '❯', command });
    const scenes = [];
    const scene = (name, terminal, pane, more) => scenes.push({ caption: t.captions[name], terminal, pane, ...more });

    write('parse.cjs', VERSIONS[0]);
    run(process.execPath, [TWICE, 'start', '--kind', 'code']);
    answer(1, t.first);
    scene('failed', [claude(NAIVE), codex(exits[1])], await issue(await engine()), { tone: 'error', mark: t.still });
    answer(2, t.second);
    const E = await engine();
    scene('passed', [claude(CAUSE), codex(exits[2])], await issue(E), { tone: 'success', mark: 'exit 0' });

    // The question, the title above it and the two buttons, as /difftwice demo shows them.
    await E.command('difftwice', 'demo');
    const demo = await E.render('Pane', view);
    const [title, question, buttons] = nodes(demo).find((n) => n.props.key === 'esc-C3').children.filter((n) => n?.type);
    expect(nodes(buttons).filter((n) => n.type === 'Button').length === 2, 'the demo has no two choices');
    scene('decide', [prompt('/difftwice demo')], { ...demo, children: [title, question, buttons] }, { press: 'demo-pick-claude-C3', note: t.free });
    return { ...t, scenes };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- the README animation

const MONO = "Menlo,Consolas,'Liberation Mono','DejaVu Sans Mono',monospace";
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,'PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif";
const BG = '#101926', FG = '#f2f6fc', MUTED = '#bdccdc';
const { error: RED, success: GREEN, suggestion: BLUE } = INK;
export const WHO = { Claude: INK.claude, Codex: INK.suggestion };
// When each moment starts, in seconds.
const RETRY = 4.4, DECIDE = 9, PICK = 11.4, END = 13.5;

const sans = ` font-family="${SANS}"`, bold = ' font-weight="600"';
const at = (x, y, svg) => place({ svg }, x, y);
const span = (words, fill) => `<tspan fill="${fill}">${esc(words)}</tspan>`;
const text = (x, y, size, fill, svg, more = '') => `<text x="${px(x)}" y="${y}" font-size="${size}" fill="${fill}"${more}>${svg}</text>`;
const box = (x, y, w, h, r, fill, more = '') => `<rect x="${px(x)}" y="${px(y)}" width="${px(w)}" height="${px(h)}" rx="${r}" fill="${fill}"${more}/>`;
const column = (node, children, props) => ({ ...node, props: { ...node.props, ...props }, children });

// Lays the pane out and puts a tinted strip behind the one line a scene is about. The words stay the pane's own.
export function marked(pane, width, text, color) {
  const has = (n) => n?.type === 'Text' && n.children.join('').includes(text);
  const line = text && nodes(pane).find(has);
  if (text && !line) throw new Error(`no line to mark: ${text}`);
  if (line?.props.color === 'subtle') line.props = { ...line.props, color: 'text' };
  const body = layout(pane, width);
  const seek = (part, x, y) => {
    for (const p of part.placements ?? []) {
      const found = p.node === line ? { x: x + p.x, y: y + p.y, ...p.part } : seek(p.part, x + p.x, y + p.y);
      if (found) return found;
    }
  };
  const at = line && seek(body, 0, 0);
  const strip = at ? place({ svg: `<rect width="${px(at.w + 12)}" height="${px(at.h)}" rx="4" fill="${color}" fill-opacity=".2"/>` }, at.x - 6, at.y + .5) : '';
  return { ...body, svg: strip + body.svg };
}

// The same issue in both rounds: first Codex's counterexample, then the failed run and the one that passed.
function issueView({ pane, terminal }, passed) {
  const [header, issue] = pane.children;
  assert.equal(issue.props.key, 'issue-C1');
  const [title, answers] = issue.children;
  const row = (key) => {
    const found = answers.children.find((n) => n?.props?.key === key);
    assert.ok(found, `the issue has no ${key}`);
    return found;
  };
  let rows = [row('said-C1-0')];
  if (passed) {
    const run = row('failure-C1-0').children.find((n) => n.children.includes(`${terminal[1].command} (exit 1)`));
    assert.ok(run, 'the failed run is missing');
    rows = [run, row('said-C1-1')];
  }
  return column(pane, [header, column(issue, [title, column(answers, rows, { gap: 'xs' })], { gap: 'xs' })], { gap: 'sm' });
}

// Fits pane rows into the window. The pointer is placed by the button's measured size.
function panel(pane, columns, mark, color, { press = '', minHeight = 0 } = {}) {
  const width = columns * CELL;
  const body = marked(column(pane, pane.children, { width: columns }), width, mark, color);
  const height = Math.max(body.h, minHeight), scale = Math.min(748 / width, 269 / height);
  let svg = body.svg.replaceAll(INK.subtle, '#a2b3c6').replaceAll(INK.inactive, '#c2cfdd')
    .replace(/exit [01]/g, (code) => span(code, code === 'exit 1' ? RED : GREEN))
    .replace('>Codex:', `>${span('Codex', BLUE)}:`);
  if (press) {
    // The button can sit inside a row, so look for it at any depth.
    const seek = (part, x, y) => {
      for (const p of part.placements ?? []) {
        const found = p.node?.props?.key === press ? { x: x + p.x, y: y + p.y, ...p.part } : seek(p.part, x + p.x, y + p.y);
        if (found) return found;
      }
    };
    const button = seek(body, 0, 0);
    assert.ok(button, `no button ${press}`);
    const { x, y, w, h } = button;
    svg += at(x, y, box(-1, -1, w + 2, h + 2, 6, 'none', ` class="hover" opacity="0" stroke="${BLUE}" stroke-width="1.3"`)
      + at(w * .72, h * .7, `<path class="pointer" opacity="0" d="M0 0 1.8 22 7.3 17.4 11.6 26 16.8 23.3 12.4 15 20.5 14.6Z" fill="#ffffff" stroke="#0a1018" stroke-linejoin="round" stroke-width="1.3"/><circle class="click" opacity="0" r="13" fill="none" stroke="${BLUE}" stroke-width="1.5"/>`));
  }
  return at(46, 273 - height * scale / 2, `<g transform="scale(${scale.toFixed(4)})">${svg}</g>`);
}

// Collects the CSS. Every rule covers the whole loop, so nothing drifts apart.
function timeline() {
  const rules = [];
  const key = (second, props) => `${Number((100 * second / END).toFixed(4))}%{${props}}`;
  const animate = (name, ease, ...keys) => rules.push(`.${name}{animation:${name} ${END}s ${ease} infinite}@keyframes ${name}{${keys.join('')}}`);
  // Something seen from one second to another. The poster is what a viewer without motion sees.
  const show = (name, start, end, svg, poster = false) => {
    animate(name, 'step-end', start ? '0%{opacity:0}' : '', key(start, 'opacity:1'), key(end, `opacity:${Number(end === END)}`));
    return `<g class="${/^s\d$/.test(name) ? 'scene ' : ''}${name}" opacity="${Number(poster)}">${svg}</g>`;
  };
  // Types a command: a cover with a cursor slides off the finished line.
  const type = (name, x, y, size, words, start, stop) => {
    const w = px(words.length * size * .603), typed = `transform:translateX(${w}px)`;
    animate(name, `steps(${words.length},end)`, key(0, 'opacity:1;transform:translateX(0)'), key(start, 'opacity:1;transform:translateX(0)'),
      key(stop, `opacity:1;${typed}`), key(stop + .05, `opacity:0;${typed}`), '100%{opacity:0}');
    return text(x, y, size, FG, esc(words), ` textLength="${w}" lengthAdjust="spacingAndGlyphs"`)
      + `<g class="${name}" opacity="0">${box(x - 1, y - size, w + 4, size * 1.3, 0, BG)}${box(x, y - size * .79, size * .37, size * .89, 1, BLUE)}</g>`;
  };
  return { rules, key, animate, show, type };
}

function pointer({ animate, key }) {
  animate('pointer', 'ease-in-out', key(PICK - 1.3, 'opacity:0;transform:translate(75px,34px)'), key(PICK - 1.05, 'opacity:1;transform:translate(48px,22px)'),
    key(PICK - .25, 'opacity:1;transform:translate(0,0)'), key(PICK - .1, 'opacity:1;transform:scale(1)'), key(PICK, 'opacity:1;transform:scale(.82)'),
    key(PICK + .15, 'opacity:1;transform:scale(1)'), key(END, 'opacity:1;transform:scale(1)'));
  animate('hover', 'linear', key(PICK - .45, 'opacity:0'), key(PICK - .25, 'opacity:1'), key(END, 'opacity:1'));
  animate('click', 'ease-out', key(PICK - .08, 'opacity:0;transform:scale(.4)'), key(PICK + .04, 'opacity:1;transform:scale(.7)'), key(PICK + .4, 'opacity:0;transform:scale(1.6)'), key(END, 'opacity:0'));
}

const frame = ({ lang, staged }) => `${box(0, 0, 840, 560, 16, BG)}${box(22, 79, 796, 341, 16, '#0d1117')}`
  + '<path fill="#1a2431" d="M22 126V95a16 16 0 0 1 16-16h764a16 16 0 0 1 16 16v31Z"/><path d="M22 126H818" stroke="#314152"/>'
  + box(22, 79, 796, 341, 16, 'none', ' stroke="#3a4b60" stroke-width="1.4"')
  + ['#ff756b', '#ffca69', '#72d99e'].map((color, i) => `<circle cx="${46 + i * 19}" cy="102.5" r="6.3" fill="${color}"/>`).join('')
  + text(109, 110, 20, MUTED, `Claude Code · ${span('DiffTwice', FG)}`, sans + bold)
  + text(797, 110, lang === 'ru' ? 18 : 20, MUTED, esc(staged), `${sans} text-anchor="end" font-weight="500"`);

function progress({ animate, key }) {
  const stops = [0, RETRY, DECIDE, END], step = 790 / (stops.length - 1);
  const tracks = stops.slice(1).map((_, i) => box(i * step, 0, step - 7, 4.5, 2.25, '#35465b')).join('');
  animate('rail', 'linear', ...stops.map((second, i) => key(second, `transform:translateX(${px(step * i - 783)}px)`)));
  return `<defs><linearGradient id="tint"><stop stop-color="${WHO.Claude}"/><stop offset="1" stop-color="${WHO.Codex}"/></linearGradient><clipPath id="tracks">${tracks}</clipPath></defs>`
    + at(28.5, 535, `${tracks}<g clip-path="url(#tracks)">${box(0, 0, 783, 4.5, 0, 'url(#tint)', ` class="rail" transform="translate(${px(step * 2 - 783)})"`)}</g>`);
}

export function animation({ scenes, ...t }) {
  const [failed, passed, decide] = scenes;
  const time = timeline(), { show, type } = time;
  pointer(time);
  const heading = ([lead, result], color) =>
    text(29, 55, t.headline, FG, esc(lead) + span(result, color), `${sans} class="headline" font-weight="700" letter-spacing="-.45"`);

  // Under the window: who did what. The second fix and the command are typed.
  const actors = ({ terminal: [fix, test] }, again) => {
    const code = fix.command.slice(2), result = text(415, 506, 28, test.ok ? GREEN : RED, span('→  ', MUTED) + esc(test.result));
    return text(38, 461, 27, WHO.Claude, fix.who, bold) + text(161, 461, 28, GREEN, '+')
      + (again ? type('edit', 193, 461, 28, code, RETRY - .48, RETRY - .06) : text(193, 461, 28, FG, esc(code)))
      + text(38, 506, 27, WHO.Codex, test.who, bold) + text(161, 506, 28, FG, esc(test.command))
      + (again ? show('recheck', RETRY, DECIDE, result, true) : result);
  };
  const under = [
    show('failed', 0, RETRY - .48, actors(failed)),
    show('passed', RETRY - .48, DECIDE, actors(passed, true), true),
    show('decide', DECIDE, END, text(38, 461, 28, BLUE, '❯') + type('demo', 70, 461, 28, decide.terminal[0].command, DECIDE + .1, DECIDE + .8)
      + show('free', DECIDE + .9, END, text(38, 506, 26, MUTED, esc(decide.note), `${sans} font-weight="500"`))),
  ];

  // Both rounds keep C1 at the same height, even where a translated title wraps.
  const rounds = [issueView(failed), issueView(passed, true)];
  const minHeight = Math.max(...rounds.map((pane) => layout(pane, t.columns * CELL).h));
  const views = [
    show('s1', 0, RETRY, heading(failed.caption, RED) + panel(rounds[0], t.columns, failed.mark, RED, { minHeight })),
    show('s2', RETRY, DECIDE, heading(passed.caption, GREEN) + panel(rounds[1], t.columns, passed.mark, GREEN, { minHeight }), true),
    show('s3', DECIDE, END, heading(decide.caption, BLUE) + panel(column(decide.pane, decide.pane.children, { gap: 'sm' }), t.columns, null, null, { press: decide.press })),
  ];
  const rail = progress(time);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="560" viewBox="0 0 840 560" font-family="${MONO}" xml:lang="${t.lang}" role="img" aria-labelledby="title description" xml:space="preserve">`,
    `<title id="title">${esc(t.name)}</title>`,
    `<desc id="description">${esc([t.about, t.staged].join(' '))}</desc>`,
    '<style>text{white-space:pre}', ...time.rules,
    '@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>',
    frame(t), ...views, ...under, rail, '</svg>', '',
  ].join('\n');
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const language of process.argv.length > 2 ? process.argv.slice(2) : LANGUAGES) {
    const played = await story(language, TEXT[language].columns);
    fs.writeFileSync(path.join(HERE, '..', played.file), animation(played));
    console.log(played.file);
  }
  process.exit(0);
}
