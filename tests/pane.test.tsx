// The engine's kit validates the actual pane against each surface's element table. All runner
// files, preferences, processes and time in these scenarios belong to the in-memory fixture.
import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const STATE_ROOT = '/state/difftwice'
const ID = '20261018-171430-8f3a'
const STATE = JSON.stringify({
  "id": "20261018-171430-8f3a",
  "kind": "file",
  "cwd": "/work/csv-import",
  "owner": "someone-else",
  "subject": {
    "paths": [
      "importer/parse_rows.py",
      "importer/dedupe.py",
      "tests/test_importer_parse_rows.py"
    ]
  },
  "round": 1,
  "maxRounds": 10,
  "phase": "awaiting-author",
  "updatedAt": "2026-10-18T17:24:00.000Z",
  "codex": {
    "model": null,
    "effort": null
  },
  "rounds": [
    {
      "n": 1,
      "verdict": "revise",
      "startedAt": "2026-10-18T17:14:30.000Z",
      "finishedAt": "2026-10-18T17:24:21.000Z",
      "open": 5,
      "threadId": "thread-1",
      "usage": {
        "input_tokens": 1080000,
        "cached_input_tokens": 1000000,
        "output_tokens": 20000
      },
      "codexModel": {
        "model": "gpt-6.1-sol",
        "effort": "max",
        "fromConfig": [
          "model",
          "effort",
          "tier"
        ],
        "tier": "priority"
      }
    }
  ],
  "issues": {
    "C1": {
      "id": "C1",
      "severity": "high",
      "status": "open",
      "title": "Строка с теми же полями в другом порядке проходит проверку, хотя схема требует порядок колонок, и парсер засчитывает её как совпадение",
      "body": "The parser compares column sets, not the order the schema fixes; a reordered row passes.",
      "disputes": 0
    },
    "C2": {
      "id": "C2",
      "severity": "high",
      "status": "open",
      "title": "Непроверенная строка попадает в итоговый файл без повторного прогона validate",
      "body": "The output accepts a parsed row before validate ran over it.",
      "disputes": 1,
      "author": {
        "action": "disputed",
        "note": "validate runs in CI before merge; the importer never writes the output directly"
      }
    },
    "C3": {
      "id": "C3",
      "severity": "high",
      "status": "open",
      "title": "Новая схема проверяется со старой версией словаря колонок",
      "body": "The column dictionary is read once per run.",
      "disputes": 0
    },
    "C4": {
      "id": "C4",
      "severity": "high",
      "status": "open",
      "title": "Средняя доля ошибок по файлам скрывает регрессию отдельных файлов",
      "body": "Use per-file thresholds.",
      "disputes": 0
    },
    "C5": {
      "id": "C5",
      "severity": "medium",
      "status": "open",
      "title": "Фильтр пропускает ID колонок с пробелами по краям",
      "body": "Trim before matching.",
      "disputes": 0
    },
    "C6": {
      "id": "C6",
      "severity": "low",
      "status": "resolved",
      "title": "Опечатка в сообщении об ошибке",
      "body": "typo",
      "disputes": 0,
      "author": {
        "action": "fixed",
        "note": "fixed"
      }
    }
  }
})
const NOW = Date.parse('2026-10-18T17:30:00Z')
const SURFACES = ['terminal', 'desktop', 'mobile'] as const

async function paneOver($: Engine, on: On, surface: typeof SURFACES[number], files: Record<string, string>,
  { stored = {}, bodyColumns = 44, placement = 'dock', toasts, paneCalls, beforeRead, polls }: {
    stored?: Record<string, unknown>; bodyColumns?: number; placement?: 'dock' | 'inline' | 'widget'; toasts?: string[]; paneCalls?: string[]
    beforeRead?: (path: string) => Promise<void>
    polls?: { next?: () => Promise<void> } // lets a test wait for the pane's next read of the ledgers
  } = {}) {
  mock.env(on, { DIFFTWICE_HOME: STATE_ROOT, HOME: '/nonexistent' })
  mock.store(on, stored)
  const clock = mock.clock(on, { now: NOW })
  const at = (path: string) => path.startsWith(STATE_ROOT + '/') ? files[path.slice(STATE_ROOT.length + 1)] : undefined
  if (polls) polls.next = async () => { await clock.advance(2000) }
  const dirs = () => [...new Set(Object.keys(files).map((path) => path.slice(0, path.indexOf('/'))))]
  on('fs.list', ($, e) => {
    if (e.path === STATE_ROOT) return { value: dirs().map((name) => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })) }
    const prefix = e.path.slice(STATE_ROOT.length + 1) + '/'
    return { value: Object.keys(files).filter(name => name.startsWith(prefix)).map(name => ({
      name: name.slice(prefix.length), kind: 'file' as const, size: files[name]!.length, mtimeMs: NOW - 5000, isLink: false,
    })) }
  })
  on('fs.stat', ($, e) => {
    if (e.path.endsWith('/scripts/difftwice.mjs')) {
      return { value: { kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false, realPath: '/plugin/scripts/difftwice.mjs' } }
    }
    if (e.path === STATE_ROOT || e.path === `${STATE_ROOT}/.pane-languages` || dirs().some(dir => e.path === `${STATE_ROOT}/${dir}`)) {
      return { value: { kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false } }
    }
    const file = at(e.path)
    return file === undefined ? { deny: 'ENOENT' } : { value: { kind: 'file' as const, size: file.length, mtimeMs: NOW - 5000, isLink: false } }
  })
  on('fs.read', async ($, e) => {
    if (beforeRead) await beforeRead(e.path)
    const file = at(e.path)
    return file === undefined ? { deny: 'ENOENT' } : { value: file }
  })
  on('fs.write', ($, e) => {
    if (e.path.endsWith('/claude-usage.json')) files[e.path.slice(STATE_ROOT.length + 1)] = e.text
    return { value: undefined }
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('ui.open', () => {
    paneCalls?.push('open')
    return { value: { isPlaced: true as const } }
  })
  // With paneCalls the engine already holds the pane open, as after the round's own open.
  if (paneCalls) {
    on('ui.panes', () => {
      paneCalls.push('panes')
      return { value: [{ id: 'difftwice', title: 'Agent DiffTwice', isShown: true, isFocused: false, isPlaced: true }] }
    })
    on('ui.close', () => {
      paneCalls.push('close')
      return { value: undefined }
    })
  }
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', ($, e) => {
    toasts?.push(e.text)
    return { value: undefined }
  })
  on('session.id', () => ({ value: 'claude-me' }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work/csv-import', surface, isInteractive: true })
  await clock.advance(2000)
  return mountPane($, surface, bodyColumns, placement)
}

function mountPane($: Engine, surface: typeof SURFACES[number], bodyColumns: number, placement: 'dock' | 'inline' | 'widget') {
  return $.ui.mount({
    plugin: 'difftwice', surface, component: 'Pane', requestId: 'difftwice',
    props: { title: 'Agent DiffTwice', isFocused: false, bodyColumns, placement, scroll: { offset: 0, bodyRows: 60 }, view: {} },
    viewport: { columns: bodyColumns, rows: 60, isFullscreen: true },
  })
}

const LANGUAGES = ['ru', 'en', 'zh'] as const

test('the startup folder filters other windows even when the host cannot report a live cwd', { options: { language: 'en' } }, async ($, on) => {
  const state = { ...JSON.parse(STATE), cwd: '/work/csv-import-other' }
  const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: JSON.stringify(state) })
  expect(await ui.find({ type: 'Text', text: /Follow a review, build or audit here/ })).toBeDefined()
  expect(await ui.find({ key: 'issue-C1' })).toBeUndefined()
  await ui.unmount()
})

test('the host delivers usage for the turn that starts while Claude is the author', { options: { language: 'en' } }, async ($, on) => {
  const state = { ...JSON.parse(STATE), owner: 'claude-me' }
  const files: Record<string, string> = { [`${ID}/state.json`]: JSON.stringify(state) }
  const turn = { turnId: 'answer' }
  const counts = { input_tokens: 301, output_tokens: 18, cache_creation_input_tokens: 91, cache_read_input_tokens: 800 }
  const usage = { ...counts, model: 'test-model', ephemeral_5m_input_tokens: 91 }
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  const ui = await paneOver($, on, 'desktop', files)
  expect(await $.turn.start({ ...turn, text: 'Please review' })).toEqual(turn)
  expect(await $.turn.complete({
    ...turn, answer: 'All done', durationMs: 2000, isAborted: false, reason: 'answer', usage,
  })).toEqual({ text: 'All done' })
  expect(JSON.parse(files[`${ID}/claude-usage.json`]!)).toEqual({
    version: 1, rounds: { 1: { ...counts, turns: 1, incomplete: false } },
  })
  await ui.unmount()
})

for (const surface of SURFACES) {
  test(`the Pane button on ${surface} closes and reopens a pane the engine already holds`, { options: { language: 'en' } }, async ($, on) => {
    const paneCalls: string[] = []
    const state = { ...JSON.parse(STATE), owner: 'claude-me' }
    const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) }, { paneCalls })
    await ui.unmount()
    const band = await $.ui.mount({
      plugin: 'difftwice', surface, component: 'AbovePrompt',
      props: { bodyColumns: 44, hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 2,
        scroll: { offset: 0, bodyRows: 2 }, view: {} },
      viewport: { columns: 44, rows: 60, isFullscreen: true },
    })
    paneCalls.length = 0
    await band.press({ key: 'open-pane' })
    // An open id is only retitled, so the pane is closed first. An engine that never asks
    // for the panes has no panes(): there the plain open stays.
    expect(paneCalls).toEqual(paneCalls.includes('panes') ? ['panes', 'close', 'open'] : ['open'])
    await band.unmount()
  })
}
for (const surface of SURFACES) {
  test(`the end of a review can be hidden from the line above the prompt on ${surface}`, { options: { language: 'en' } }, async ($, on) => {
    const state = { ...JSON.parse(STATE), owner: 'claude-me', phase: 'done', issues: {}, decision: { action: 'done', reason: 'x', issues: [] } }
    const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
    await ui.unmount()
    const band = await $.ui.mount({
      plugin: 'difftwice', surface, component: 'AbovePrompt',
      props: { bodyColumns: 44, hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 2,
        scroll: { offset: 0, bodyRows: 2 }, view: {} },
      viewport: { columns: 44, rows: 60, isFullscreen: true },
    })
    expect(await band.find({ key: 'hide-end' })).toMatchObject({ props: { role: 'dismiss', label: surface === 'terminal' ? '✕' : 'Hide' } })
    await band.press({ key: 'hide-end' })
    expect(await band.find({ key: 'hide-end' })).toBeUndefined()
    expect(await band.find({ key: 'open-pane' })).toBeUndefined()
    await band.unmount()
  })
}
for (const [language, label, hide] of [['en', 'Dismiss', 'Hide'], ['ru', 'Убрать', 'Скрыть'], ['zh', '移除', '隐藏']] as const) {
  test(`a failed task with no live runner shows ${label}`, { options: { language } }, async ($, on) => {
    const state = { ...JSON.parse(STATE), owner: 'claude-me', phase: 'codex-failed', pending: { round: 2, error: 'Stopped' } }
    const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: JSON.stringify(state) })
    expect((await ui.find({ key: 'dismiss' }))?.props.label).toBe(label)
    expect(await ui.find({ key: 'hide' })).toBeUndefined()
    expect(await ui.find({ key: 'failure' })).toMatchObject({ props: { borderStyle: 'round', borderColor: 'error' } })
    expect(await ui.find({ type: 'Text', text: 'Stopped' })).toMatchObject({ props: { wrap: 'wrap' } })
    await ui.unmount()
  })

  test(`${hide} removes the failed build from the pane`, { options: { language } }, async ($, on) => {
    const state = { ...JSON.parse(STATE), owner: 'claude-me', kind: 'build', phase: 'codex-failed',
      subject: { repo: '/work/csv-import', worktree: '/work/test-build', branch: 'test-build' },
      pending: { round: 2, error: 'Stopped' } }
    const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: JSON.stringify(state) })
    expect((await ui.find({ key: 'hide' }))?.props.label).toBe(hide)
    expect(await ui.find({ key: 'dismiss' })).toBeUndefined()
    await ui.press({ key: 'hide' })
    expect(await ui.find({ key: 'failure' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: '/difftwice:run code' })).toBeDefined()
    await ui.unmount()
  })
}

for (const [language, button, chip, hint] of [
  ['en', 'Compare with the approved version', 'Another version was committed', 'Ask Claude to commit it.'],
  ['ru', 'Сверить с одобренным', 'В коммите другая версия', 'Попроси Claude добавить её в коммит.'],
  ['zh', '与批准的版本比对', '提交的是另一个版本', '请让 Claude 提交它。'],
] as const) {
  for (const surface of SURFACES) {
    test(`a different commit at 44 columns without a live cwd (${language}, ${surface})`, { options: { language } }, async ($, on) => {
      const empty = { count: 0, paths: [] }
      const path = 'src/importer/文件/very-long-module-name-without-spaces.ts'
      const at = new Date(NOW - 1000).toISOString()
      const commit = { head: 'a'.repeat(40), at, single: true, same: 0, total: 1,
        other: empty, left: empty, outside: empty, stale: { count: 1, paths: [path] } }
      const state = { ...JSON.parse(STATE), owner: 'claude-me', kind: 'code', phase: 'done', issues: {},
        approval: { head: null, at, commit }, decision: { action: 'done', issues: [] } }
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
      expect(await ui.find({ key: 'verify' })).toMatchObject({ props: { label: button } })
      expect(await ui.find({ type: 'Text', text: ` ${chip} ` })).toMatchObject({ props: { backgroundColor: 'warning' } })
      const card = await ui.find({ key: 'needs-a-look' })
      expect(card?.text.replaceAll('\n', '')).toContain(path)
      expect(card?.text).toContain(hint)
      await ui.unmount()
    })
  }
}

for (const [language, actor, more, approval, limit, stopped] of [
  ['en', 'someone working', 'And 5 more', 'Approval does not cover', 'limit resets or you raise it', 'You stopped'],
  ['ru', 'кто здесь работал', 'И ещё 5', 'Одобрение не распространяется', 'лимит обновится или ты его поднимешь', 'Раунд остановлен по твоей команде'],
  ['zh', '在此目录工作的人', '另有 5 个文件', '批准范围不包括', '用量限额重置', '你已停止'],
] as const) {
  const turnChanges = [
    { path: 'src/long-name-that-wraps-in-a-narrow-pane.js', change: 'added' },
    { path: 'src/b.js', change: 'removed' }, { path: 'src/c.js', change: 'changed' },
    { path: 'src/d.js', change: 'changed' },
  ]
  for (const surface of SURFACES) {
    test(`latest review changes wrap after DONE at 32 columns (${language}, ${surface})`, { options: { language } }, async ($, on) => {
      const state = { ...JSON.parse(STATE), owner: 'claude-me', phase: 'done', round: 2,
        rounds: [{ n: 1, turnChanges: [{ path: 'old.txt', change: 'removed' }] },
          { n: 2, turnChanges, turnChangesTotal: 8 }, { kind: 'snapshot-recovery' }, { kind: 'post-approval' }] }
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) }, { bodyColumns: 32 })
      const warning = await ui.find({ key: 'needs-a-look' })
      for (const text of [actor, 'Codex', more, approval, ...turnChanges.slice(0, 3).map(c => c.path)]) {
        expect(warning?.text.replaceAll('\n', '')).toContain(text)
      }
      expect(warning?.text).not.toContain('src/d.js')
      expect(warning?.text).not.toContain('old.txt')
      for (const text of [actor, more, approval, 'src/long-name', 'src/b.js', 'src/c.js']) {
        expect(await ui.find({ type: 'Text', text: new RegExp(text) })).toMatchObject({ props: { wrap: 'wrap' } })
      }
      await ui.unmount()
    })
  }
  for (const [errorKind, hint] of [['signed-out', 'codex login'], ['usage-limit', limit], ['stopped', stopped]] as const) {
    test(`${language}: a failed ${errorKind} attempt shows its own changes and next step`, { options: { language } }, async ($, on) => {
      const state = { ...JSON.parse(STATE), owner: 'claude-me', phase: 'codex-failed',
        rounds: [{ n: 1, turnChanges: [{ path: 'previous.txt', change: 'added' }] }],
        pending: { round: 2, error: 'Test failure', errorKind, turnChanges },
        readOnlyViolations: [turnChanges[0]] }
      const ui = await paneOver($, on, 'mobile', { [`${ID}/state.json`]: JSON.stringify(state) }, { bodyColumns: 32 })
      const failure = await ui.find({ key: 'failure' })
      expect(failure?.text).toContain(hint)
      expect(failure?.text).toContain(turnChanges[0]!.path)
      const warning = await ui.find({ key: 'needs-a-look' })
      expect(warning?.text).toContain('src/d.js')
      expect(warning?.text).not.toContain(turnChanges[0]!.path)
      expect(warning?.text).not.toContain('previous.txt')
      expect(warning?.text).not.toContain(approval)
      await ui.unmount()
    })
  }
}

const loggedCheck = (command: string, exit_code: number, note = '') => ({
  command, outcome: exit_code ? 'failed' : 'passed', confirmation: 'confirmed', note,
  event: { command, exit_code, status: exit_code ? 'failed' : 'completed' },
})

test('executed receipt shows the outstanding failure and its exit code', { options: { language: 'en' } }, async ($, on) => {
  const state = { ...JSON.parse(STATE), owner: 'claude-me', phase: 'done',
    result: { by: 'reviewer', resolved: 0, withdrawn: 0, open: 6, sentBack: 0, ran: 3, passed: 1 },
    rounds: [{ n: 1, verification: { label: 'executed', gaps: [], checks: [
      loggedCheck('make lint', 7), loggedCheck('make lint', 0), loggedCheck('make test', 7),
    ] } }, { n: 2, kind: 'post-approval' }] }
  const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: JSON.stringify(state) })
  expect(await ui.find({ type: 'Text', text: 'Codex approved · 6 left open · 1 check passed' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /verification: executed/i })).toBeUndefined()
  expect(await ui.find({ key: 'needs-a-look' })).toMatchObject({ props: { borderStyle: 'round', borderColor: 'warning' } })
  expect(await ui.find({ key: 'check-0' })).toMatchObject({
    children: [{ type: 'Text', children: ['make test'] }, { type: 'Text', props: { dimColor: true }, children: ['failed (exit 7)'] }],
  })
  expect(await ui.find({ type: 'Text', text: /make lint/ })).toBeUndefined()
  await ui.unmount()
})

const TEXT = {
  ru: {
    failed: { code: 'Ревью окончено · упала 1 проверка', build: 'Сборка окончена · упала 1 проверка' },
    buildChecks: '▸ Раунд 1 · Разбирает Claude · Упала 1 проверка',
    unconfirmed: 'Журнал команд не подтверждает 18 проверок', more: 'Ещё 15',
    probes: '▸ Codex воспроизвёл проблемы: 12 проверок',
    probe: '▸ Codex воспроизвёл проблему: 1 проверка', unavailable: 'не удалось запустить команду', failure: 'упало',
    unconfirmedStatus: 'не подтверждено', pythonScript: 'запускает скрипт Python',
    title: JSON.parse(STATE).issues.C1.title as string,
    foreign: /ведёт другая сессия Claude\. Строка над вводом, уведомления и звук работают там/,
    disputed: /^Claude \(возразил\): validate runs in CI/,
    runsTests: '  · запускает тесты tests.test_importer_parse_rows',
    closed: 'Закрыто', fraction: /1 из 6/,
    turn: ' Ход Claude ', done: ' Готово ', decision: ' Нужно решение ',
  },
  en: {
    failed: { code: 'Review complete · 1 check failed', build: 'Build complete · 1 check failed' },
    buildChecks: '▸ Round 1 · Claude is reviewing · 1 check failed',
    unconfirmed: 'The command log does not confirm 18 checks', more: 'Show 15 more',
    probes: '▸ Codex reproduced bugs in 12 checks',
    probe: '▸ Codex reproduced a bug in 1 check', unavailable: 'command could not run', failure: 'failed',
    unconfirmedStatus: 'unconfirmed', pythonScript: 'runs a Python script',
    title: 'A row with the same fields in a different order passes validation even though the schema fixes the column order, and the parser counts it as a match',
    foreign: /^Another Claude session drives this review\./,
    disputed: /^Claude \(disputed\): validate runs in CI/,
    runsTests: '  · runs tests tests.test_importer_parse_rows',
    closed: 'Closed', fraction: /1 of 6/,
    turn: ' Claude’s turn ', done: ' Done ', decision: ' Decision needed ',
  },
  zh: {
    failed: { code: '审查完成 · 1 项检查失败', build: '开发完成 · 1 项检查失败' },
    buildChecks: '▸ 第 1 轮 · Claude 正在核查 · 1 项检查失败',
    unconfirmed: '命令日志未能确认 18 项检查', more: '再显示 15 项',
    probes: '▸ Codex 用 12 项检查复现了问题',
    probe: '▸ Codex 用 1 项检查复现了问题', unavailable: '无法运行命令', failure: '失败',
    unconfirmedStatus: '未确认', pythonScript: '运行 Python 脚本',
    title: '字段相同但顺序不同的数据行仍然通过验证，尽管架构要求固定的列顺序，解析器却将它视为匹配项，导致不符合规范的数据被接受',
    foreign: /^此审查由另一个 Claude 会话推进/,
    disputed: /^Claude \(有争议\): validate runs in CI/,
    runsTests: '  · 运行测试 tests.test_importer_parse_rows',
    closed: '已关闭', fraction: /1 \/ 6/,
    turn: ' 轮到 Claude ', done: ' 已完成 ', decision: ' 需要你决定 ',
  },
}

const SETTINGS = {
  en: {
    fold: 'Settings', on: 'On', off: 'Off', preview: '▶ Preview',
    rows: [
      ['band', 'Line above the prompt', 'Show the current task on one line above the input field.'],
      ['toasts', 'Notifications', 'Pop up when a round starts, you need to decide, a task finishes, or a turn fails.'],
      ['sound', 'Sound', 'Play a short sound when you need to decide, a task finishes, or a turn fails.'],
    ],
  },
  ru: {
    fold: 'Настройки', on: 'Вкл', off: 'Выкл', preview: '▶ Прослушать',
    rows: [
      ['band', 'Строка над вводом', 'Текущая задача одной строкой над полем ввода.'],
      ['toasts', 'Уведомления', 'Всплывают при событиях: раунд начался, нужно твоё решение, задача закончена, ход упал.'],
      ['sound', 'Звук', 'Короткий сигнал, когда нужно твоё решение, задача закончена или ход упал.'],
    ],
  },
  zh: {
    fold: '设置', on: '开启', off: '关闭', preview: '▶ 试听',
    rows: [
      ['band', '输入框上方状态行', '在输入框上方用一行显示当前任务。'],
      ['toasts', '通知', '新一轮开始、需要你决定、任务完成或本轮失败时弹出通知。'],
      ['sound', '声音', '需要你决定、任务完成或本轮失败时，播放一声简短的提示音。'],
    ],
  },
} as const

for (const hasNewPrefs of [false, true]) {
  test(`renamed pane imports legacy atom preferences through the real host; new prefs win: ${hasNewPrefs}`, { options: { language: 'en' } }, async ($, on) => {
    let legacyReads = 0
    on('state.get', async ($, e, next) => {
      if (e.plugin === 'agent-duet' && e.key === 'prefs') {
        legacyReads += 1
        return { value: { value: { band: false, toasts: false, score: false, sound: false }, version: 1 } }
      }
      return next(e)
    })
    const stored = hasNewPrefs ? { prefs: { band: true, toasts: true, score: true, sound: true } } : {}
    const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: STATE }, { stored })
    await ui.press({ key: 'settings' })
    expect(legacyReads).toBe(hasNewPrefs ? 0 : 1)
    expect((await ui.find({ key: 'pref-sound' }))?.props.label).toBe(hasNewPrefs ? 'On' : 'Off')
    await ui.unmount()
  })
}

for (const hasNewLanguage of [false, true]) {
  test(`renamed pane keeps the old language until the new plugin explicitly selects auto: ${hasNewLanguage}`, { options: { language: 'auto' } }, async ($, on) => {
    on('settings.read', () => ({ value: {
      pluginConfigs: {
        'codex-duet@skills-dir': { options: { language: 'ru' } },
        ...(hasNewLanguage ? { 'difftwice@inline': { options: { language: 'auto' } } } : {}),
      },
    } }))
    on('process.run', () => ({ value: { exitCode: 0, stdout: '("en-US")', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: STATE })
    expect(await ui.find({ type: 'Text', text: TEXT[hasNewLanguage ? 'en' : 'ru'].foreign })).toBeDefined()
    await ui.unmount()
  })
}

// GUI sessions may omit every POSIX locale variable; the default option then reads macOS preferences.
for (const [language, appleLanguages] of [
  ['ru', '(\n    "ru-RU",\n    "en-US"\n)\n'],
  ['zh', '(\n    zh-Hans-CN,\n    en-US\n)\n'],
] as const) {
  test(`the default pane uses ${language} from AppleLanguages when locale variables are absent`, async ($, on) => {
    const commands: string[][] = []
    on('process.run', ($, e) => {
      commands.push([...e.argv])
      return { value: { exitCode: 0, stdout: appleLanguages, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: STATE })
    expect(commands).toEqual([['defaults', 'read', '-g', 'AppleLanguages']])
    expect(await ui.find({ type: 'Text', text: TEXT[language].foreign })).toBeDefined()
    await ui.unmount()
  })
}

for (const language of LANGUAGES) {
  for (const surface of SURFACES) {
    test(`the ${language} pane on ${surface}: long titles drawn whole, an issue unfolds to both sides`, { options: { language } }, async ($, on) => {
      const state = JSON.parse(STATE)
      state.issues.C1.title = TEXT[language].title
      const usage = { version: 1, rounds: { 1: {
        input_tokens: 300, cache_creation_input_tokens: 600, output_tokens: 100, cache_read_input_tokens: 17000, turns: 2, incomplete: true,
      } } }
      const ui = await paneOver($, on, surface, {
        [`${ID}/state.json`]: JSON.stringify(state), [`${ID}/claude-usage.json`]: JSON.stringify(usage),
      })
      const title = await ui.find({ type: 'Text', text: TEXT[language].title })
      expect(title).toBeDefined()
      expect(title?.props.wrap).toBe('wrap')
      expect(title?.text.endsWith(TEXT[language].title)).toBe(true)
      if (language === 'ru') expect(await ui.find({ type: 'Text', text: /парсер засчитывает её как совпадение$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: TEXT[language].foreign })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: TEXT[language].turn })).toMatchObject({ props: { color: 'inverseText', backgroundColor: 'suggestion' } })
      expect(await ui.find({ key: 'fold-closed' })).toBeDefined()
      await ui.press({ key: `fold-${ID}:C2` })
      expect(await ui.find({ type: 'Text', text: TEXT[language].disputed })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: new RegExp(ID) })).toBeUndefined()
      await ui.press({ key: 'details' })
      expect(await ui.find({ type: 'Text', text: new RegExp(ID) })).toBeDefined()
      expect(await ui.find({ key: 'round-1' })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /Codex 100k \+ 1\.0M .* · Claude ≥1k \+ 17k / }))
        .toMatchObject({ props: { color: 'subtle', wrap: 'wrap' } })
      await ui.press({ key: 'settings' })
      expect(await ui.find({ key: 'pref-sound' })).toBeDefined()
      await ui.unmount()
    })
  }
}

const python = 'env -i /opt/homebrew/bin/python3 -B -S'
const pythonChecks = [
  loggedCheck(`${python} -m unittest -v tests.test_yt_task`, 0, 'Case 1 passed the unit tests'),
  ...Array.from({ length: 17 }, (_, i) => loggedCheck(
    `${python} -c 'from importer import validate\nassert validate(${i})'`, i < 5 ? 0 : 1,
    `Case ${i + 2} ${i < 5 ? 'passed validation' : 'reproduced the validation error'}`,
  )),
]

for (const language of LANGUAGES) {
  for (const surface of SURFACES) {
    test(`only explained and linked failures appear as reproduced bugs (${surface}, ${language})`, { options: { language } }, async ($, on) => {
      const labels = TEXT[language]
      const checks = [
        { ...loggedCheck('pytest -q', 127, 'pytest is not installed'), issue: '' },
        loggedCheck('npm test', 1, 'An unrelated test failed'),
        { ...loggedCheck('node repro.mjs', 1, 'Invalid input passed validation'), issue: 'C1' },
        { ...loggedCheck('make empty', 1), issue: 'C1' },
      ]
      const state = { ...JSON.parse(STATE), owner: 'claude-me',
        rounds: [{ n: 1, verdict: 'revise', verification: { label: 'partial', checks, gaps: ['Python tests did not run'] } }],
      }
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
      const warning = await ui.find({ key: 'needs-a-look' })
      expect(warning?.text).toContain(`${labels.unavailable}: pytest -q (exit 127)`)
      expect(warning?.text).toContain(`${labels.failure}: npm test (exit 1)`)
      expect((await ui.find({ key: 'check-2' }))?.text).toContain('make empty')
      expect((await ui.find({ key: 'check-2' }))?.text).toContain(`${labels.failure} (exit 1)`)
      expect(warning?.text).not.toContain('repro.mjs')
      expect((await ui.find({ key: 'fold-probes' }))?.props.label).toBe(labels.probe)
      await ui.press({ key: 'fold-probes' })
      expect((await ui.find({ key: 'probe-0' }))?.text).toMatch(/^C1 · Invalid input passed validation.*node repro\.mjs/s)
      expect(await ui.find({ key: 'probe-1' })).toBeUndefined()
      await ui.unmount()
    })

    for (const legacy of [true, false]) {
      test(`${legacy ? 'unconfirmed checks' : 'reviewer probes'} unfold into separate rows (${surface}, ${language})`, { options: { language } }, async ($, on) => {
        const checks = [
          loggedCheck('git diff --exit-code HEAD', 0, 'The tree is clean'),
          ...pythonChecks.map(check => legacy ? { ...check, confirmation: 'unconfirmed' }
            : { ...check, issue: check.outcome === 'failed' ? 'C1' : '' }),
          ...['integration', 'browser'].map(name => ({
            command: `npm run ${name}`, outcome: 'skipped', confirmation: 'skipped', note: `Missing ${name} credentials`,
          })),
        ]
        const state = {
          ...JSON.parse(STATE), owner: 'claude-me', kind: 'code', phase: 'awaiting-author', subject: { mode: 'diff' },
          issues: { C1: { id: 'C1', title: 'Unexpected validation error', severity: 'high', status: 'open' } },
          rounds: [{ n: 1, verdict: 'revise', verification: { label: 'partial', checks, gaps: [] } }],
        }
        const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
        const fold = { key: legacy ? 'fold-checks' : 'fold-probes' }
        const labels = TEXT[language]
        expect((await ui.find(fold))?.props.label).toBe(legacy ? labels.more : labels.probes)
        if (legacy) {
          expect((await ui.find({ key: 'needs-a-look' }))?.props.borderColor).toBe('warning')
          expect(await ui.find({ type: 'Text', text: labels.unconfirmed })).toMatchObject({ props: { color: 'warning', wrap: 'wrap' } })
          expect(await ui.find({ key: 'fold-probes' })).toBeUndefined()
        } else {
          expect(await ui.find({ key: 'needs-a-look' })).toBeUndefined()
          expect(await ui.find({ key: 'fold-checks' })).toBeUndefined()
        }
        const rows = legacy ? pythonChecks : pythonChecks.filter(check => check.outcome === 'failed')
        const notes = async () => (await ui.findAll({ type: 'Text', text: /^(C1 · )?Case \d+/ })).map(node => node.text)
        const lead = (row: typeof rows[number]) => legacy ? row.note : `C1 · ${row.note}`
        const preview = legacy ? rows.slice(0, 3).map(row => row.note) : []
        expect(await notes()).toEqual(preview)
        await ui.press(fold)
        expect(await notes()).toEqual(rows.map(lead))
        expect(await ui.findAll({ type: 'Text', text: /credentials/ })).toHaveLength(2)
        for (const [i, check] of rows.entries()) {
          const row = await ui.find({ key: `${legacy ? 'check' : 'probe'}-${i}` })
          const command = legacy && i === 0 ? check.command : labels.pythonScript
          const detail = `${legacy ? `${labels.unconfirmedStatus}: ` : ''}${command} (exit ${check.event.exit_code})`
          expect(row?.children).toMatchObject([
            { type: 'Text', props: { wrap: 'wrap' }, children: [lead(check)] },
            { type: 'Text', props: { wrap: 'wrap', dimColor: true }, children: [detail] },
          ])
        }
        if (!legacy) {
          for (const { props } of await ui.findAll({ type: 'Text' })) {
            expect(props.color).not.toBe('warning')
            expect(props.backgroundColor).not.toBe('warning')
          }
        }
        await ui.press(fold)
        expect(await notes()).toEqual(preview)
        await ui.unmount()
      })
    }

    for (const kind of ['code', 'build'] as const) {
      test(`${kind === 'build' ? 'Claude reviews a folded build failure' : 'a contradicted claim still warns during review'} (${surface}, ${language})`, { options: { language } }, async ($, on) => {
        const build = kind === 'build'
        const failure = loggedCheck('npm test', 1, build ? 'Unit tests failed' : 'Unit tests passed')
        const check = build ? failure : { ...failure, outcome: 'passed', confirmation: 'contradicted' }
        const state = {
          ...JSON.parse(STATE), owner: 'claude-me', kind, phase: build ? 'awaiting-review' : 'awaiting-author', issues: {},
          subject: build ? { repo: '/work/csv-import', branch: 'receipt', worktree: '/work/receipt' } : { mode: 'diff' },
          rounds: [{ n: 1, verification: { label: build ? 'executed' : 'static-analysis-only', checks: [check], gaps: [] } }],
        }
        const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
        if (build) {
          expect(await ui.find({ key: 'needs-a-look' })).toBeUndefined()
          expect(await ui.find({ key: 'check-0' })).toBeUndefined()
          expect(await ui.find({ key: 'fold-build-checks' })).toMatchObject({
            props: { label: TEXT[language].buildChecks, plain: true, dimColor: true },
          })
          await ui.press({ key: 'fold-build-checks' })
        } else {
          expect((await ui.find({ key: 'needs-a-look' }))?.text).toContain(check.note)
          expect(await ui.find({ key: 'fold-build-checks' })).toBeUndefined()
        }
        expect((await ui.find({ key: 'check-0' }))?.children).toMatchObject([
          { type: 'Text', children: [check.note] },
          { type: 'Text', props: { dimColor: true }, children: [expect.stringContaining('npm test (exit 1)')] },
        ])
        expect(await ui.find({ key: 'fold-probes' })).toBeUndefined()
        await ui.unmount()
      })

      test(`a frontend pass leaves a failed backend npm test visible after approval (${kind}, ${surface}, ${language})`, { options: { language } }, async ($, on) => {
        const command = 'npm test'
        const failure = loggedCheck(command, 1)
        failure.event.command = 'cd backend; npm test'
        const passed = loggedCheck(command, 0)
        passed.event.command = 'cd frontend; npm test'
        const round = { n: 1, verdict: 'approve', verification: { label: 'executed', checks: [failure, passed], gaps: [] } }
        const state = {
          ...JSON.parse(STATE), owner: 'claude-me', kind, phase: 'done', issues: {}, updatedAt: new Date(NOW).toISOString(),
          subject: kind === 'build' ? { repo: '/work/csv-import', branch: 'receipt', worktree: '/work/receipt' } : { mode: 'diff' },
          decision: { action: 'done', reason: 'Approved', issues: [] }, rounds: [round],
        }
        const retry = loggedCheck(command, 0)
        retry.event.command = failure.event.command
        const rerun = '20261018-171429-8f39'
        const earlier = '20261018-171428-8f38'
        const updatedAt = new Date(NOW - 60_000).toISOString()
        const toasts: string[] = []
        const ui = await paneOver($, on, surface, {
          [`${ID}/state.json`]: JSON.stringify(state),
          [`${rerun}/state.json`]: JSON.stringify({ ...state, id: rerun, updatedAt,
            rounds: [{ ...round, verification: { ...round.verification, checks: [failure, retry] } }] }),
          [`${earlier}/state.json`]: JSON.stringify({ ...state, id: earlier, updatedAt, round: 2,
            rounds: [round, { ...round, n: 2, verification: { label: 'static-analysis-only', checks: [], gaps: [] } }] }),
        }, { toasts })
        const warning = TEXT[language].failed[kind]
        expect(toasts).toEqual([expect.stringContaining(warning)])
        expect(toasts[0]).not.toMatch(/✅|✓/)
        const chip = (text: string) => ({ type: 'Text', text: new RegExp(`^ ${text.trim()} $`) } as const)
        expect(await ui.find(chip(warning))).toMatchObject({ props: { color: 'inverseText', backgroundColor: 'warning' } })
        const task = await ui.find({ key: `task-${ID}` })
        expect(task?.props.label).toContain(warning)
        expect(task?.props.label).not.toContain('✅')
        expect((await ui.find({ key: 'needs-a-look' }))?.text).toContain(command)
        expect((await ui.find({ key: 'check-0' }))?.text).toContain('(exit 1)')
        await ui.unmount()
        const widget = await mountPane($, surface, 44, 'widget')
        expect(await widget.find(chip(warning))).toMatchObject({ props: { backgroundColor: 'warning' } })
        expect(await widget.find({ type: 'Text', text: command })).toBeDefined()
        await widget.unmount()
        const band = await $.ui.mount({
          plugin: 'difftwice', surface, component: 'AbovePrompt',
          props: { bodyColumns: 44, hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 2,
            scroll: { offset: 0, bodyRows: 2 }, view: {} },
          viewport: { columns: 44, rows: 60, isFullscreen: true },
        })
        expect(await band.find({ type: 'Text', text: warning })).toMatchObject({ props: { color: 'warning' } })
        await band.unmount()
        const tasks = await mountPane($, surface, 44, 'dock')
        for (const id of [rerun, earlier]) {
          await tasks.press({ key: `task-${id}` })
          expect(await tasks.find(chip(TEXT[language].done))).toMatchObject({ props: { backgroundColor: 'success' } })
          expect(await tasks.find({ key: 'needs-a-look' })).toBeUndefined()
        }
        await tasks.unmount()
      })
    }

    test(`a completed ${language} build on ${surface} keeps the verification and gaps visible after post-approval`, { options: { language } }, async ($, on) => {
      const state = {
        ...JSON.parse(STATE), owner: 'claude-me', kind: 'build', phase: 'done', round: 2, issues: {},
        result: { by: 'reviewer', resolved: 0, withdrawn: 0, open: 0, sentBack: 0, ran: 0, passed: 0 },
        subject: { repo: '/work/csv-import', branch: 'receipt', worktree: '/work/receipt' },
        rounds: [
          { n: 1, verification: { label: 'static-analysis-only', checks: [
            { command: 'npm run integration', outcome: 'skipped', note: 'Missing credentials', confirmation: 'skipped' },
          ], gaps: ['Browser path not examined'] } },
          { n: 2, kind: 'post-approval', verdict: 'approve' },
        ],
      }
      const expected = {
        en: 'Claude approved · no issues found · no checks reported in the last round',
        ru: 'Claude одобрил · замечаний нет · в последнем раунде проверки не указаны',
        zh: 'Claude 已批准 · 没有发现问题 · 最后一轮未报告检查',
      }
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
      expect(await ui.find({ type: 'Text', text: TEXT[language].done })).toMatchObject({ props: { color: 'inverseText', backgroundColor: 'success' } })
      expect(await ui.find({ type: 'Text', text: expected[language] })).toBeDefined()
      for (const text of [/npm run integration — Missing credentials$/, /Browser path not examined$/]) {
        const note = await ui.find({ type: 'Text', text })
        expect(note).toBeDefined()
        expect(note?.props.dimColor || ['subtle', 'inactive'].includes(String(note?.props.color))).toBe(true)
      }
      expect(await ui.find({ key: 'needs-a-look' })).toBeUndefined()
      await ui.unmount()
    })
  }
}

// A turn that runs: Codex's words as markdown, its plan and commands, on every surface.
const RUNNING = JSON.stringify({ ...JSON.parse(STATE), phase: 'awaiting-codex', owner: 'claude-me', updatedAt: '2026-10-18T17:29:00.000Z',
  pending: { round: 2, startedAt: '2026-10-18T17:21:17.000Z' } })
const EVENTS = [
  { type: 'item.completed', item: { id: 'p', type: 'todo_list', items: [{ text: 'Проверить, что парсер не засчитывает пустой файл, когда словарь колонок ещё не прошёл validate', completed: true }, { text: 'dedupe', completed: false }] } },
  { type: 'item.started', item: { id: 'c1', type: 'command_execution', command: `/bin/zsh -lc '${python} -m unittest -v tests.test_importer_parse_rows'` } },
  { type: 'item.completed', item: { id: 'c1', type: 'command_execution', exit_code: 0 } },
  { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: '32 теста проходят.\n\nВ новых путях остались вопросы:\n- `dedupe` не учитывает регистр ключей\n- `parse_rows` может завершиться успешно с нулём строк' } },
].map((e) => JSON.stringify(e)).join('\n')

function runningPane($: Engine, on: On, surface: typeof SURFACES[number], events: string) {
  on('process.run', ($, e) => e.argv[0] === 'ps' && e.argv.at(-1) === '4242' ? { value: {
    exitCode: 0, stdout: `Mon Jan  1 00:00:00 2024 node /plugin/scripts/difftwice.mjs start`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false,
  } } : { deny: 'unexpected process' })
  return paneOver($, on, surface, {
    [`${ID}/state.json`]: RUNNING, [`${ID}/round-2.events.jsonl`]: events, [`${ID}/lock`]: '4242',
  })
}

for (const language of LANGUAGES) {
  for (const surface of SURFACES) {
    test(`an inline Python probe is named in Now and recent commands (${surface}, ${language})`, { options: { language } }, async ($, on) => {
      const command = `/bin/zsh -lc "${python} -u -I -X dev -W error -c 'from importer import validate\nassert validate(1)'"`
      const ui = await runningPane($, on, surface, JSON.stringify({
        type: 'item.started', item: { id: 'probe', type: 'command_execution', command },
      }))
      const description = TEXT[language].pythonScript
      expect(await ui.find({ type: 'Text', text: `  · ${description}` })).toBeDefined()
      // Some surfaces draw the current Progress value as a separate Text.
      const progress = await ui.find({ type: 'Progress' })
      if (progress) expect(progress.props.valueText).toBe(description)
      else expect(await ui.find({ type: 'Text', text: new RegExp(`^${description}$`) })).toBeDefined()
      await ui.unmount()
    })

    test(`a running ${language} turn on ${surface}: Codex's words as markdown, the plan wraps, commands named`, { options: { language } }, async ($, on) => {
      const ui = await runningPane($, on, surface, EVENTS)
      expect(await ui.find({ key: 'stop' })).toBeDefined()
      expect(await ui.find({ key: 'now' })).toMatchObject({ props: { borderStyle: 'round' } })
      // Mobile receives a normalized fraction. The other kit drawings expose the fraction as Text.
      if (surface === 'mobile') {
        const progress = (await ui.findAll({ type: 'Progress' })).map(({ props }) => props)
        expect(progress).toHaveLength(2)
        expect(progress[0]).toMatchObject({ value: undefined, valueText: { en: 'thinking…', ru: 'думает…', zh: '正在思考…' }[language] })
        expect(progress[1]).toMatchObject({ label: TEXT[language].closed, value: 1 / 6, valueText: expect.stringMatching(TEXT[language].fraction) })
      } else {
        expect(await ui.find({ type: 'Text', text: TEXT[language].fraction })).toBeDefined()
      }
      expect(await ui.find({ type: 'Markdown', text: /^Codex: 32 теста проходят\.\n\nВ новых путях остались вопросы:\n- `dedupe`/ })).toBeDefined()
      const plan = await ui.find({ type: 'Text', text: /словарь колонок ещё не прошёл validate$/ })
      expect(plan).toBeDefined()
      expect(plan?.props.wrap).toBe('wrap')
      expect(await ui.find({ type: 'Text', text: TEXT[language].runsTests })).toBeDefined()
      await ui.unmount()
    })
  }
}

const reviewState = JSON.parse(STATE)
const ESCALATED = { ...reviewState, owner: 'claude-me', phase: 'escalated',
  issues: { ...reviewState.issues, C1: { ...reviewState.issues.C1,
    author: { action: 'disputed', note: 'Order is immaterial for named columns.' } } },
  decision: { action: 'escalate', reason: 'Two rounds without agreement', issues: ['C2'] } }

const REQUEST_LABELS = {
  en: { require: 'Require the request', accept: 'Accept as is' },
  ru: { require: 'Выполнить требование', accept: 'Принять как есть' },
  zh: { require: '落实需求', accept: '接受现状' },
}

const LIMIT_LABELS = {
  en: {
    heading: 'Round limit reached', round: 'round 1 of 1', left: 'Decisions left: 1', counter: /^Decisions left:/,
    all: 'Decide every issue', hint: /needs one more round.*reply in your own words/,
    close: 'Send final decisions', allow: 'Send and allow round 2', require: 'allows round 2',
    closed: 'No further round allowed', allowed: 'Round 2 allowed',
    final: /final/i, without: 'without another round', extra: 'exactly one more round',
  },
  ru: {
    heading: 'Лимит раундов достигнут', round: 'раунд 1 из 1', left: 'Осталось решений: 1', counter: /^Осталось решений:/,
    all: 'по каждому замечанию', hint: /нужен ещё один раунд.*ответь своими словами/,
    close: 'Отправить окончательные решения', allow: 'Отправить и разрешить раунд 2', require: 'разрешает раунд 2',
    closed: 'Новый раунд не разрешён', allowed: 'Раунд 2 разрешён',
    final: /окончательн/i, without: 'без нового раунда', extra: 'ровно один дополнительный раунд',
  },
  zh: {
    heading: '已达到轮次上限', round: '第 1 轮，共 1 轮', left: '还需决定 1 项', counter: /^还需决定/,
    all: '请对每个问题作出决定', hint: /需要再进行一轮.*用自己的话回复/,
    close: '发送最终决定', allow: '发送并允许第 2 轮', require: '允许第 2 轮',
    closed: '未允许新一轮', allowed: '已允许第 2 轮',
    final: /最终/, without: '无需新一轮', extra: '仅允许再进行一轮',
  },
}

function expectRoundConsent(language: typeof LANGUAGES[number], allow: boolean, message: string | undefined, receipt?: string) {
  const labels = LIMIT_LABELS[language]
  if (allow) {
    expect(message).toContain(labels.extra)
    expect(message).toContain('--max-rounds 2')
    expect(receipt).toContain(labels.allowed)
  } else {
    expect(message).toMatch(labels.final)
    expect(message).toContain(labels.without)
    expect(message).not.toContain('--max-rounds')
    expect(receipt).toContain(labels.closed)
  }
}

const SIDE_LABELS = {
  en: { codex: 'Codex is right', claude: 'Claude is right', sent: 'Sent to Claude', hint: 'Or tell Claude in your own words' },
  ru: { codex: 'Прав Codex', claude: 'Прав Claude', sent: 'Отправлено Claude', hint: 'Или ответь Claude своими словами' },
  zh: { codex: 'Codex 是对的', claude: 'Claude 是对的', sent: '已发送给 Claude', hint: '也可以用自己的话告诉 Claude' },
}
const choices = (codex: string, claude: string) => ({ codex: { text: codex, round: 1 }, claude: { text: claude, round: 1 } })
const quoted = (language: string, text: string) => language === 'ru' ? `«${text}»` : `“${text}”`

for (const kind of ['code', 'build']) {
  for (const action of ['fixed', 'disputed']) {
    test(`${kind}: a 0.17.2 choice after a new ${action} answer on the same issue`, { options: { language: 'en' } }, async ($, on) => {
      const submissions: string[] = []
      const toasts: string[] = []
      on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
      const build = kind === 'build'
      const side = build ? 'codex' : 'claude'
      const other = build ? 'claude' : 'codex'
      const proposal = build ? 'Keep CSV only' : 'Lowercase every name'
      const alternative = build ? 'Add JSON' : 'Keep original names'
      const repeated = action === 'disputed'
      const note = repeated ? 'I still disagree.' : build ? 'Added JSON export.' : 'Changed the code to use title case.'
      const round = build ? 3 : 2
      const author = { action, note, round }
      const state = { ...ESCALATED, kind, round: 3,
        subject: build ? { repo: '/work/csv-import', branch: 'export', worktree: '/work/export' } : { mode: 'diff' },
        issues: { C2: { ...ESCALATED.issues.C2, title: 'Import format', author, codexReply: 'Still incomplete.',
          choices: { [side]: { text: proposal, round: repeated ? round : round - 1 }, [other]: { text: alternative, round: 3 } },
          history: [
            { by: other, round: 1, status: 'open', choice: alternative },
            { by: side, round: round - 1, action: 'disputed', choice: proposal },
            { by: other, round: 2, status: 'open', choice: alternative },
            { by: side, ...author, ...(repeated ? { choice: proposal } : {}) },
            { by: other, round: 3, status: 'open', choice: alternative },
          ],
        } },
      }
      const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: JSON.stringify(state) }, { bodyColumns: 100, toasts })
      if (!repeated) {
        const card = await ui.find({ key: 'continuation' })
        expect(card?.text).toContain('Continue the')
        expect(card?.text).not.toContain(note)
        expect(card?.text).not.toContain(proposal)
        expect(await ui.find({ key: `pick-${side}-C2` })).toBeUndefined()
        await ui.unmount()
        return
      }
      const card = (await ui.find({ key: 'esc-C2' }))?.text
      expect(card).toContain(note)
      for (const key of [side, other] as const) {
        const label = (await ui.find({ key: `pick-${key}-C2` }))?.props.label
        expect(label).toContain(key === side ? proposal : alternative)
      }
      await ui.press({ key: `pick-${side}-C2` })
      expect(submissions).toHaveLength(1)
      expect(submissions[0]).toContain(build ? 'status withdrawn, owner: true' : 'reply owner-decided')
      const receipt = (await ui.find({ key: 'esc-C2' }))?.text
      expect(receipt).toContain(SIDE_LABELS.en.sent)
      for (const text of [submissions[0], receipt, toasts.at(-1)]) {
        expect(text).toContain(proposal)
      }
      await ui.unmount()
    })
  }
}

for (const batch of [false, true]) {
  test(`switching tasks during a ${batch ? 'send button' : 'single issue'} click cancels the old decision`, { options: { language: 'en' } }, async ($, on) => {
    const submissions: string[] = []
    on('prompt.submit', ($, e) => { submissions.push(e.text); return { text: e.text } })
    const other = '20261018-171431-8f3b'
    const state = (id: string, title: string) => JSON.stringify({
      ...ESCALATED, id, maxRounds: batch ? 1 : 2,
      issues: { C1: { ...ESCALATED.issues.C1, title } },
      decision: { ...ESCALATED.decision, cause: 'parked', issues: ['C1'] },
    })
    let switchTask: (() => Promise<void>) | undefined
    const ui = await paneOver($, on, 'desktop', {
      [`${ID}/state.json`]: state(ID, 'Preserve names'), [`${other}/state.json`]: state(other, 'Preserve zones'),
    }, { beforeRead: async path => {
      if (!switchTask || path !== `${STATE_ROOT}/${ID}/state.json`) return
      const change = switchTask
      switchTask = undefined
      await change()
    } })
    await ui.press({ key: `task-${ID}` })
    const pick = { key: 'pick-codex-C1' }
    if (batch) await ui.press(pick)
    else expect((await ui.find(pick))?.props.hotkey).toBe('1')
    const send = batch ? { key: 'send-decisions' } : pick
    switchTask = async () => { await ui.press({ key: `task-${other}` }) }
    await ui.press(send)
    expect((await ui.find({ key: 'esc-C1' }))?.text).toContain('Preserve zones')
    expect(submissions).toHaveLength(0)
    if (batch) await ui.press(pick)
    await ui.press(send)
    expect(submissions).toHaveLength(1)
    expect(submissions[0]).toContain(`difftwice ${other}:`)
    await ui.unmount()
  })
}

for (const cause of ['parked', 'policy']) {
  for (const last of [true, false]) {
    test(`${cause} with ${last ? 'no round' : 'one round'} left uses the session budget`, { options: { language: 'en' } }, async ($, on) => {
      const submissions: string[] = []
      on('prompt.submit', ($, e) => { submissions.push(e.text); return { text: e.text } })
      const parked = cause === 'parked'
      const round = parked ? 2 : 3
      const state = { ...ESCALATED, round, maxRounds: last ? round : round + 1,
        issues: { C1: { ...ESCALATED.issues.C1, parked }, ...(!parked ? { C2: ESCALATED.issues.C2 } : {}) },
        decision: { ...ESCALATED.decision, cause, issues: ['C1'], reason: parked ? 'Deferred' : 'Deadlock' },
      }
      const ui = await paneOver($, on, 'terminal', { [`${ID}/state.json`]: JSON.stringify(state) })
      await ui.press({ key: parked ? 'pick-codex-C1' : 'pick-claude-C1' })
      if (last) {
        expect(submissions).toHaveLength(0)
        const send = { key: 'send-decisions' }
        expect((await ui.find(send))?.props.label).toBe(`Send and allow round ${round + 1}`)
        await ui.press(send)
      }
      expect(submissions).toHaveLength(1)
      expect(submissions[0]?.includes(`--max-rounds ${round + 1}`)).toBe(last)
      expect(submissions[0]).not.toContain('C2:')
      await ui.unmount()
    })
  }
}

test('a refused batch remains picked and can be sent again', { options: { language: 'en' } }, async ($, on) => {
  const attempts: string[] = []
  on('prompt.submit', ($, e) => {
    attempts.push(e.text)
    if (attempts.length === 1) return { drop: 'test refusal' }
    return { text: e.text }
  })
  const state = { ...ESCALATED, decision: { ...ESCALATED.decision, issues: ['C1', 'C2'] } }
  const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: JSON.stringify(state) })
  await ui.press({ key: 'pick-codex-C1' })
  await ui.press({ key: 'pick-claude-C2' })
  await ui.press({ key: 'send-decisions' })
  expect(attempts).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: /Sent to Claude:/ })).toBeUndefined()
  expect(await ui.find({ key: 'pick-codex-C1' })).toMatchObject({ props: { variant: 'primary' } })
  expect(await ui.find({ key: 'pick-claude-C2' })).toMatchObject({ props: { variant: 'primary' } })
  await ui.press({ key: 'send-decisions' })
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).toBe(attempts[0])
  expect(await ui.find({ type: 'Text', text: 'Sent to Claude: Codex is right' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Sent to Claude: Claude is right' })).toBeDefined()
  expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
  await ui.unmount()
})

test('a refused request decision can be sent again', { options: { language: 'ru' } }, async ($, on) => {
  const attempts: string[] = []
  on('prompt.submit', ($, event) => {
    attempts.push(event.text)
    return attempts.length === 1 ? { drop: 'First attempt refused' } : { text: event.text }
  })
  const state = { ...ESCALATED, round: 1, issues: {},
    decision: { action: 'escalate', cause: 'request-check', issues: [], requestCheckRounds: { reviewer: 1 } },
    rounds: [{ n: 1, request_check: { status: 'narrowed', notes: 'Export is missing.' } }],
  }
  const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: JSON.stringify(state) })
  await ui.press({ key: 'request-accept' })
  expect((await ui.find({ key: 'request-check' }))?.text).not.toContain('Отправлено Claude')
  expect(await ui.find({ key: 'request-require' })).toBeDefined()
  await ui.press({ key: 'request-accept' })
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).toBe(attempts[0])
  expect((await ui.find({ key: 'request-check' }))?.text).toContain('Отправлено Claude')
  expect(await ui.find({ key: 'request-accept' })).toBeUndefined()
  await ui.unmount()
})

for (const language of LANGUAGES) {
  for (const surface of SURFACES) {
    const sides = SIDE_LABELS[language]
    const limit = LIMIT_LABELS[language]
    for (const build of [false, true]) {
      test(`one continuation question on ${surface} in ${language}, build=${build}`, { options: { language } }, async ($, on) => {
        const submissions: string[] = []
        on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
        const plain = 'People lose their saved addresses.'
        const state = { ...ESCALATED, round: 4, kind: build ? 'build' : 'file',
          subject: build ? { repo: '/work/csv-import', branch: 'export', worktree: '/work/export' } : ESCALATED.subject,
          decision: { action: 'escalate', cause: 'stall', question: 'continue', issues: ['C1', 'C3'], stuck: ['C1'], reason: 'stall' },
          issues: { C1: { ...ESCALATED.issues.C1, plain, failedFixes: 3, author: { action: 'fixed', round: 4, note: 'src/address.js:12' } },
            C3: { ...ESCALATED.issues.C3, title: 'Request: Missing dates', author: { action: 'fixed', round: 4, note: 'Added.' } } },
          rounds: [1, 5, 5, 9].map((n, i) => ({ n: i + 1, verdict: 'revise', open: 2,
            startedAt: '2026-10-18T17:00:00Z', finishedAt: `2026-10-18T17:0${n}:00Z` })) }
        const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) }, { bodyColumns: 44 })
        const card = await ui.find({ key: 'continuation' })
        expect(card?.text).toContain(plain)
        expect(card?.text).toMatch(/Some fixes keep failing|Исправления не помогают|修复一直没有奏效/)
        expect(card?.text).toContain({ en: '3 fixes did not help', ru: '3 исправления не помогли', zh: '修复 3 次仍未解决' }[language])
        expect(card?.text).toContain('Missing dates')
        expect(card?.text).toMatch(/5 (minutes|мин|分钟)/)
        expect(card?.text).not.toMatch(/Request:|src\/address|—/)
        expect(await ui.find({ key: 'pick-claude-C1' })).toBeUndefined()
        expect(await ui.find({ key: 'more' })).toMatchObject({ props: { hotkey: '1' } })
        expect(await ui.find({ key: 'as-is' })).toMatchObject({ props: { hotkey: '2' } })
        await ui.press({ key: build ? 'as-is' : 'more' })
        expect(submissions).toHaveLength(1)
        expect(submissions[0]).toContain(build ? `review --session ${ID} --as-is` : `reply --session ${ID} --max-rounds 7`)
        expect((await ui.find({ key: 'continuation' }))?.text).toContain(sides.sent)
        expect(await ui.find({ key: 'more' })).toBeUndefined()
        expect(await ui.find({ key: 'as-is' })).toBeUndefined()
        await ui.unmount()
      })
    }
    const issues = { C1: ESCALATED.issues.C1, C2: { ...ESCALATED.issues.C2, severity: 'medium', parked: true } }
    const atLimit = { ...ESCALATED, maxRounds: 1, issues,
      decision: { action: 'escalate', cause: 'round-limit', issues: ['C1', 'C2'], reason: 'round limit 1 reached' } }
    for (const allow of [false, true]) {
      for (const kind of ['file', 'build']) {
        test(`last ${kind} round on ${surface} in ${language} requires open and parked picks before ${allow ? 'allowing round 2' : 'closing'}`, { options: { language } }, async ($, on) => {
          const submissions: string[] = []
          on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
          const build = kind === 'build'
          const state = { ...atLimit, kind, subject: build ? { repo: '/work/csv-import', branch: 'export' } : atLimit.subject }
          const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
          const warning = await ui.find({ type: 'Text', text: new RegExp(limit.heading) })
          expect(warning?.text).toContain(limit.round)
          expect(warning?.text).toContain(limit.all)
          const close = build ? 'codex' : 'claude'
          const change = build ? 'claude' : 'codex'
          await ui.press({ key: `pick-${close}-C1` })
          expect(await ui.find({ type: 'Text', text: limit.left })).toBeDefined()
          expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
          await ui.press({ key: `pick-${allow ? change : close}-C2` })
          expect(submissions).toHaveLength(0)
          expect(await ui.find({ key: 'send-decisions' })).toMatchObject({ props: { label: allow ? limit.allow : limit.close } })
          expect(await ui.find({ type: 'Text', text: limit.counter })).toBeUndefined()
          const hint = await ui.find({ type: 'Text', text: limit.hint })
          expect(hint?.props.dimColor).toBe(true)
          expect(hint?.text).toContain(build ? 'Codex' : 'Claude')
          await ui.press({ key: 'send-decisions' })
          expect(submissions).toHaveLength(1)
          expect(submissions[0]).toContain('C1:')
          expect(submissions[0]).toContain('C2:')
          const receipt = await ui.find({ type: 'Text', text: allow ? limit.allowed : limit.closed })
          expectRoundConsent(language, allow, submissions[0], receipt?.text)
          expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
          await ui.unmount()
        })
      }

      test(`request at the limit on ${surface} in ${language} shows what ${allow ? 'requiring' : 'accepting'} allows`, { options: { language } }, async ($, on) => {
        const submissions: string[] = []
        on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
        const state = { ...atLimit, issues: {},
          decision: { action: 'escalate', cause: 'request-check', issues: [], requestCheckRounds: { reviewer: 1 } },
          rounds: [{ n: 1, request_check: { status: 'narrowed', notes: 'Export is missing.' } }],
        }
        const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
        const request = await ui.find({ key: 'request-check' })
        expect(request?.text).toContain(limit.require)
        expect(request?.text).toContain(limit.without)
        const choice = allow ? 'require' : 'accept'
        await ui.press({ key: `request-${choice}` })
        expect(submissions).toHaveLength(1)
        expect(submissions[0]).toContain(REQUEST_LABELS[language][choice])
        expectRoundConsent(language, allow, submissions[0], (await ui.find({ key: 'request-check' }))?.text)
        await ui.unmount()
      })
    }

    test(`one issue at the limit on ${surface} in ${language} needs a separate send`, { options: { language } }, async ($, on) => {
      const submissions: string[] = []
      on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
      const state = { ...atLimit, issues: { C1: issues.C1 }, decision: { ...atLimit.decision, issues: ['C1'] } }
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
      await ui.press({ key: 'pick-codex-C1' })
      expect(submissions).toHaveLength(0)
      expect(await ui.find({ type: 'Text', text: limit.counter })).toBeUndefined()
      expect(await ui.find({ key: 'send-decisions' })).toMatchObject({ props: { label: limit.allow } })
      await ui.press({ key: 'pick-claude-C1' })
      expect(submissions).toHaveLength(0)
      expect(await ui.find({ key: 'send-decisions' })).toMatchObject({ props: { label: limit.close } })
      await ui.press({ key: 'send-decisions' })
      expect(submissions).toHaveLength(1)
      const receipt = await ui.find({ type: 'Text', text: limit.closed })
      expectRoundConsent(language, false, submissions[0], receipt?.text)
      await ui.unmount()
    })

    test(`a policy escalation with a round left on ${surface} in ${language} still accepts a partial set`, { options: { language } }, async ($, on) => {
      const submissions: string[] = []
      on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
      const state = { ...atLimit, maxRounds: 2, decision: { ...ESCALATED.decision, cause: 'policy', issues: ['C1', 'C2'] } }
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
      await ui.press({ key: 'pick-codex-C1' })
      await ui.press({ key: 'send-decisions' })
      expect(submissions).toHaveLength(1)
      expect(submissions[0]).toContain('C1:')
      expect(submissions[0]).not.toContain('C2:')
      expect(submissions[0]).not.toContain('--max-rounds')
      expect(await ui.find({ key: 'pick-claude-C2' })).toBeDefined()
      await ui.unmount()
    })

    for (const bodyColumns of [44, 80]) {
      test(`one disputed issue on ${surface} in ${language} at ${bodyColumns} columns offers two direct choices`, { options: { language } }, async ($, on) => {
        const submissions: string[] = []
        on('prompt.submit', ($, e) => { submissions.push(e.text); return { text: e.text } })
        const partial = { claude: { text: 'Keep CI validation', round: 1 } }
        const state = bodyColumns === 80 ? ESCALATED : {
          ...ESCALATED, issues: { C2: { ...ESCALATED.issues.C2, choices: partial } },
        }
        const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) }, { bodyColumns })
        const card = await ui.find({ key: 'esc-C2' })
        expect(card).toMatchObject({ props: { borderStyle: 'round', borderColor: 'warning' } })
        for (const position of [ESCALATED.issues.C2.body, ESCALATED.issues.C2.author.note]) expect(card?.text).toContain(position)
        const codex = await ui.find({ key: 'pick-codex-C2' })
        const claude = await ui.find({ key: 'pick-claude-C2' })
        expect(codex?.props.hotkey).toBe('1')
        expect(claude?.props.hotkey).toBe('2')
        if (bodyColumns === 44) {
          expect(codex?.props.label).toMatch(/Fix the issue|Исправить|修复问题/)
          expect(claude?.props.label).toContain(partial.claude.text)
        } else {
          expect(codex?.props.label).toBe(sides.codex)
          expect(claude?.props.label).toBe(sides.claude)
          expect(card?.text).toContain(sides.hint)
        }
        expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
        await ui.press({ key: 'pick-claude-C2' })
        expect(submissions).toHaveLength(1)
        expect(submissions[0]).toContain(ID)
        expect(submissions[0]).toContain('C2')
        expect(submissions[0]?.includes(partial.claude.text)).toBe(bodyColumns === 44)
        expect(await ui.find({ key: 'pick-claude-C2' })).toBeUndefined()
        expect(await ui.find({ key: 'pick-codex-C2' })).toBeUndefined()
        const outcome = await ui.find({ key: 'esc-C2' })
        expect(outcome?.text.toLowerCase()).toContain(String(claude?.props.label).toLowerCase())
        expect(outcome?.text).not.toContain(sides.hint)
        await ui.unmount()
      })
    }

    test(`one press sends the full outcome on ${surface} in ${language} even when the button is clipped`, { options: { language } }, async ($, on) => {
      const submissions: string[] = []
      on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
      const full = '**保留原始名称**'.repeat(5)
      const state = { ...ESCALATED, issues: {
        C2: { ...ESCALATED.issues.C2, disputes: 2, choices: choices('Validate now', full) },
      } }
      const bodyColumns = surface === 'terminal' ? 80 : 44
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) }, { bodyColumns })
      const codex = await ui.find({ key: 'pick-codex-C2' })
      expect(codex?.props.hotkey).toBe('1')
      expect(codex?.props.label).toContain('Codex')
      expect(codex?.props.label).toContain('Validate now')
      const claude = await ui.find({ key: 'pick-claude-C2' })
      expect(claude?.props.hotkey).toBe('2')
      expect(claude?.props.label).toContain('Claude')
      expect(claude?.props.label).toContain('…')
      expect((await ui.findAll({ type: 'Text' })).map(node => node.text).join('')).toContain(full)
      expect((await ui.find({ key: 'esc-C2' }))?.text).not.toContain(sides.hint)
      expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
      await ui.press({ key: 'pick-claude-C2' })
      expect(submissions).toHaveLength(1)
      expect(submissions[0]?.startsWith(`difftwice ${ID}:`)).toBe(true)
      expect(submissions[0]?.toLowerCase()).toContain(`C2: ${sides.claude}`.toLowerCase())
      expect(submissions[0]).toContain(quoted(language, full))
      expect(submissions[0]).not.toContain('Validate now')
      expect(await ui.find({ key: 'pick-codex-C2' })).toBeUndefined()
      expect(await ui.find({ key: 'pick-claude-C2' })).toBeUndefined()
      const receipt = (await ui.find({ key: 'esc-C2' }))?.text
      expect(receipt?.split(sides.sent)[1]?.replace(/\s/g, '')).toContain(full)
      expect(receipt).not.toContain(sides.hint)
      await ui.unmount()
    })

    test(`each outcome stays with its issue in a batch on ${surface} in ${language}`, { options: { language } }, async ($, on) => {
      const submissions: string[] = []
      on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
      const state = { ...ESCALATED, decision: { ...ESCALATED.decision, issues: ['C1', 'C2'] },
        issues: {
          C1: { ...ESCALATED.issues.C1, choices: choices('Match order', 'Allow any order') },
          C2: { ...ESCALATED.issues.C2, choices: choices('Validate now', 'Validate in CI') },
        },
      }
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
      for (const [key, label] of [['pick-codex-C1', 'Match order'], ['pick-claude-C2', 'Validate in CI']] as const) {
        const button = await ui.find({ key })
        expect(button?.props.label).toContain(label)
        expect(button?.props.hotkey).toBeUndefined()
        await ui.press({ key })
      }
      expect(submissions).toHaveLength(0)
      await ui.press({ key: 'send-decisions' })
      expect(submissions).toHaveLength(1)
      const lines = submissions[0]?.split('\n')
      for (const [id, label] of [['C1', 'Match order'], ['C2', 'Validate in CI']] as const) {
        expect(lines?.find(line => line.includes(`${id}:`))).toContain(quoted(language, label))
        const receipt = (await ui.find({ key: `esc-${id}` }))?.text
        expect(receipt).toContain(sides.sent)
        expect(receipt?.split(sides.sent).at(-1)).toContain(label)
      }
      expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
      await ui.unmount()
    })

    for (const [kind, choice] of [['file', 'require'], ['file', 'accept'], ['build', 'require'], ['build', 'accept']] as const) {
      const options = { require: 'Add JSON export', accept: 'Ship CSV only' }
      const buttons = kind === 'build' ? options : REQUEST_LABELS[language]
      test(`the ${choice} decision applies to the request while C1 is open (${kind}, ${surface}, ${language})`, { options: { language } }, async ($, on) => {
        const submissions: string[] = []
        on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
        const missing = { status: 'narrowed', notes: 'You requested JSON. Export is missing.',
          ...(kind === 'build' ? options : choice === 'require' ? { require: options.require } : {}) }
        const unclear = { status: 'unclear', notes: 'No new assessment.' }
        const matches = { status: 'matches', notes: 'Claude considers JSON optional.' }
        const build = kind === 'build'
        const title = 'Name capitalization in the example'
        const state = { ...ESCALATED, kind, round: 2, issues: { C1: { ...ESCALATED.issues.C1, severity: 'low', title } },
          subject: build ? { repo: '/work/csv-import', branch: 'export' } : ESCALATED.subject,
          decision: { action: 'escalate', reason: 'Export is missing', cause: 'request-check', issues: [],
            requestCheckRounds: build ? { implementer: 1, reviewer: 2 } : { reviewer: 1 } },
          rounds: build
            ? [{ n: 1, verdict: 'revise', author: { request_check: missing }, request_check: unclear },
              { n: 2, kind: 'post-approval', verdict: 'approve', request_check: matches }]
            : [{ n: 1, verdict: 'revise', request_check: missing }, { n: 2, verdict: 'approve', request_check: unclear }],
        }
        const path = `${ID}/state.json`
        const files = { [path]: JSON.stringify(state) }
        const ui = await paneOver($, on, surface, files)
        const card = await ui.find({ key: 'request-check' })
        expect(card).toMatchObject({ props: { borderColor: 'warning' } })
        expect(card?.text).toContain(missing.notes)
        expect(await ui.find({ key: 'request-require' })).toMatchObject({ props: { label: buttons.require, hotkey: '1' } })
        expect(await ui.find({ key: 'request-accept' })).toMatchObject({ props: { label: buttons.accept, hotkey: '2' } })
        expect(card?.text.includes(sides.hint)).toBe(!build)
        if (build) expect(card?.text).toContain(matches.notes)
        expect(await ui.find({ type: 'Text', text: /No new assessment/ })).toBeUndefined()
        expect((await ui.find({ key: 'issue-C1' }))?.text).toContain(title)
        const labels = (await ui.findAll({ type: 'Text' })).map(node => node.text)
        const noteIndex = labels.findIndex(label => label.includes(missing.notes))
        expect(noteIndex).toBeGreaterThanOrEqual(0)
        expect(labels.indexOf(title)).toBeGreaterThan(noteIndex)
        for (const key of ['esc-C1', 'pick-codex-C1', 'pick-claude-C1', 'send-decisions']) {
          expect(await ui.find({ key })).toBeUndefined()
        }
        const key = `request-${choice}`
        for (const change of [{ id: 'another-task' }, { owner: 'someone-else' }, { phase: 'done' }, { round: 3 },
          { decision: { ...state.decision, cause: 'policy', issues: ['C1'] } }]) {
          files[path] = JSON.stringify({ ...state, ...change })
          await ui.press({ key })
          expect(submissions).toHaveLength(0)
        }
        files[path] = JSON.stringify(state)
        await ui.press({ key })
        expect(submissions).toHaveLength(1)
        const [message] = submissions
        expect(message?.startsWith(`difftwice ${ID}:`)).toBe(true)
        expect(message).toContain(REQUEST_LABELS[language][choice])
        if (build) expect(message).toContain(quoted(language, options[choice]))
        else expect(message).not.toContain(options.require)
        expect(message).toContain(missing.notes)
        for (const omitted of [unclear.notes, 'C1', title]) expect(message).not.toContain(omitted)
        expect(await ui.find({ key: 'request-require' })).toBeUndefined()
        expect(await ui.find({ key: 'request-accept' })).toBeUndefined()
        const receipt = (await ui.find({ key: 'request-check' }))?.text
        expect(receipt).toContain(sides.sent)
        expect(receipt).not.toContain(sides.hint)
        expect(receipt?.split(sides.sent).at(-1)).toContain(buttons[choice])
        expect((await ui.find({ key: 'issue-C1' }))?.text).toContain(title)
        await ui.unmount()
      })
    }

    test(`switching tasks on ${surface} in ${language} opens the selected request check`, { options: { language } }, async ($, on) => {
      const buildId = '20261018-171431-8f3b'
      const review = { ...JSON.parse(STATE), owner: 'claude-me' }
      const build = { ...review, id: buildId, kind: 'build', phase: 'escalated', issues: {},
        subject: { repo: '/work/csv-import', branch: 'csv-export' },
        decision: { action: 'escalate', reason: 'Different readings of the request', issues: [] },
        rounds: [{ n: 1, verdict: 'approve', request_check: { status: 'matches', notes: 'CSV export was optional' },
          author: { request_check: { status: 'narrowed', notes: 'CSV export is missing' } } }] }
      const ui = await paneOver($, on, surface, {
        [`${ID}/state.json`]: JSON.stringify(review), [`${buildId}/state.json`]: JSON.stringify(build),
      })
      await ui.press({ key: `task-${ID}` })
      expect(await ui.find({ key: `task-${ID}` })).toMatchObject({ props: { label: expect.stringMatching(/^▸/) } })
      expect(await ui.find({ key: 'issue-C1' })).toBeDefined()
      await ui.press({ key: `task-${buildId}` })
      const card = await ui.find({ key: 'request-check' })
      expect(card).toMatchObject({ props: { borderColor: 'warning' } })
      expect(card?.text).toContain('CSV export was optional')
      expect(card?.text).toContain('CSV export is missing')
      expect(await ui.find({ key: 'request-require' })).toBeUndefined()
      expect(await ui.find({ key: 'request-accept' })).toBeUndefined()
      expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
      await ui.unmount()
    })

    test(`a completed audit on ${surface} in ${language} shows its result, finding and location`, { options: { language } }, async ($, on) => {
      const state = { ...JSON.parse(STATE), kind: 'audit', phase: 'done', owner: 'claude-me', issues: {},
        subject: { title: 'Audit the importer' }, audit: { summary: 'One inconsistent import' },
        findings: [{ id: 'A1', severity: 'high', title: TEXT[language].title, location: 'importer/parse_rows.py:45' }] }
      const ui = await paneOver($, on, surface, { [`${ID}/state.json`]: JSON.stringify(state) })
      expect(await ui.find({ type: 'Text', text: /One inconsistent import/ })).toBeDefined()
      const finding = await ui.find({ key: 'finding-A1' })
      expect(finding?.text).toContain('A1')
      expect(finding?.text).toContain(TEXT[language].title)
      expect(finding?.text).toContain('importer/parse_rows.py:45')
      expect(await ui.find({ key: 'issues' })).toBeUndefined()
      await ui.unmount()
    })

    test(`a review started over the demo takes the pane on ${surface} in ${language}`, { options: { language } }, async ($, on) => {
      const submissions: string[] = []
      on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
      on('prompt.suggest', () => ({ isShown: true }))
      const files: Record<string, string> = {}
      const polls: { next?: () => Promise<void> } = {}
      const ui = await paneOver($, on, surface, files, { polls })
      await ui.press({ key: 'demo' })
      await ui.press({ key: 'demo-pick-codex-C3' })
      await polls.next!()
      expect(await ui.find({ key: 'leave-demo' })).toBeDefined()
      const started = { ...JSON.parse(STATE), id: '20991231-000009-abcd', owner: 'claude-me', createdAt: new Date(NOW + 3000).toISOString(), updatedAt: new Date(NOW + 3000).toISOString() }
      files['20991231-000009-abcd/state.json'] = JSON.stringify(started)
      await polls.next!()
      expect(await ui.find({ key: 'leave-demo' })).toBeUndefined()
      expect(await ui.find({ key: 'demo-proof' })).toBeUndefined()
      const shown = (await ui.findAll({ type: 'Text' })).map(node => node.text).join(' ')
      expect(shown).not.toContain('acme/contacts-import')
      expect(shown).toContain('importer/parse_rows.py')
      // It holds the pane no longer than any other task: once it is done, the next one leads, here with its failure.
      files['20991231-000009-abcd/state.json'] = JSON.stringify({ ...started, phase: 'done', issues: {}, decision: { action: 'done', reason: '', issues: [] }, updatedAt: new Date(NOW + 5000).toISOString() })
      await polls.next!()
      expect(await ui.find({ key: 'failure' })).toBeUndefined()
      const later = new Date(NOW + 7000).toISOString()
      files['20991231-000010-abcd/state.json'] = JSON.stringify({ ...started, id: '20991231-000010-abcd', createdAt: later, updatedAt: later, phase: 'codex-failed', pending: { round: 2, startedAt: later, error: 'the engine stopped' } })
      await polls.next!()
      expect((await ui.find({ key: 'failure' }))?.text).toContain('the engine stopped')
      expect((await ui.find({ key: 'task-20991231-000010-abcd' }))?.text).toMatch(/^▸/)
      expect(submissions).toHaveLength(0)
      await ui.unmount()
    })

    test(`local demo at 44 columns on ${surface} in ${language}`, { options: { language } }, async ($, on) => {
      const submissions: string[] = []
      on('prompt.submit', ($, event) => { submissions.push(event.text); return { text: event.text } })
      const ui = await paneOver($, on, surface, {})
      await ui.press({ key: 'demo' })
      const labels = async () => (await ui.findAll({ type: 'Text' })).map(node => node.text).join(' ')
      const first = await labels()
      expect(first).toContain('acme/contacts-import')
      expect(first).toContain('C1 · Claude')
      expect(first).toContain('C2 · Codex')
      expect(first).not.toContain(limit.heading)
      expect(first).not.toContain(limit.left)
      expect(await ui.find({ type: 'Text', text: limit.hint })).toBeUndefined()
      expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
      expect(await ui.find({ type: 'Text', text: /Demo|Демо|演示/ })).toMatchObject({ props: { color: 'inverseText' } })
      expect(await ui.find({ type: 'Text', text: /anna@example.com/ })).toBeDefined()
      expect(await ui.find({ key: 'demo-pick-codex-C3' })).toMatchObject({ props: { hotkey: '1' } })
      expect(await ui.find({ key: 'demo-pick-claude-C3' })).toMatchObject({ props: { hotkey: '2' } })
      for (const [key, side, phone] of [
        ['demo-pick-claude-C3', /· Claude ·/, /C3 .*020 7946 0456/],
        ['demo-pick-codex-C3', /· Codex ·/, /C3 .*020 7946 0123/],
      ] as const) {
        if (key === 'demo-pick-codex-C3') await ui.press({ key: 'demo' })
        await ui.press({ key })
        expect(await ui.find({ type: 'Text', text: side })).toBeDefined()
        expect(await ui.find({ key: 'send-decisions' })).toBeUndefined()
        const receipt = await ui.find({ type: 'Text', text: phone })
        expect(receipt).toBeDefined()
        const after = await labels()
        expect(after).toMatch(/\/difftwice doctor[\s\S]*\/difftwice:run code/)
        // The recheck stands beside the result, one press away.
        expect((await ui.find({ key: 'demo-proof' }))?.text).toMatch(/C1 · .*(?:failed → passed|упала → прошла|失败 → 通过)/)
        await ui.press({ key: 'demo-proof' })
        expect((await ui.find({ key: 'demo-proof-runs' }))?.text).toMatch(/IndexError[\s\S]*\(exit 1\)[\s\S]*exit 0/)
        await ui.press({ key: 'demo-proof' })
        expect(await ui.find({ key: 'demo-proof-runs' })).toBeUndefined()
        expect(await ui.find({ type: 'Text', text: /failed → passed|упала → прошла|失败 → 通过/ }))
          .toMatchObject({ props: { dimColor: true, wrap: 'wrap' } })
        await ui.press({ key: 'fold-:demo::C1' })
        const checks = (await ui.find({ key: 'issue-C1' }))?.text
        expect(checks).toMatch(/IndexError[\s\S]*test_empty_csv \(exit 1\)[\s\S]*Claude[\s\S]*exit 0[\s\S]*Codex/)
        expect(checks?.match(/exit \d+/g)).toEqual(['exit 1', 'exit 0'])
        await ui.press({ key: 'fold-:demo::C3' })
        const history = (await ui.find({ key: 'issue-C3' }))?.text
        expect(history).toContain(receipt?.text)
        expect(history).toMatch(/Codex: .*020 7946 0123/)
        expect(history).toMatch(/Claude \([^)]+\): .*020 7946 0456/)
        await ui.press({ key: 'details' })
        expect(await ui.findAll({ type: 'Text', text: phone })).toHaveLength(3)
        expect(await labels()).not.toMatch(/escalate|[?？]/)
        await ui.press({ key: 'leave-demo' })
        expect(await ui.find({ key: 'demo' })).toBeDefined()
      }
      expect(submissions).toHaveLength(0)
      await ui.unmount()
    })

    test(`the empty ${language} pane on ${surface} offers commands and settings`, { options: { language } }, async ($, on) => {
      const bodyColumns = surface === 'terminal' ? 80 : 44
      const ui = await paneOver($, on, surface, {}, { bodyColumns })
      const commands = await ui.findAll({ type: 'Text', text: /^\/difftwice:run / })
      expect(commands.length).toBeGreaterThanOrEqual(2)
      expect(commands.every(({ props }) => props.mono === true)).toBe(true)
      expect(await ui.find({ type: 'Text', text: new RegExp(STATE_ROOT) })).toBeDefined()
      const settings = SETTINGS[language]
      expect(await ui.find({ key: 'settings' })).toMatchObject({ props: { label: '▸ ' + settings.fold } })
      expect(await ui.find({ key: 'pref-sound' })).toBeUndefined()
      await ui.press({ key: 'settings' })
      expect(await ui.find({ key: 'settings' })).toMatchObject({ props: { label: '▾ ' + settings.fold } })
      expect(await ui.find({ key: 'settings-card' })).toBeDefined()
      expect(await ui.find({ key: 'pref-score' })).toBeUndefined()
      const controlWidth = (await ui.find({ key: 'control-band' }))?.props.width
      expect(typeof controlWidth).toBe('number')
      expect(controlWidth).toBeGreaterThan(0)
      for (const [key, name, hint] of settings.rows) {
        const row = await ui.find({ key: 'row-' + key })
        const slotKey = 'control-' + key
        expect(row?.children[0]).toMatchObject({
          type: 'Box', props: { key: slotKey, width: controlWidth, flexShrink: 0 },
          children: [{ type: 'Button', props: { key: 'pref-' + key } }],
        })
        const heading = [{ type: 'Text', children: [name] }]
        const headingChildren = key === 'sound'
          ? [...heading, { type: 'Button', props: { key: 'sound-test', label: settings.preview } }]
          : heading
        expect(row?.children[1]).toMatchObject({
          type: 'Box', props: { flexDirection: 'column', minWidth: 0, flexShrink: 1 },
          children: [{ type: 'Box', children: headingChildren }, { type: 'Text', props: { wrap: 'wrap' }, children: [hint] }],
        })
        const control = await ui.find({ key: 'pref-' + key })
        expect(control?.props.label).toBe(key === 'sound' ? settings.off : settings.on)
        await ui.press({ key: 'pref-' + key })
        const flipped = await ui.find({ key: 'pref-' + key })
        expect(flipped?.props.label).toBe(key === 'sound' ? settings.on : settings.off)
        expect(flipped?.props.variant).not.toBe(control?.props.variant)
      }
      expect(await ui.find({ key: 'sound-test' })).toMatchObject({ props: { label: settings.preview } })
      await ui.press({ key: 'settings' })
      expect(await ui.find({ key: 'settings-card' })).toBeUndefined()
      await ui.unmount()
    })
  }

  test(`the desktop widget in ${language} identifies the decision without opening the task`, { options: { language } }, async ($, on) => {
    const ui = await paneOver($, on, 'desktop', { [`${ID}/state.json`]: JSON.stringify(ESCALATED) }, { placement: 'widget' })
    expect(await ui.find({ type: 'Text', text: TEXT[language].decision })).toMatchObject({ props: { color: 'inverseText', backgroundColor: 'warning' } })
    expect(await ui.find({ type: 'Text', text: /C2/ })).toBeDefined()
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
    await ui.unmount()
  })
}

test('a /difftwice of someone else keeps running, and every hint names the command the pane got instead', { options: { language: 'en' } }, async ($, on) => {
  mock.env(on, { DIFFTWICE_HOME: STATE_ROOT, HOME: '/nonexistent' })
  mock.store(on, {})
  mock.clock(on, { now: Date.parse('2026-12-27T10:00:00Z') })
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', ($, e) => e.path.startsWith(STATE_ROOT) ? { value: { kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false } } : { deny: 'ENOENT' })
  on('fs.read', () => ({ deny: 'ENOENT' }))
  on('fs.write', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'claude-me' }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  // The real host refuses a name that a skill or another plugin holds, and runs that one beneath the mod.
  on('command.register', ($, e) => e.name === 'difftwice' ? { deny: 'a skill already has this name' } : { value: { command: e.name } })
  on('command.run', ($, e) => ({ text: `the skill ran: ${e.args}` }))
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const typed = async (command: string, args: string) => (await $.command.run({
    command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 80 },
  })).text ?? ''
  expect(await typed('difftwice', 'summarize my diff')).toBe('the skill ran: summarize my diff')
  const help = await typed('difftwice-pane', 'help')
  expect(help).toContain('/difftwice-pane verify')
  expect(help).not.toContain('/difftwice verify')
  expect(help).toContain('/difftwice:run code')
})
