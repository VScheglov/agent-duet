import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface, Register, RenderChildren, ThemeKey } from 'claude-code'

import { en } from './locales/en.ts'
import type { Locale } from './locales/en.ts'
import { ru } from './locales/ru.ts'
import { zh } from './locales/zh.ts'
import { gitWrites, lexicalPath } from './shell.ts'
import { changeSession, owns, related, replacedFailures } from './sessions.ts'
import { claudeTotal, delegateRounds, recordTurn, validSessionId } from './usage.ts'
import type { WaitingTask } from './usage.ts'

import type { TwiceChoice, TwiceCommit, TwiceComparison, TwiceContinuation, TwiceDemo, TwiceDiag, TwiceEscalation, TwiceFiles, TwiceIssue, TwiceModel, TwicePaths, TwicePlace, TwicePlanStep, TwicePrefs, TwiceRecheck, TwiceRequestChoice, TwiceResult, TwiceSessions, TwiceVerification, TwiceView } from '../types'

// The difftwice runner keeps everything a session knows in <state home>/<session>/:
// state.json (the ledger) and round-N.events.jsonl (the delegate's live event stream).
// Only the runner changes the ledger. The mod keeps Claude's counts in claude-usage.json.

const PANE = 'difftwice'
const TITLE = 'DiffTwice'
const POLL_MS = 2000
const ACTIVE_MS = 12 * 60 * 60 * 1000 // a session counts as active this long after its last write
const DEFAULT_PREFS: TwicePrefs = { band: true, toasts: true, sound: false }
const ACTIVE_PHASES = ['queued', 'awaiting-codex', 'awaiting-author', 'awaiting-review', 'escalated', 'codex-failed']
// Phases where the loop waits on Claude; the Stop hold sends Claude back to them once.
const CLAUDE_PHASES = ['awaiting-author', 'awaiting-review']
// A cue sounds only where the person is needed; Claude's own turns stay quiet.
type Cue = 'decision' | 'done' | 'error'
const CUE_BY_PHASE: Record<string, Cue> = { escalated: 'decision', done: 'done', 'codex-failed': 'error' }
const CUE_ORDER: Cue[] = ['decision', 'done', 'error']
// The Claude app's own interface sounds, chosen by the owner; sounds/<cue>.wav stand in without the app.
const APP_SFX = '/Applications/Claude.app/Contents/Resources/ion-dist/audio/voice/sfx'
const APP_SOUND: Record<Cue, string> = { decision: 'tool_approval_needed.mp3', done: 'enter_voice_mode.mp3', error: 'disconnected.mp3' }
const SEVERITY_RANK: Record<string, number> = { critical: 3, high: 2, medium: 1, low: 0 }
const SEVERITY_COLOR: Record<string, ThemeKey> = { critical: 'error', high: 'error', medium: 'warning', low: 'inactive' }
const severityColor = (severity: string) => SEVERITY_COLOR[severity] ?? 'inactive'
const severityLabel = (severity: string) => (locale.severityNames as Record<string, string>)[severity] ?? severity
// The engine reloads the module when the language setting changes.
let locale: Locale = en
const engineName = (view?: { engine?: string } | null) => view?.engine === 'agy' ? 'agy' : 'Codex'
const isRequestDecision = (state: { decision?: { cause?: string } | null }) => state.decision?.cause === 'request-check'
const isContinuation = (state: Pick<TwiceView, 'decision'>) => state.decision?.question === 'continue'
const parkedFirst = (state: Pick<TwiceView, 'decision'>) => state.decision?.question === 'parked'
const ownerEnded = (view: TwiceView) => view.decision?.cause === 'as-is' && view.outcome?.by !== 'unreviewed'
  && ['done', 'finished'].includes(view.phase)
// Names the end the line above the prompt reports. An audit's end is not shown there, and another round ends anew.
function endShown(view: TwiceView | null) {
  if (!view || view.kind === 'audit' || (view.phase !== 'done' && !ownerEnded(view))) return ''
  const warning = wrongCommit(view)
  return `${view.id}:${view.round}` + (warning ? `:${warning.at}` : '')
}
const contested = (parked: boolean, action?: string | null) => parked || action === 'disputed' || action === 'needs-user'
const isLimitDecision = (state: Pick<TwiceView, 'round' | 'maxRounds'>) =>
  (state.round ?? 0) >= (state.maxRounds ?? 10)
const phaseLabel = (phase: string, engine = 'Codex') => {
  const label = (locale.phase as Record<string, string | ((engine: string) => string)>)[phase]
  return typeof label === 'function' ? label(engine) : label ?? phase
}
const actionLabel = (action: string) => (locale.action as Record<string, string>)[action] ?? action
const statusLabel = (status: string) => (locale.status as Record<string, string>)[status]
const SPARK = '▁▂▃▄▅▆▇█'
const NARRATION_MAX = 1500 // Codex's latest words, wrapped in the pane: a few paragraphs, not a whole essay
const STALE_MS = 2 * 60_000 // words older than this show their age, and a stream quiet this long reads as thinking
const BIG_STREAM = 3_500_000 // an event stream from this size on is read from its end (STREAM_TAIL bytes)
const STREAM_TAIL = 2_000_000

const viewAtom = atom({ plugin: 'difftwice', key: 'view' } as const, null)
const sessionsAtom = atom({ plugin: 'difftwice', key: 'sessions' } as const, null)
const listAtom = atom({ plugin: 'difftwice', key: 'list' } as const, [])
const focusAtom = atom({ plugin: 'difftwice', key: 'focus' } as const, '')
const hiddenFailuresAtom = atom({ plugin: 'difftwice', key: 'hiddenFailures' } as const, {})
const seenEndAtom = atom({ plugin: 'difftwice', key: 'seenEnd' } as const, '')
const prefsAtom = atom({ plugin: 'difftwice', key: 'prefs' } as const, DEFAULT_PREFS)
const choicesAtom = atom({ plugin: 'difftwice', key: 'choices' } as const, {})
const escalationsAtom = atom({ plugin: 'difftwice', key: 'escalations' } as const, {})
const expandedAtom = atom({ plugin: 'difftwice', key: 'expanded' } as const, {})
const diagAtom = atom({ plugin: 'difftwice', key: 'diag' } as const, { root: '', error: '' })

// ---------------------------------------------------------------- text helpers

const oneLine = (text: unknown) => String(text ?? '').replace(/\s+/g, ' ').trim()
// Claude Code keeps every version of a marketplace plugin in <cache>/<marketplace>/<plugin>/<version>.
const CACHED = /^(.+)\/[^/]+\/(?:difftwice|agent-duet|codex-duet)\/[^/]+\/scripts\/(?:difftwice|duet)\.mjs$/
// Match the runner's COMMAND_PATH for commands copied into the shell. Process calls take an unquoted path.
// Commands for the person's own terminal add node: it can be a shell function there, and no permission is involved.
const runnerCommand = ($: EngineInterface) => `"${$.plugin.root.replace(/["$\x60\\]/g, '\\$&')}/scripts/difftwice.mjs"`
// Codex's words keep their paragraphs for the pane, which draws them as markdown; the band takes one line.
const paragraphs = (text: unknown) => String(text ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
const clip = (text: string, width: number) => (text.length > width ? `${text.slice(0, Math.max(1, width - 1))}…` : text)

// Count wide characters in cells and never split a surrogate pair.
const wide = /[\p{Emoji_Presentation}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3ffff}]/u
const cellsOf = (text: string) => [...text].reduce((sum, ch) => sum + (wide.test(ch) ? 2 : 1), 0)
function clipLabel(text: string, columns: number) {
  let used = 0, cut = 0
  for (const ch of text) {
    used += wide.test(ch) ? 2 : 1
    if (used > columns) return `${text.slice(0, cut)}…`
    if (used < columns) cut += ch.length
  }
  return text
}

function outcomePair<A extends string, B extends string>(a: A, first: unknown, b: B, second: unknown) {
  const left = typeof first === 'string' ? oneLine(first) : ''
  const right = typeof second === 'string' ? oneLine(second) : ''
  if (!left || !right || [...left].length > 60 || [...right].length > 60 || left.toLowerCase() === right.toLowerCase()) return
  return { [a]: left, [b]: right } as Record<A | B, string>
}

// The pane can read a 0.17.2 ledger before the runner does. Validate its
// cached pair against each side's last position, including same-round edits.
function issueChoices(issue: any, build: boolean) {
  if (issue?.status !== 'open' || !issue.choices) return
  const choices = { codex: '', claude: '' }
  for (const side of ['codex', 'claude'] as const) {
    const saved = issue.choices[side]
    if (typeof saved?.text !== 'string') continue
    const last = issue.history?.findLast((h: any) => h.by === side || (h.status && h.status !== 'open'))
    if (last && last.choice !== saved.text) continue
    const text = oneLine(saved.text)
    if ([...text].length <= 60) choices[side] = text
  }
  if (!choices.codex && !choices.claude) return
  return outcomePair('codex', choices.codex || (build ? locale.keepResult : locale.fixIssue),
    'claude', choices.claude || (build ? locale.fixIssue : locale.keepResult))
}

function medianMinutes(rounds: any[]) {
  const times = rounds.filter(r => r.kind !== 'post-approval' && r.kind !== 'snapshot-recovery')
    .map(r => Date.parse(r.finishedAt) - Date.parse(r.startedAt)).filter(ms => ms >= 0).sort((a, b) => a - b)
  if (!times.length) return
  const mid = Math.floor(times.length / 2)
  const ms = times.length % 2 ? times[mid]! : (times[mid - 1]! + times[mid]!) / 2
  return ms >= 60_000 ? Math.round(ms / 60_000) : undefined
}

function ownerEnding(view: TwiceView) {
  const unrechecked = view.decision?.unrechecked ?? []
  const open = (view.decision?.issues ?? []).filter(id => !unrechecked.includes(id))
  const group = (ids: string[], label: (n: number) => string) => ids.length && `${label(ids.length)} (${ids.join(', ')})`
  return [locale.endedByOwner, group(unrechecked, locale.notRechecked), group(open, locale.leftOpen)].filter(Boolean).join(' · ')
}

// Older reviews could ask the owner before Claude had answered.
const unansweredByClaude = (view: TwiceView) => view.kind !== 'build'
  && view.issues.some(i => i.status === 'open' && !i.parked && i.answerRound !== view.round)

const tail = (file: string) => String(file).split('/').filter(Boolean).slice(-2).join('/')
const isBlocking = (issue: TwiceIssue) => (SEVERITY_RANK[issue.severity] ?? 0) >= SEVERITY_RANK.high!

type VerificationCheck = TwiceVerification['checks'][number]
type MissedFailure = VerificationCheck | NonNullable<TwiceVerification['unreported']>[number]
const failedCheck = ({ outcome, confirmation }: VerificationCheck) =>
  (outcome === 'failed' && confirmation === 'confirmed')
  || (outcome === 'passed' && confirmation === 'contradicted')
// Failures in the log that the delegate left out or listed as skipped.
const missedFailures = (receipt?: TwiceVerification | null): MissedFailure[] =>
  [...(receipt?.unreported ?? []), ...(receipt?.checks ?? []).filter(check => check.outcome === 'skipped' && check.exit_code)]

// As in verificationSummary, only identical claims have a known relative
// order in old receipts that lack the log index.
function runKey({ command: claim, event }: VerificationCheck) {
  if (!event) return ''
  const command = event.loggedCommand ?? event.command
  if (typeof command !== 'string' || !command.trim()) return ''
  return JSON.stringify([command, event.cwd, event.index === undefined ? claim : null])
}

function paneVerification(receipt?: TwiceVerification): TwiceVerification {
  if (!receipt) return { label: 'unknown', checks: [], gaps: [] }
  const lastPass = new Map<string, number>()
  receipt.checks.forEach((check, index) => {
    if (check.confirmation !== 'confirmed' || check.outcome !== 'passed') return
    const key = runKey(check)
    if (key) lastPass.set(key, Math.max(lastPass.get(key) ?? -1, check.event?.index ?? index))
  })
  const checks = receipt.checks.filter((check, index) => !failedCheck(check)
    || (lastPass.get(runKey(check)) ?? -1) <= (check.event?.index ?? index))
  return { ...receipt, checks }
}

function doneWarning(view: TwiceView) {
  const failed = (view.verification?.checks.filter(failedCheck).length ?? 0) + missedFailures(view.verification).length
  return failed ? locale.doneWithFailures(view.kind === 'build', failed) : ''
}

function taskPhase(view: TwiceView) {
  if (view.phase === 'discarded' && view.kind !== 'build') return locale.phaseClosed
  return (view.phase === 'done' && doneWarning(view)) || phaseLabel(view.phase, engineName(view))
}

// Older sessions have no result. Never infer one from a verdict or a receipt in the pane.
function storedResult(st: any): TwiceResult | undefined {
  const r = st.result
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0
  if (!['done', 'finished'].includes(st.phase) || !['code', 'plan', 'file', 'build'].includes(st.kind)
    || !r || !['reviewer', 'owner', 'as-is', 'unreviewed'].includes(r.by)
    || ![r.resolved, r.withdrawn, r.open, r.sentBack].every(count)) return
  if (r.ran === undefined && r.passed === undefined && r.unconfirmed === undefined && r.test === undefined) return r
  const unconfirmed = r.unconfirmed === undefined ? 0 : r.unconfirmed
  if (!count(r.ran) || !count(r.passed) || !count(unconfirmed) || r.passed + unconfirmed > r.ran) return
  if (r.test !== undefined && (!r.passed || typeof r.test !== 'string' || !r.test.trim() || r.test.length > 40 || /[\r\n]/.test(r.test))) return
  return r
}

function resultText(result: TwiceResult | undefined, engine: string, build: boolean, showEnding = true) {
  if (!result) return ''
  const { by, resolved, withdrawn, open, sentBack, ran, passed, unconfirmed, test } = result
  const t = locale.outcome
  const parts = [by === 'unreviewed' ? t.unreviewed : by === 'as-is' ? (showEnding ? locale.endedByOwner : '')
    : by === 'owner' ? t.owner : t.approved(build ? 'Claude' : engine)]
  if (by === 'reviewer' && !resolved && !withdrawn && !open) parts.push(t.none)
  if (resolved) parts.push(t.resolved(resolved))
  if (withdrawn) parts.push(t.withdrawn(withdrawn))
  if (open) parts.push(t.open(open))
  if (sentBack) parts.push(t.sentBack(sentBack))
  if (ran === 0) parts.push(t.noChecks)
  if (passed) {
    const checks = passed === 1 && test ? t.test(test) : t.checks(passed, test)
    parts.push(build ? t.delegate(engine, checks) : checks)
  }
  if (unconfirmed) parts.push(t.unconfirmed(unconfirmed))
  return parts.filter(Boolean).join(' · ')
}

const viewResult = (view: TwiceView, showEnding = true) => resultText(view.outcome, engineName(view), view.kind === 'build', showEnding)

// A check is named as Codex typed it while that is one short line; a script fed on stdin or a long chain
// is named by what it does, or its whole source would fill the pane.
const CHECK_COMMAND_MAX = 100
const checkCommand = (command: string) =>
  (/\n/.test(command.trim()) || oneLine(command).length > CHECK_COMMAND_MAX ? describeCommand(command) : oneLine(command))
function missedLine(engine: string, check: MissedFailure) {
  const line = locale['outcome' in check ? 'reportedSkipped' : 'unreported'](engine, checkCommand(check.command), check.exit_code!)
  return 'note' in check && check.note ? `${line} — ${oneLine(check.note)}` : line
}

// Coverage stays separate from alerts. A confirmed failure counts as a run the log backs, too.
function verificationNotes(view: TwiceView) {
  const receipt = view.verification
  if (!receipt || view.runningRound || receipt.label === 'executed' || receipt.label === 'unknown') return []
  const { checks, gaps } = receipt
  const coverage = [
    checks.length && !view.outcome ? locale.verificationConfirmed(checks.filter((c) => c.confirmation === 'confirmed').length, checks.length) : '',
    gaps.length ? locale.verificationGaps(gaps.map(oneLine).join('; '), engineName(view)) : '',
  ].filter(Boolean).join(' · ')
  const skipped = checks.filter((c) => c.outcome === 'skipped' && !c.exit_code).map((c) =>
    `${locale.verificationChecks.skipped}: ${checkCommand(c.command)}${c.note ? ` — ${oneLine(c.note)}` : ''}`)
  return [coverage, ...skipped].filter(Boolean)
}

function clock(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(s / 60)
  return m >= 60 ? locale.hoursMinutes(Math.floor(m / 60), m % 60) : `${m}:${String(s % 60).padStart(2, '0')}`
}

const tokens = (n: number) => (n >= 999_500 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

function tokenCount(n: number, cached: number | null, perRound = false) {
  const fresh = perRound ? locale.roundTokens(tokens(n)) : tokens(n)
  return cached ? `${fresh} + ${locale.cachedTokens(tokens(cached))}` : fresh
}

function tokenTotals(view: TwiceView) {
  const parts: string[] = []
  const rounds = view.rounds.filter(r => r.tokens !== null)
  if (rounds.length) {
    const fresh = rounds.reduce((sum, r) => sum + (r.tokens ?? 0), 0)
    const cached = rounds.reduce((sum, r) => sum + (r.cached ?? 0), 0)
    parts.push(`${engineName(view)} ${tokenCount(fresh, cached)}`)
  }
  const claude = view.claudeTokens
  if (claude && view.kind !== 'audit') parts.push(`Claude ${claude.incomplete ? '≥' : ''}${tokenCount(claude.tokens, claude.cached)}`)
  return parts.length ? locale.tokenTotals(parts.join(' · ')) : ''
}

// How long ago Codex spoke, or since its log last changed.
function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return locale.seconds(s)
  return s < 3600 ? locale.minutes(Math.floor(s / 60)) : locale.hoursMinutes(Math.floor(s / 3600), Math.floor((s % 3600) / 60))
}

// How old Codex's words are, once that matters: their own time when the runner stamped it, else at least as
// old as the silence of the stream they came in.
function wordsAge(v: TwiceView) {
  if (v.narrationAgeMs !== null) return v.narrationAgeMs >= STALE_MS ? locale.wordsAgo(ago(v.narrationAgeMs)) : ''
  return v.quietMs !== null && v.quietMs >= STALE_MS ? locale.wordsOlder(ago(v.quietMs)) : ''
}

// What Codex does now: a command it runs (and for how long, once long), else thinking; then how fresh its own
// log is, which keeps growing while it thinks in silence.
function nowText(v: TwiceView) {
  const quiet = v.quietMs !== null && v.quietMs >= STALE_MS ? ago(v.quietMs) : ''
  const what = v.current ? `${v.current}${quiet ? ` · ${quiet}` : ''}` : quiet ? locale.thinkingFor(quiet) : locale.thinking
  const freshness = v.logAgeMs === null ? '' : locale.logUpdated(ago(v.logAgeMs), engineName(v))
  return { what, freshness }
}

// The band's short form: a command it runs, else its words while fresh, else how long it has been quiet.
function bandNow(v: TwiceView) {
  if (v.current) return v.current
  const age = v.narrationAgeMs ?? v.quietMs
  if (v.narration && age !== null && age < STALE_MS) return oneLine(v.narration)
  return v.quietMs !== null && v.quietMs >= STALE_MS ? locale.thinkingFor(ago(v.quietMs)) : locale.thinking
}

// Fast is the "priority" service tier, as the runner records it from config.toml or Codex's own log.
const isFast = (m: TwiceModel) => m.tier === 'priority' || m.tier === 'fast'

// Model and effort show their source; nothing known at all reads as Codex's own defaults.
function modelText(m: TwiceModel, engine = 'Codex') {
  const part = (value: string | null, key: string) => (value ? `${value}${m.fromConfig.includes(key) ? locale.fromConfig : ''}` : locale.configDefault)
  if (engine === 'agy') {
    const family = m.family && m.fromConfig.includes('family') ? ` · ${locale.modelFamily(m.family)}${locale.fromConfig}` : ''
    return `${m.model ? part(m.model, 'model') : locale.modelDefaults('', engine)}${family}${m.effort ? ` · ${part(m.effort, 'effort')}` : ''}`
  }
  const fast = isFast(m) ? ` · ⚡ ${part('Fast', 'tier')}` : ''
  if (!m.model && !m.effort) return locale.modelDefaults(fast, engine)
  return `${part(m.model, 'model')} · ${part(m.effort, 'effort')}${fast}`
}

// "gpt-6.1-sol/max ⚡" for the band, or nothing when the turn runs on unrecorded defaults.
// An agy slug already ends in its level (gemini-4-neon-xhigh): the level is not repeated.
const modelTag = (m: TwiceModel, engine = 'Codex') => {
  const repeated = Boolean(m.model && m.effort && m.model.toLowerCase().endsWith(`-${m.effort.toLowerCase()}`))
  return [[m.model, repeated ? '' : m.effort].filter(Boolean).join('/'), engine !== 'agy' && isFast(m) ? '⚡' : ''].filter(Boolean).join(' ')
}

// "▰▰▰▱▱▱▱▱▱▱": how many of the issues are closed, at a glance
const progress = (done: number, total: number, cells = 10) =>
  total ? '▰'.repeat(Math.round((done / total) * cells)) + '▱'.repeat(cells - Math.round((done / total) * cells)) : ''

function sparkline(values: number[]) {
  const max = Math.max(1, ...values)
  return values.map((v) => SPARK[Math.min(7, Math.round((v / max) * 7))]).join('')
}

function statusMark(issue: TwiceIssue) {
  if (issue.status === 'resolved') return '✓'
  if (issue.status === 'withdrawn') return '↩'
  return issue.parked ? '⏸' : '●'
}

// A raw shell command from Codex's event stream, as a short human line.
function describeCommand(raw: string) {
  const cmd = raw.replace(/^\/bin\/(?:zsh|bash|sh) -lc /, '').replace(/^(['"])([\s\S]*)\1$/, '$2').trim()
  // Ignore interpreter flags only for naming inline code and modules. Python's -X and -W
  // take an argument, attached or separate, which can itself contain spaces.
  const invocation = cmd.replace(
    /(\b(?:python3?|node|ruby|perl))(?:[ \t]+-(?:[bBdEiIOPqRsSuvwx]+|[XW][ \t]*(?:"[^"]*"|'[^']*'|[^\s'";&|<>]+)|-[\w-]+))+(?=[ \t]+-[cem]\s)/g, '$1')
  // a script it runs says more than the log it reads after: `bash scripts/test.sh > log; tail -2 log`
  const script = /(?:^|[\s;&|(])(?:\S*\/)?(?:bash|sh|zsh|python3?|node)\s+(?!-)([^\s;&|<>]+\.(?:sh|py|mjs|cjs|js|ts))(?=$|[\s;&|)])/.exec(invocation)
  // code fed on stdin or in an argument says nothing in its first line: `python3 - <<'PY' import json…`
  const inline = /(?:^|[\s;&|(])(?:\S*\/)?(python3?|node|ruby|perl)\s+(?:-\s*<<|-c\s|-e\s|--eval\b|--input-type\b)/.exec(invocation)
  if (script?.[1] && (!inline || script.index < inline.index)) return locale.runsScript(tail(script[1]))
  const interpreter = inline?.[1]
  if (interpreter) return locale.runsInline(interpreter.startsWith('python') ? 'Python' : interpreter.charAt(0).toUpperCase() + interpreter.slice(1))
  const suite = /(?:\bpython3?\s+-m\s+(?:unittest|pytest)(?:\s+-(?:[vq]+|-verbose|-quiet))*|\bpytest|\bgo\s+test|\bcargo\s+test|\b(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+test|\bnode\s+--test|\bvitest|\bjest)\b(?:\s+(?!-|\d*[<>])([^\s;&|<>]+))?/.exec(invocation)
  if (suite) return locale.runsTests(suite[1] ? tail(suite[1]) : '')
  const lines = /sed -n '?(\d+),(\d+)p/.exec(cmd)
  // the file comes after the options (`tail -2`, `head -n 40`); a head or tail on a pipe reads no file
  const file = /git show [^\s:]+:(\S+)/.exec(cmd)?.[1]
    ?? /(?:sed -n '?[\d,;p]+'?|\bcat|\bnl -ba|\b(?:head|tail)(?:\s+-(?:[nc]\s*)?\d+)?)\s+(?!-)([^\s|;&<>]+)/.exec(cmd)?.[1]
  if (file && lines) return locale.readsLines(tail(file), lines[1]!, lines[2]!)
  if (file) return locale.readsFile(tail(file))
  // rg or grep as the command it runs, not an option of another one (`npm run e2e -- --grep slow`)
  const search = /(?:^|[\s;&|(])(?:\S*\/)?(?:rg|grep)\b(?:\s+-[\w-]+)*\s+(?:'([^']+)'|"([^"]+)"|(\S+))/.exec(cmd)
  if (search && !/--files/.test(cmd)) return locale.searches(clip(search[1] ?? search[2] ?? search[3]!, 40))
  if (/\bcodex\b[\s\S]*--help/.test(cmd)) return locale.checksHelp
  const gitCmd = /\bgit (diff|log|status|blame|ls-files|rev-parse|show)\b/.exec(cmd)
  if (gitCmd) return `git ${gitCmd[1]}`
  if (/\b(?:ls|find|tree)\b|rg --files/.test(cmd)) return locale.browsesFiles
  // the rest as typed, without leading VAR=value settings and with absolute paths cut to their last part
  const bare = cmd
    .replace(/^(?:[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|\S*)\s+)+/, '')
    .replace(/(^|[\s='"(])(?:\/[\w.@+-]+){2,}\/([\w.@+-]+)/g, '$1…/$2')
  return clip(oneLine(bare), 70)
}

// ---------------------------------------------------------------- reading a session

// narrationAt: when Codex said its last words, from the time the runner stamps on each event (_at, since
// 0.7.2); fileAt: when the event stream last grew.
type Digest = {
  activity: string[]; current: string; narration: string; narrationAt: number | null; plan: TwicePlanStep[]; commands: number
  threadId: string; fileAt: number
}

function digestEvents(text: string): Omit<Digest, 'fileAt'> {
  const activity: string[] = []
  const running = new Map<string, string>()
  let narration = ''
  let narrationAt: number | null = null
  let plan: TwicePlanStep[] = []
  let commands = 0
  let threadId = ''
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let event: any
    try {
      event = JSON.parse(line)
    } catch {
      continue // the line being written right now
    }
    if (event?.type === 'thread.started') threadId = String(event.thread_id ?? '')
    const item = event?.item
    if (!item) continue
    const isStart = event.type === 'item.started'
    const isDone = event.type === 'item.completed'
    if (item.type === 'command_execution' || item.type === 'mcp_tool_call') {
      if (isStart) {
        const what = item.type === 'command_execution'
          ? describeCommand(String(item.command ?? ''))
          : `MCP ${item.server || '?'} · ${item.tool || '?'}`
        running.set(item.id, what)
        activity.push(what)
      } else if (isDone) {
        running.delete(item.id)
        if (item.type === 'command_execution') commands += 1
      }
    } else if (item.type === 'web_search' && isStart) {
      activity.push(locale.searchesWeb(clip(oneLine(item.query), 40)))
    } else if ((item.type === 'agent_message' || item.type === 'reasoning') && isDone) {
      const said = paragraphs(item.text)
      if (said && !said.startsWith('{')) { // "{…}" is the final reply
        narration = item.type === 'reasoning' ? `💭 ${said}` : said
        narrationAt = Date.parse(event._at) || null
      }
    } else if (item.type === 'todo_list' && Array.isArray(item.items)) {
      plan = item.items.map((step: any) => ({ text: oneLine(step.text), done: Boolean(step.completed) }))
    }
  }
  return { activity: activity.slice(-6), current: [...running.values()].at(-1) ?? '', narration, narrationAt, plan, commands, threadId }
}

const cache = { root: '' }
let ticking: Promise<GuardScan> | null = null
let lastTrace = ''
// The session note and Stop hold include tasks the owner has hidden from the UI.
let lastList: TwiceView[] = []
// 0.14.0 and older also set a host status ("agent-duet r1/1 · 9:38"); the footer label shows the same and
// opens the pane, and the host prefixes a status with the plugin's name, so it read twice. Clear it once.
let statusCleared = false
const openedFor = new Set<string>()
const goneAnnounced = new Set<string>()
// The cached runner liveness and event digests, keyed by session.
type Liveness = { pid: number; gone: boolean }
const liveness = new Map<string, Liveness & { checkedAt: number; mtimeMs: number }>()
const digests = new Map<string, { key: string; digest: Digest }>()
const RECENT_MS = 10 * 60 * 1000 // a task that finished this recently stays in the list, so its end is announced
// The phase last announced per session. A session first seen this long after its last change is history,
// not news: a reload, or the pane falling back to an old review, must not replay its cue.
const announced = new Map<string, string>()
const FRESH_MS = 15_000

// This Claude session's id, the same one the runner records as a review's owner from CLAUDE_CODE_SESSION_ID.
let mySessionId = ''
let sessions: TwiceSessions = { current: '', previous: {}, parents: {} }
let rememberedFocus = ''
let hiddenFailures: Record<string, string> = {}
let seenEnd = ''
let paneLanguage = 'en'
let waiting: WaitingTask[] = []
type TurnSnapshot = { previous: WaitingTask[]; ready: Promise<WaitingTask[] | undefined> }
let currentScan: TurnSnapshot | undefined
type SessionFile = {
  id: string; mtimeMs: number; size: number; st: any
  claudeTokens?: TwiceView['claudeTokens']
  readingTokens?: Promise<void>
}
// Only the commit record belongs to the ledger. A working copy answer is a
// short-lived observation in this window, tied to one approval and comparison.
const comparing = new Set<string>()
let lastComparison: { id: string; approvedAt: string; commitAt?: string; at: number; files?: TwiceFiles; error?: string; place?: TwicePlace } | undefined
const states = new Map<string, SessionFile>()
type GuardScan = { root: string; candidates: SessionFile[]; complete: boolean }
let lastGuard: GuardScan = { root: '', candidates: [], complete: false }

// What the Stop hold knows about this Claude session: whether it drives a task at all, whether the
// person spoke last in the current turn, and whether Claude ran the runner since. A reload starts it over.
const loop = { drives: false, userSpoke: false, ranSinceUser: false }
let loopEvent: { session: string; apply: () => void } | undefined

// Stop can arrive while a prompt is still reading the ledgers. Apply the
// event immediately, and replay it only if a new id reset these flags and
// no later prompt or command has superseded it.
function markLoop(event: 'person' | 'notification' | 'runner') {
  const apply = () => {
    if (event === 'runner') {
      loop.drives = loop.ranSinceUser = true
    } else {
      loop.userSpoke = event === 'person'
      if (loop.userSpoke) loop.ranSinceUser = false
    }
  }
  apply()
  loopEvent = { session: mySessionId, apply }
}

// The mod has its own async environment boundary; empty new values also win.
async function twiceEnv($: EngineInterface, suffix: 'HOME' | 'AGY_HOME') {
  // The engine requires literal names in source to inventory a mod's environment reads.
  switch (suffix) {
    case 'HOME': return (await $.env.get('DIFFTWICE_HOME')) ?? (await $.env.get('AGENT_DUET_HOME')) ?? (await $.env.get('CODEX_DUET_HOME'))
    case 'AGY_HOME': return (await $.env.get('DIFFTWICE_AGY_HOME')) ?? (await $.env.get('AGENT_DUET_AGY_HOME')) ?? (await $.env.get('CODEX_DUET_AGY_HOME'))
  }
}

async function stateRoot($: EngineInterface) {
  const explicit = await twiceEnv($, 'HOME')
  if (explicit) return cache.root = explicit
  const xdg = await $.env.get('XDG_STATE_HOME')
  const home = await $.env.get('HOME')
  const base = xdg || `${home}/.local/state`
  // The same order as in scripts/config.mjs: sessions saved under an older name stay where they are.
  // Recheck on each tick: a runner can create the folder while this mod is already loaded.
  for (const name of ['difftwice', 'agent-duet', 'codex-duet']) {
    if ((await $.fs.stat(`${base}/${name}`).catch(() => null))?.kind === 'dir') return cache.root = `${base}/${name}`
  }
  return cache.root = `${base}/difftwice`
}

// Publish before the first runner starts, including on an installation without a state directory.
async function publishLanguage($: EngineInterface, code: string) {
  const root = await stateRoot($)
  const write = async (dir: string, name: string) => {
    const stat = await $.fs.stat(dir).catch(() => null)
    // The state root itself may be a migration link. Do not follow links below it.
    if (stat && dir !== root && (stat.kind !== 'dir' || stat.isLink)) return
    if (!stat && (await $.process.run(['mkdir', '-p', '--', dir])).exitCode !== 0) return
    const file = `${dir}/${name}`
    const entry = await $.fs.stat(file).catch(() => null)
    if (!entry || (entry.kind === 'file' && !entry.isLink)) await $.fs.write(file, code)
  }
  await write(root, 'pane-language').catch(() => {})
  if (validSessionId(mySessionId)) await write(`${root}/.pane-languages`, mySessionId)
}

// The engine keeps one pane per id, and opening an id it already holds only retitles it: a pane the
// surface keeps out of sight (a hidden side area, a tab behind another) would stay there. When the
// person asks for the pane, one that is held open is closed first and opened anew.
async function showPane($: EngineInterface, focus = false) {
  // An engine without panes() gets the plain open.
  const held = await Promise.resolve().then(() => $.ui.panes()).catch(() => [])
  if (held.some((pane) => pane.id === PANE)) await $.ui.close({ id: PANE }).catch(() => {})
  return $.ui.open({ id: PANE, title: TITLE, ...(focus ? { focus: true } : {}) })
}

// A press has no reply to carry the answer: say why the pane is not on screen.
async function pressPane($: EngineInterface) {
  await leaveDemo($)
  const opened = await showPane($)
  if (opened?.isPlaced === false) $.ui.toast(locale.paneWaiting(opened.reason))
}

// A short name for a task in lists and toasts: a build's branch, a review's repository or files.
function labelOf(st: any) {
  if (st.kind === 'build') return String(st.subject?.branch ?? st.id).replace(/^(?:difftwice|agent-duet|codex-duet)\//, '')
  if (st.kind === 'audit') return clip(oneLine(st.subject?.title) || locale.audit, 50)
  if (st.kind === 'code') return String(st.cwd ?? st.id).split('/').filter(Boolean).pop() ?? st.id
  return (st.subject?.paths ?? []).map((p: string) => String(p).split('/').pop()).join(', ') || st.id
}

// Failed turns may still hold the lock while the runner exits, without another ledger update.
async function aliveOf($: EngineInterface, root: string, s: { id: string; mtimeMs: number; st: any }, now: number) {
  const failed = s.st.phase === 'codex-failed'
  if (failed && !isMine(s.st)) return null
  if (!failed && s.st.phase !== 'awaiting-codex' && s.st.phase !== 'queued') return null
  const known = liveness.get(s.id)
  if (!failed && known && known.mtimeMs === s.mtimeMs && now - known.checkedAt <= 5000) return known
  const raw = Number(await $.fs.read(`${root}/${s.id}/lock`).catch(() => ''))
  const pid = Number.isSafeInteger(raw) && raw > 1 ? raw : 0
  const attempt = s.st.pending?.startedAt ?? s.st.pending?.queuedAt ?? s.st.updatedAt
  const gone = !pid || !await matchesRunner($, String(pid), s.id, Date.parse(attempt)).catch(() => false)
  const next = { pid, gone, checkedAt: now, mtimeMs: s.mtimeMs }
  if (!failed) liveness.set(s.id, next)
  return next
}

// Codex's live events for a running turn, re-read when the file grows. $.fs.read stops at 4 MiB, so a longer
// stream is read from its end, with what fell out of that window kept from before and the commands counted
// by grep over the whole file.
async function digestOf($: EngineInterface, root: string, s: { id: string; st: any }) {
  if (s.st.phase !== 'awaiting-codex') return null
  const file = `${root}/${s.id}/round-${s.st.pending?.round}.events.jsonl`
  const known = digests.get(s.id)
  const stat = await $.fs.stat(file).catch(() => null)
  if (!stat) return known?.digest ?? null
  const key = `${file}:${stat.size}:${stat.mtimeMs}`
  if (known?.key === key) return known.digest
  let digest: Digest
  if (stat.size < BIG_STREAM) {
    digest = { ...digestEvents(String(await $.fs.read(file))), fileAt: stat.mtimeMs }
  } else {
    const end = (await $.process.run(['tail', '-c', String(STREAM_TAIL), file])).stdout
    const head = (await $.process.run(['head', '-n', '1', file])).stdout
    const counted = (await $.process.run(['grep', '-c', '"type":"item.completed","item":{"id":"[^"]*","type":"command_execution"', file])).stdout
    const recent = digestEvents(end.slice(end.indexOf('\n') + 1)) // the first line is cut
    const before = known?.digest
    digest = {
      ...recent,
      narration: recent.narration || before?.narration || '',
      narrationAt: recent.narration ? recent.narrationAt : before?.narrationAt ?? null,
      plan: recent.plan.length ? recent.plan : before?.plan ?? [],
      commands: Number(counted.trim()) || recent.commands,
      threadId: digestEvents(head).threadId || before?.threadId || '',
      fileAt: stat.mtimeMs,
    }
  }
  digests.set(s.id, { key, digest })
  return digest
}

// Codex's own log of the thread (~/.codex/sessions/YYYY/MM/DD/rollout-…-<thread>.jsonl) grows while Codex thinks
// in silence, when its event stream says nothing: its mtime is the sign of life. The runner remembers the path
// (st.codex.rollout); else it is looked for among the latest days, once a minute until found.
const codexLogs = new Map<string, { path: string; triedAt: number }>()
async function codexLogOf($: EngineInterface, st: any, threadId: string, now: number) {
  if (!threadId) return ''
  const known = codexLogs.get(threadId)
  if (known && (known.path || now - known.triedAt < 60_000)) return known.path
  let found = String(st.codex?.rollout ?? '').endsWith(`-${threadId}.jsonl`) ? String(st.codex.rollout) : ''
  if (!found) {
    const home = (await $.env.get('CODEX_HOME')) || `${await $.env.get('HOME')}/.codex`
    const below = async (dir: string) => (await $.fs.list(dir).catch(() => []))
      .filter((e) => e.kind === 'dir' && /^\d+$/.test(e.name)).map((e) => `${dir}/${e.name}`).sort().reverse()
    const days: string[] = []
    for (const year of await below(`${home}/sessions`)) {
      for (const month of await below(year)) {
        days.push(...await below(month))
        if (days.length >= 10) break
      }
      if (days.length >= 10) break
    }
    for (const day of days.slice(0, 10)) {
      const hit = (await $.fs.list(day).catch(() => [])).find((e) => e.name.endsWith(`-${threadId}.jsonl`))
      if (hit) {
        found = `${day}/${hit.name}`
        break
      }
    }
  }
  codexLogs.set(threadId, { path: found, triedAt: now })
  return found
}

async function logAtOf($: EngineInterface, st: any, digest: Digest | null, now: number) {
  if (st.engine === 'agy') {
    const threadId = digest?.threadId || st.pending?.threadId || st.codex?.threadId
    if (!threadId) return null
    const home = (await twiceEnv($, 'AGY_HOME')) || `${await $.env.get('HOME')}/.gemini/antigravity-cli`
    const db = `${home}/conversations/${threadId}.db`
    const stats = await Promise.all([db, `${db}-wal`].map((file) => $.fs.stat(file).catch(() => null)))
    return Math.max(...stats.map((stat) => stat?.mtimeMs ?? 0)) || null
  }
  const file = await codexLogOf($, st, digest?.threadId ?? '', now)
  return file ? (await $.fs.stat(file).catch(() => null))?.mtimeMs || null : null
}

function lastBuildCheck(st: any) {
  // Older runners filled in this placeholder when a revise omitted its check.
  return st.rounds?.findLast(({ verdict, request_check: check }: any) => verdict && check
    && !(verdict === 'revise' && check.status === 'unclear' && check.notes === '(not reported)'))
}

// Mirror requestGaps in the runner for saved ledgers, including stops from older versions.
function continuationGaps(st: any, last: any): TwiceView['requestChecks'] {
  const ruling = st.requestRuling?.round
  const uncovered = (round: number) => !Number.isFinite(ruling) || round > ruling
  const name = engineName(st)
  const build = st.kind === 'build'
  const check = (who: string, round: number, raw: any) => {
    const valid = typeof raw?.notes === 'string' && (['matches', 'narrowed', 'unclear'].includes(raw.status)
      || (!build && raw.status === 'no-brief'))
    return { who, round, status: valid ? raw.status : 'unclear', notes: valid ? oneLine(raw.notes) : locale.notReported }
  }
  if (build) {
    const review = lastBuildCheck(st)
    if (!st.brief && !last?.author?.request_check && !review) return []
    const raw = review?.request_check
    const owner = raw?.owner === true && ['matches', 'narrowed-accepted'].includes(raw.status)
      && typeof raw.notes === 'string' && raw.notes.trim()
    return [check(name, last?.n, last?.author?.request_check), ...(!review || owner ? [] : [check('Claude', review.n, raw)])]
      .filter(c => uncovered(c.round) && c.status !== 'matches')
  }
  const decisive = st.rounds?.findLast((r: any) => uncovered(r.n) && typeof r.request_check?.notes === 'string'
    && ['matches', 'narrowed'].includes(r.request_check.status))
  if (decisive?.request_check.status === 'narrowed') return [check(name, decisive.n, decisive.request_check)]
  const latest = check(name, last?.n, last?.request_check)
  return st.brief && last && uncovered(last.n) && latest.status === 'unclear' ? [latest] : []
}

function requestChecksFor(st: any, lastTurn?: any): TwiceView['requestChecks'] {
  if (isContinuation(st)) return continuationGaps(st, lastTurn)
  const decidingRounds = isRequestDecision(st) ? st.decision.requestCheckRounds : undefined
  const roundByNumber = (number: number) => st.rounds?.findLast((turn: any) => turn.n === number)
  const implementer = decidingRounds ? roundByNumber(decidingRounds.implementer) : lastTurn
  const reviewer = decidingRounds ? roundByNumber(decidingRounds.reviewer)
    : st.kind === 'build' ? lastBuildCheck(st) : lastTurn
  const name = engineName(st)
  const checks = [
    ...(st.kind === 'build' ? [{ who: name, check: implementer?.author?.request_check, round: decidingRounds?.implementer }] : []),
    { who: st.kind === 'build' ? 'Claude' : name, check: reviewer?.request_check, round: decidingRounds?.reviewer },
  ].filter(({ check, round }) => check?.status || round !== undefined)
    .map(({ who, check, round }) => ({
      who, round, status: check?.status ?? 'unclear', notes: oneLine(check?.notes),
      options: outcomePair('require', check?.require, 'accept', check?.accept),
    }))
  if (st.kind === 'build' && decidingRounds && st.decision.requestCheckSource === 'reviewer') checks.reverse()
  return checks
}

const lastTurnOf = (st: any) => (st.rounds ?? []).findLast((r: any) => r.kind !== 'post-approval' && r.kind !== 'snapshot-recovery')

// A worktree-only round can follow the delegate's last verification.
type PaneView = TwiceView & { verificationRound?: number }

function buildView(st: any, now: number, live: Liveness | null, digest: Digest | null, queuedAhead: number | null, logAt: number | null = null): PaneView {
  const runningRound: number | null = st.phase === 'awaiting-codex' ? st.pending?.round ?? null : null
  const isQueued = st.phase === 'queued'
  const since = runningRound ? st.pending?.startedAt : isQueued ? st.pending?.queuedAt : null
  const raw = Object.values(st.issues ?? {}) as any[]
  const issues: TwiceIssue[] = raw
    .map((i) => ({
      id: String(i.id),
      severity: String(i.severity),
      title: oneLine(i.title),
      status: String(i.status),
      parked: Boolean(i.parked),
      disputes: i.disputes ?? 0,
      failedFixes: i.failedFixes,
      recheck: i.status === 'resolved' && Array.isArray(i.recheck?.checks) && i.recheck.checks.length
        && i.recheck.checks.every((c: any) => typeof c?.command === 'string') ? i.recheck : undefined,
      lastAction: i.author?.action ?? null,
      answerRound: i.author?.round,
      codexReply: oneLine(i.codexReply || (i.recheck?.checks?.length ? '' : i.body)),
      authorNote: oneLine(i.author?.note),
      plain: oneLine(i.plain),
      authorPlain: oneLine(i.author?.plain),
      choices: issueChoices(i, st.kind === 'build'),
      quoteCheck: i.quoteCheck,
    }))
    .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open')
      || (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0)
      || Number(a.id.slice(1)) - Number(b.id.slice(1)))
  // In a review Claude is the author and Codex reviews; in a build it is the other way round.
  const name = engineName(st)
  const roles = st.kind === 'build' ? { author: name, reviewer: 'Claude' } : { author: 'Claude', reviewer: name }
  const authorKey = st.kind === 'build' ? 'codex' : 'claude'
  const answers = raw.flatMap((i) => (i.history ?? []).filter((h: any) => h.by === authorKey))
  const count = (action: string) => answers.filter((h: any) => h.action === action).length
  const lastTurn = lastTurnOf(st)
  const attempt = st.phase === 'codex-failed' ? st.pending : lastTurn
  const allSubmitted = attempt?.turnAttempts?.every((a: any) => a.submitted === true)
  return {
    id: st.id,
    engine: st.engine === 'agy' ? 'agy' : 'codex',
    kind: st.kind,
    label: labelOf(st),
    cwd: st.cwd,
    project: projectOf(st),
    owner: st.owner ?? null,
    isMine: isMine(st),
    updatedAt: st.updatedAt,
    // recorded by the runner when a turn starts; a session from before that knows only its own choice
    codexModel: (st.phase === 'awaiting-codex' || st.phase === 'codex-failed' ? st.pending?.codexModel : null)
      ?? lastTurn?.codexModel
      ?? { model: st.codex?.model ?? null, effort: st.codex?.effort ?? null, fromConfig: [] },
    subject: st.kind === 'build'
      ? `${tail(st.subject.repo)} → ${st.subject.branch}`
      : st.kind === 'audit' ? `${tail(st.cwd)} · ${oneLine(st.subject?.title)}`
      : st.kind === 'code' ? `${tail(st.cwd)} (git)` : (st.subject?.paths ?? []).map(tail).join(', '),
    // an audit's result: what Codex found, read-only, with nothing to negotiate
    findings: (st.findings ?? []).map((f: any) => ({
      id: String(f.id), severity: String(f.severity), title: oneLine(f.title), location: oneLine(f.location),
    })),
    result: oneLine(st.audit?.summary),
    outcome: storedResult(st),
    roles,
    round: st.round ?? 0,
    maxRounds: st.maxRounds ?? 10,
    phase: st.phase,
    isActive: isRunning(st, now),
    runningRound,
    attemptAt: since ?? null,
    isQueued,
    queuedAhead: isQueued ? queuedAhead : null,
    elapsedMs: since ? now - Date.parse(since) : 0, // Codex's time on the turn, or the wait in the queue
    pid: live?.pid ?? 0,
    stopRequests: !!st.pending?.stopRequests,
    isProcessGone: Boolean(live?.gone && (st.phase === 'awaiting-codex' || isQueued)),
    failureAction: st.phase === 'codex-failed' && isMine(st) && live?.gone
      ? (st.kind === 'build' ? 'hide' : 'dismiss') : null,
    failure: st.phase === 'codex-failed' ? oneLine(st.pending?.error) : '',
    errorKind: st.phase === 'codex-failed' ? st.pending?.errorKind : undefined,
    turnChanges: allSubmitted ? undefined : attempt?.turnChanges,
    turnChangesTotal: allSubmitted ? undefined : attempt?.turnChangesTotal,
    decision: st.decision
      ? { action: st.decision.action, cause: st.decision.cause, reason: oneLine(st.decision.reason), issues: st.decision.issues ?? [],
          question: st.decision.question, unrechecked: st.decision.unrechecked, stuck: st.decision.stuck }
      : null,
    roundMinutes: medianMinutes(st.rounds ?? []),
    requestChecks: requestChecksFor(st, lastTurn),
    verification: st.kind === 'audit' ? null : paneVerification(lastTurn?.verification),
    verificationRound: lastTurn?.n,
    readOnlyViolations: (st.readOnlyViolations ?? (st.rounds ?? []).flatMap((r: any) =>
      (r.readOnlyViolations ?? []).map((violation: any) => ({ ...violation, round: violation.round ?? r.n }))))
      .map((violation: any) => ({ ...violation, path: oneLine(violation.path) })),
    issues,
    rounds: delegateRounds(st),
    activity: digest?.activity ?? [],
    current: digest?.current ?? '',
    narration: digest?.narration ?? '',
    narrationAgeMs: digest?.narrationAt ? now - digest.narrationAt : null,
    quietMs: digest?.fileAt ? now - digest.fileAt : null,
    logAgeMs: logAt ? now - logAt : null,
    plan: digest?.plan ?? [],
    commands: digest?.commands ?? 0,
    score: {
      fixed: count('fixed'),
      disputed: count('disputed'),
      conceded: raw.filter((i) => i.status === 'withdrawn' && i.author?.action === 'disputed' && !(st.kind === 'build' && i.ownerRuled)).length,
      parked: count('needs-user'),
      ownerDecided: st.kind === 'build' ? raw.filter((i) => i.ownerRuled).length : count('owner-decided'),
    },
  }
}

// Ownerless reviews count as ours in windows of their project.
const isMine = (st: any) => !st.owner || owns(sessions, st)
const isRunning = (st: any, now: number) => ACTIVE_PHASES.includes(st.phase) && now - Date.parse(st.updatedAt) < ACTIVE_MS
// The pane keeps this session's unanswered decisions after the activity window expires.
const awaitsMyDecision = (st: any) => st.phase === 'escalated' && owns(sessions, st)
const activeInPane = (view: TwiceView) => view.isActive || (view.phase === 'escalated' && !!view.owner && view.isMine)

const objectId = (id: unknown) => typeof id === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)
const countOfFiles = (n: number) => Number.isSafeInteger(n) && n >= 0
const listedPaths = (list: any): list is TwicePaths => countOfFiles(list?.count) && Array.isArray(list.paths)
  && list.paths.length === Math.min(20, list.count) && list.paths.every((p: unknown) => typeof p === 'string' && p.length)

function commitRecord(c: any): c is TwiceCommit {
  return objectId(c?.head) && typeof c.at === 'string' && Number.isFinite(Date.parse(c.at)) && typeof c.single === 'boolean'
    && countOfFiles(c.total) && countOfFiles(c.same) && [c.left, c.stale, c.other, c.outside].every(listedPaths)
    && c.same + c.left.count + c.stale.count + c.other.count === c.total && (c.single || !c.outside.count)
    && (c.total ? c.left.count < c.total : !c.single) && (c.away === undefined || (listedPaths(c.away) && c.away.count > 0))
}

const settled = (c?: TwiceCommit | null) => !!c && c.same === c.total
function wrongCommit(view: TwiceView) {
  const c = view.comparison?.commit
  return c && (c.stale.count || c.other.count) ? c : null
}

function recentMismatch({ st }: SessionFile, now: number) {
  const c = st.approval?.commit
  return st.kind === 'code' && st.phase === 'done' && st.approval?.head !== undefined
    && commitRecord(c) && (c.stale.count || c.other.count) && now - Date.parse(c.at) < RECENT_MS
}

// Code reviews store the real checkout root. A later review there takes over
// future commits, unless the owner closed it.
const started = (s: SessionFile) => Date.parse(s.st.createdAt) || Date.parse(s.st.updatedAt) || s.mtimeMs
function newestCode(seen: SessionFile[]) {
  const latest = new Map<string, SessionFile>()
  for (const s of seen) {
    const { id, st } = s
    if (st.kind !== 'code' || st.phase === 'discarded' || id !== st.id || !reviewId(id) || typeof st.cwd !== 'string' || !st.cwd) continue
    const previous = latest.get(st.cwd)
    if (!previous || started(s) > started(previous)) latest.set(st.cwd, s)
  }
  return latest
}

function comparison(s: SessionFile, latest: Map<string, SessionFile>, now: number): TwiceComparison | undefined {
  const { id, st } = s
  const a = st.approval
  if (st.kind !== 'code' || st.phase !== 'done' || st.id !== id || !reviewId(id)
    || (a?.head !== null && !objectId(a?.head)) || typeof a.at !== 'string' || !Number.isFinite(Date.parse(a.at))) return
  const commit = commitRecord(a.commit) ? a.commit : null
  const current = latest.get(st.cwd) === s
  const result: TwiceComparison = { approvedAt: a.at, isAccepted: a.by === 'owner', canVerify: current && (!settled(commit) || !!commit?.away), commit, running: comparing.has(id) }
  const recent = lastComparison
  if (current && recent?.id === id && recent.approvedAt === a.at && recent.commitAt === commit?.at && now - recent.at < RECENT_MS) {
    result.answer = { ageMs: now - recent.at, files: recent.files, error: recent.error, place: recent.place }
  }
  return result
}

// Older runners could leave parked issues off the last decision. Use the same
// list when drawing the card, tracking its picks and rechecking it before send.
function parseLedger(raw: unknown) {
  const st = JSON.parse(String(raw))
  if (st.phase === 'escalated' && st.decision?.action === 'escalate' && isLimitDecision(st)
    && !isRequestDecision(st) && Array.isArray(st.decision.issues)) {
    const ids = st.decision.issues
    for (const id of Object.keys(st.issues ?? {})) {
      const issue = st.issues[id]
      if (issue.status === 'open' && issue.parked && !ids.includes(id)) ids.push(id)
    }
  }
  const d = st.decision
  if (st.phase === 'escalated' && d?.action === 'escalate' && !isRequestDecision(st) && !d.question) {
    // Before 0.21, empty approvals with a scope gap had no request-check cause.
    const emptyRevise = !d.issues?.length && (d.cause || st.rounds?.at(-1)?.verdict === 'revise')
    const old = d.cause === 'policy' && /^(stall|deadlock):/.exec(d.reason ?? '')?.[1]
    if (old) d.cause = old
    if (emptyRevise || d.issues?.some((id: string) => {
      const i = st.issues?.[id]
      return i && !contested(i.parked, i.author?.action)
    })) d.question = 'continue'
  }
  return st
}

// Creation order cannot tell us which builds are still active. Stat each ledger with bounded
// concurrency, keeping its parsed state until the file changes or its directory disappears.
async function scanSessions($: EngineInterface, root: string, forTurn = false) {
  let entries: { name: string; kind: string }[] = []
  try {
    entries = await $.fs.list(root)
  } catch (err) {
    if (!String(err).includes('ENOENT')) throw err
  }
  const dirs = entries.filter((entry) => entry.kind === 'dir' && !entry.name.startsWith('.'))
  const files = new Set<string>()
  const seen: SessionFile[] = []
  const unreadable = new Set<string>()
  let error = ''
  const scan = async ({ name: id }: { name: string }) => {
    const file = `${root}/${id}/state.json`
    let stat
    try {
      stat = await $.fs.stat(file)
    } catch (err) {
      if (!String(err).includes('ENOENT')) unreadable.add(id)
      return
    }
    if (stat?.kind !== 'file') return
    files.add(file)
    let known = states.get(file)
    if (!known || known.mtimeMs !== stat.mtimeMs || known.size !== stat.size) {
      try {
        known = { id, mtimeMs: stat.mtimeMs, size: stat.size, st: parseLedger(await $.fs.read(file)), claudeTokens: known?.claudeTokens }
        if (!forTurn) states.set(file, known)
      } catch (err) {
        unreadable.add(id)
        error ||= `${id}: ${String((err as Error)?.message ?? err)}`
      }
    }
    if (known) seen.push(known)
  }
  for (let start = 0; start < dirs.length; start += 20) {
    await Promise.all(dirs.slice(start, start + 20).map(scan))
  }
  if (!forTurn) {
    for (const file of states.keys()) if (!files.has(file)) states.delete(file)
  }
  // Persisting a comparison changes the file's mtime, not the age of the task.
  const activity = (s: SessionFile) => s.st.phase === 'done' && typeof s.st.updatedAt === 'string'
    ? Date.parse(s.st.updatedAt) || s.mtimeMs : s.mtimeMs
  return { seen: seen.sort((a, b) => activity(b) - activity(a) || b.id.localeCompare(a.id)), error, unreadable }
}

// Refresh only the ledger part of tick for a new turn. It can start even
// while the pane is checking processes or reading logs. A parallel scan may
// reuse parsed ledgers, but must not overwrite the pane's cache.
async function tickLedgers($: EngineInterface, forTurn: boolean) {
  // Start the id lookup alongside the disk snapshot. Even a slow host must
  // not move the snapshot past Claude's first command of the turn.
  const identity = refreshWindow($)
  const root = (forTurn && cache.root) || await stateRoot($)
  const [now, scan, ids] = await Promise.all([$.clock.now(), scanSessions($, root, forTurn), identity])
  return { root, now, ids, ...scan }
}

function refreshLedgers($: EngineInterface, forTurn = false) {
  const previous = waiting
  const ledgers = tickLedgers($, forTurn)
  const ready = ledgers.then(({ root, now, ids, seen, unreadable }) => {
    if (forTurn && previous.some(task => unreadable.has(task.id))) return undefined
    const tasks: WaitingTask[] = []
    if (!validSessionId(ids.current)) return tasks
    for (const { id, st } of seen) {
      if (id !== st.id || !validSessionId(id) || !owns(ids, st) || !related(ids, st.owner) || st.kind === 'audit') continue
      // The runner may have advanced while this scan was in flight. A
      // ledger newer than the turn cannot establish a new attribution.
      if (forTurn && Date.parse(st.updatedAt) > now) {
        const earlier = previous.find(task => task.id === id && task.root === root)
        if (earlier) tasks.push(earlier)
      } else if (CLAUDE_PHASES.includes(st.phase) && isRunning(st, now) && Number.isSafeInteger(st.round) && st.round > 0) {
        tasks.push({ root, id, owner: st.owner, round: st.round })
      }
    }
    const current = tasks.filter(task => task.owner === ids.current)
    return current.length ? current : tasks
  }).catch(() => undefined)
  const snapshot = { previous, ready }
  currentScan = snapshot
  void ready.then(tasks => {
    // Older reads may finish later. Each turn keeps its own promise.
    if (currentScan !== snapshot) return
    if (tasks) waiting = tasks
    currentScan = undefined
  })
  return { ledgers, snapshot }
}

// A build runs in a separate worktree. Its project is the repository Claude started it from.
const projectOf = (st: any): string => (st.kind === 'build' && st.subject?.repo) || st.cwd || ''

// The project a folder belongs to: its Git repository, shared by all its worktrees, or outside Git the folder itself.
// A plain folder that only holds repositories is not their project.
type Project = { folder: string; repository: string; checkout: string; gitDir: string }
async function projectAt($: EngineInterface, path: string): Promise<Project> {
  const folder = await canonical($, path) // older ledgers may spell it through a symlink
  for (let dir = folder; dir; dir = dir.slice(0, dir.lastIndexOf('/'))) {
    const git = await $.fs.stat(`${dir}/.git`).catch(() => null)
    if (!git) continue
    // A linked worktree has a file here: "gitdir: /repo/.git/worktrees/name".
    const link = git.kind === 'file' ? String(await $.fs.read(`${dir}/.git`).catch(() => '')) : ''
    // Compare the shared Git directory: a submodule's own worktrees point under .git/modules/<name>.
    const [, own, main] = /^gitdir:\s*((.+?)(?:\/worktrees\/[^/\n]+)?)\s*$/m.exec(link) ?? []
    const from = (path?: string) => !path ? `${dir}/.git` : path.startsWith('/') ? path : `${dir}/${path}`
    return { folder, checkout: dir, gitDir: from(own), repository: await canonical($, from(main)) }
  }
  return { folder, repository: '', checkout: '', gitDir: '' }
}
const sameProject = (a: Project, b: Project) =>
  a.repository || b.repository ? a.repository === b.repository : sameTree(a.folder, b.folder)

// Empty on a detached HEAD, and with reftable, whose HEAD file names no real branch.
async function branchAt($: EngineInterface, { gitDir }: Project) {
  const head = String(await $.fs.read(`${gitDir}/HEAD`).catch(() => ''))
  return /^ref: refs\/heads\/(?!\.invalid$)(.+)$/m.exec(head)?.[1] ?? ''
}

// Resolve each project once, but read the window's current folder on every poll because the user can change it.
const projects = new Map<string, Project>()
let windowFolder = ''
async function currentFolder($: EngineInterface) {
  // Some hosts give us a folder only at session.start. Never fall back to showing every project.
  try { windowFolder = await $.session.cwd() || windowFolder } catch {}
  return windowFolder
}
async function localSessions($: EngineInterface, seen: SessionFile[]) {
  const cwd = await currentFolder($)
  const here = cwd && await projectAt($, cwd)
  const local: SessionFile[] = []
  for (const s of seen) {
    if (s.st.owner && isMine(s.st)) {
      local.push(s)
      continue
    }
    const project = projectOf(s.st)
    if (!here || !project || typeof project !== 'string') continue
    if (!projects.has(project)) projects.set(project, await projectAt($, project))
    if (sameProject(projects.get(project)!, here)) local.push(s)
  }
  return local
}

// Which of them this Claude session shows: its own while it runs; else one that runs in another window (the
// pane shows it, nothing announces it); else its own last one; else whatever ran last. A discarded task can
// still be picked from the list, but never becomes the default.
function pickSession(seen: SessionFile[], now: number, latest: Map<string, SessionFile>) {
  return seen.find((s) => isMine(s.st) && (isRunning(s.st, now) || awaitsMyDecision(s.st)))
    ?? seen.find((s) => !isMine(s.st) && isRunning(s.st, now))
    ?? seen.find((s) => isMine(s.st) && latest.get(s.st.cwd) === s && recentMismatch(s, now))
    ?? seen.find((s) => s.st.phase !== 'discarded' && isMine(s.st))
    ?? seen.find((s) => s.st.phase !== 'discarded')
    ?? null
}

// The task this window has started since the demo opened, if any. Its own id, owner and creation prove that. A command's
// text, a changed file or any running task do not: an older review moves on, another window works in the same folder.
// A session is `starting` until its checks pass, and a refused start leaves none.
function startedSince(demo: TwiceDemo, seen: SessionFile[]) {
  return seen.filter(({ id, st }) => st.owner && isMine(st) && !['starting', 'discarded'].includes(st.phase)
    && !demo.known?.includes(id) && Date.parse(st.createdAt) >= demo.since) // an older ledger can turn up late
    .sort((a, b) => started(b) - started(a))[0]
}

// The task that has just taken the pane from the demo. Without a Codex sign-in the runner refuses the start only after its
// first moments and removes the session. Then the demo comes back as the person left it, over the task picked before it.
let handover: { id: string; demo: TwiceDemo; focus: string; at: number } | undefined
async function refusedStart($: EngineInterface, seen: SessionFile[], unreadable: Set<string>, now: number) {
  const { id = '', demo, focus = '', at = 0 } = handover ?? {}
  const task = seen.find((s) => s.id === id)
  if (!demo || task || unreadable.has(id)) {
    if (task?.st.round || now - at > 60_000) handover = undefined
    return
  }
  handover = undefined
  // The person may have picked another task or opened the demo again.
  const picked = await read($, focusAtom)
  if (now - at > 60_000 || (picked && picked !== id)) return
  await update($, focusAtom, () => rememberedFocus = focus)
  await update($, demoAtom, (current) => current ?? demo)
}

async function setDiag($: EngineInterface, diag: TwiceDiag) {
  if (JSON.stringify(await read($, diagAtom)) !== JSON.stringify(diag)) await update($, diagAtom, () => diag)
}

// What the pane last read, one line beside the sessions, for debugging the mod from a shell.
async function trace($: EngineInterface, root: string, note: object) {
  const text = JSON.stringify(note)
  if (text === lastTrace) return
  lastTrace = text
  await $.fs.write(`${root}/.ui-trace.json`, `${text}\n`).catch(() => {})
}

// A busy disk must not stall a turn or the hooks that share the pane's poll.
// The deadline limits the wait, never cancels a pending read or write.
async function observeUsage($: EngineInterface, work: Promise<unknown>) {
  await Promise.race([work, $.clock.sleep(50)]).catch(() => {})
}

// Keep showing the last count while a read is in flight. Only a completed
// lookup can clear it. A late read belongs to this ledger revision alone.
async function paneUsage($: EngineInterface, root: string, session: SessionFile) {
  session.readingTokens ??= claudeTotal($, root, session.st).catch(() => undefined).then(total => {
    session.claudeTokens = total
    session.readingTokens = undefined
  })
  await observeUsage($, session.readingTokens)
  return session.claudeTokens
}

// One read at a time; a caller that needs fresh state (the Stop hold) waits for the read in flight.
function tick($: EngineInterface) {
  ticking ??= readSession($).finally(() => {
    ticking = null
  })
  return ticking
}

// A command or a hook may have arrived after the running poll read its ledgers.
async function freshTick($: EngineInterface) {
  if (ticking) await ticking
  return tick($)
}

async function readSession($: EngineInterface) {
  // Keep the last known guard on a failed scan. A command that just closed
  // a review must only promise Git access on its own complete scan.
  let guard = { ...lastGuard, complete: false }
  try {
    const { root, now, seen, error, unreadable } = await refreshLedgers($).ledgers
    guard = lastGuard = { root, candidates: guardCandidates(seen, now), complete: !unreadable.size }
    const hidden = await read($, hiddenFailuresAtom)
    await syncEscalations($, seen)
    // Places in the queue, across every owner: the runner serves waiting turns in the order they queued.
    const queue = seen
      .filter((s) => s.st.phase === 'queued')
      .sort((a, b) => String(a.st.pending?.queuedAt).localeCompare(String(b.st.pending?.queuedAt)))
      .map((s) => s.id)
    // This session's tasks in play: running, waiting on someone, or finished a moment ago.
    // Keep an entry only while the same failed ledger is on disk. A retry can
    // end in the same round and phase between two polls, with a new updatedAt.
    const hiddenIds = new Set(seen.filter(({ id, st }) => hidden[id] && hidden[id] === st.updatedAt
      && st.kind === 'build' && st.phase === 'codex-failed' && isMine(st)).map(({ id }) => id))
    if (hiddenIds.size !== Object.keys(hidden).length) {
      await update($, hiddenFailuresAtom, (all) => hiddenFailures = Object.fromEntries(Object.entries(all)
        .filter(([id, at]) => hiddenIds.has(id) || at !== hidden[id])))
    }
    for (const { id, st } of seen) if (!isMine(st)) announced.delete(id)
    const latest = newestCode(seen)
    const local = await localSessions($, seen)
    const owned = local.filter((s) => isMine(s.st))
    const replaced = replacedFailures(owned)
    const visible = local.filter((s) => !hiddenIds.has(s.id) && !replaced.has(s.id))
    let recent = 0
    const mine = owned.filter((s) => isRunning(s.st, now) || awaitsMyDecision(s.st)
      || (now - Date.parse(s.st.updatedAt) < RECENT_MS && recent++ < 30)
      || recentMismatch(s, now))
    const picked = pickSession(visible, now, latest)
    await refusedStart($, seen, unreadable, now)
    let focus: string = (await read($, focusAtom)) ?? ''
    const previousFocus = lastList.find(v => v.id === focus)
    const replacement = replaced.get(focus)
    const newReview = replacement && mine.some(s => s.id === replacement.id)
      && !lastList.some(v => v.id === replacement.id && v.phase !== 'starting')
    const justClosed = previousFocus?.phase !== 'discarded' && seen.some(s => s.id === focus && s.st.phase === 'discarded')
    if (hiddenIds.has(focus) || (previousFocus && (newReview || justClosed))) focus = await dropPick($, focus)
    const demo = await read($, demoAtom)
    const begun = demo && startedSince(demo, visible)
    // The new task takes the pane the way it would without a demo. Picking it here would hold the pane, Stop and verify on
    // it after the next one starts: only the person picks a task to stay.
    const earlier = focus
    if (begun) focus = await dropPick($, focus)
    const detailed = new Set([picked?.id, focus].filter(Boolean))
    const viewOf = async (s: SessionFile) => {
      const ahead = queue.indexOf(s.id)
      const digest = detailed.has(s.id) ? await digestOf($, root, s) : null
      const logAt = detailed.has(s.id) && s.st.phase === 'awaiting-codex' ? await logAtOf($, s.st, digest, now) : null
      const view = buildView(s.st, now, await aliveOf($, root, s, now), digest, ahead >= 0 ? ahead : null, logAt)
      view.comparison = comparison(s, latest, now)
      const newer = replaced.get(s.id)
      if (newer) {
        view.superseded = true
        // The newer review leads. If two rounds overlap, still count a
        // failure that happened while the other was running or queued.
        view.isActive &&= inProgress(newer) && Date.parse(view.updatedAt) >= newer.attemptAt
      }
      if (detailed.has(s.id) && view.id === s.id && view.round && view.kind !== 'audit') {
        view.claudeTokens = await paneUsage($, root, s)
      }
      if (!view.owner) view.project = projects.get(view.project)?.folder ?? await canonical($, view.project)
      return view
    }
    const list: TwiceView[] = []
    for (const s of mine) list.push(await viewOf(s))
    const view = picked ? list.find((v) => v.id === picked.id) ?? await viewOf(picked) : null
    const shown = list.find(v => v.id === focus) ?? view
    if (lastComparison && (shown?.id !== lastComparison.id || !shown.comparison?.answer)) lastComparison = undefined
    for (const id of [...digests.keys()]) if (!detailed.has(id)) digests.delete(id)
    lastList = list
    const visibleList = list.filter((v) => !hiddenIds.has(v.id))
    await publish($, view, visibleList)
    // Only the demo this read has seen: the person may have opened it again meanwhile, over that same task.
    if (begun && await leaveDemo($, demo.opening)) handover = { id: begun.id, demo, focus: earlier, at: now }
    await setDiag($, { root, error })
    await trace($, root, view ? { session: view.id, phase: view.phase, round: view.round, mine: view.isMine, tasks: visibleList.length } : { session: null })
  } catch (err) {
    // A half-written file or a vanished session is retried next tick; the pane shows what failed.
    const error = String((err as Error)?.message ?? err)
    await setDiag($, { root: cache.root, error }).catch(() => {})
    if (cache.root) await trace($, cache.root, { error }).catch(() => {})
  }
  return guard
}

async function publish($: EngineInterface, view: TwiceView | null, list: TwiceView[]) {
  // /clear resets the host atoms even if no ledger has changed.
  if (JSON.stringify(await read($, viewAtom)) !== JSON.stringify(view)) await update($, viewAtom, () => view)
  const shown = await read($, { plugin: 'difftwice', key: 'list' } as const)
  if (JSON.stringify(shown) !== JSON.stringify(list)) await update($, listAtom, () => list)
  await announce($, list.filter((v) => v.phase !== 'escalated' || v.isActive))
}

// A Codex round runs for minutes and the person looks away, so the moments that need them also sound.
// The app's sounds play from the app itself, never copied into the plugin; without the app, or once an
// update moves them, the plugin's synthesized cues play instead.
async function play($: EngineInterface, cue: Cue) {
  const file = `${APP_SFX}/${APP_SOUND[cue]}`
  const isThere = await $.fs.stat(file).then((st) => st.kind === 'file', () => false)
  const played = isThere ? await $.process.run(['afplay', file], { timeoutMs: 10_000 }).catch(() => null) : null
  if (played?.exitCode === 0) return
  await $.audio.play({ asset: `sounds/${cue}.wav` }).catch(() => {}) // no player at all: the toast still shows
}

// Every cue in turn, for the owner to hear what the review will sound like.
async function playAll($: EngineInterface) {
  for (const cue of CUE_ORDER) {
    await play($, cue)
    await $.clock.sleep(400)
  }
}

// Of the cues several tasks raise in one read, the one that matters most: the owner's decision, a
// failure, an end. One sound per read, so tasks that change together do not play over one another.
const CUE_RANK: Record<Cue, number> = { decision: 3, error: 2, done: 1 }
const loudest = (cues: Cue[]) => cues.reduce<Cue | null>((best, c) => (!best || CUE_RANK[c] > CUE_RANK[best] ? c : best), null)

// Auto-opened pane, toasts and sounds for every task this Claude session drives; another
// session's reviews stay silent here. With several tasks, each toast names its task.
async function announce($: EngineInterface, list: TwiceView[]) {
  const prefs: TwicePrefs = { ...DEFAULT_PREFS, ...(await read($, prefsAtom)) }
  if (!statusCleared) {
    $.ui.status(undefined)
    statusCleared = true
  }
  const isMany = list.filter((v) => v.isActive).length > 1
  const raised: Cue[] = []
  for (const view of list) raised.push(...await announceOne($, view, prefs, isMany ? `${view.label}: ` : ''))
  const sound = loudest(raised)
  if (sound && prefs.sound) void play($, sound)
}

// One task's change of phase: its toasts, and the cues it raises for announce to sound. A session seen for
// the first time is announced only if it changed a moment ago, so a reload or a fallback to an old review
// replays nothing.
async function announceOne($: EngineInterface, view: TwiceView, prefs: TwicePrefs, tag: string): Promise<Cue[]> {
  const raised: Cue[] = []
  // A retry can fail again between polls without changing the round.
  const attempt = view.phase === 'codex-failed' ? view.updatedAt
    : view.phase === 'escalated' ? isRequestDecision(view) ? 'request-check'
      : parkedFirst(view) ? `parked:${view.decision?.issues.join()}` : view.decision?.question ?? '' : ''
  const key = ownerEnded(view) ? `as-is:${view.round}` : `${view.phase}:${view.runningRound ?? view.round}:${attempt}`
  const before = announced.get(view.id)
  announced.set(view.id, key)
  // The runner died mid-turn (its phase still says running or queued): once per turn, never on a first look.
  const goneKey = view.isProcessGone ? `${view.id}:${view.runningRound ?? view.round}` : ''
  if (goneKey && !goneAnnounced.has(goneKey)) {
    goneAnnounced.add(goneKey)
    if (before !== undefined) {
      if (prefs.toasts) $.ui.toast(locale.toastGone(tag, view.runningRound ?? view.round + 1), { timeoutMs: 15000 })
      raised.push('error')
    }
  }
  if (key === before) return raised
  if (view.phase === 'awaiting-codex' && !openedFor.has(view.id)) {
    openedFor.add(view.id)
    void $.ui.open({ id: PANE, title: TITLE })
  }
  const isNews = before !== undefined || (await $.clock.now()) - Date.parse(view.updatedAt) < FRESH_MS
  if (!isNews) return raised
  const escalation = view.phase === 'escalated' ? escalationFor(view, await read($, escalationsAtom)) : undefined
  if (answered(view, escalation)) return raised
  const name = CUE_BY_PHASE[view.phase]
  if (name) raised.push(name)
  if (!prefs.toasts) return raised
  const open = view.issues.filter((i) => i.status === 'open' && !i.parked)
  const blocking = open.filter(isBlocking).length
  if (view.phase === 'awaiting-codex') {
    $.ui.toast(locale.toastStarted(tag, view.kind === 'audit', view.runningRound, engineName(view)))
  } else if (view.phase === 'queued') {
    $.ui.toast(locale.toastQueued(tag, view.round + 1, engineName(view)))
  } else if (view.phase === 'awaiting-review') {
    $.ui.toast(locale.toastReview(tag, view.round, engineName(view)), { timeoutMs: 8000 })
  } else if (view.phase === 'awaiting-author') {
    $.ui.toast(locale.toastAuthor(tag, view.round, open.length, blocking, engineName(view)), { timeoutMs: 8000 })
    if (!view.decision?.question && inConversation(view)) void $.prompt.suggest({ text: locale.continuePrompt })
  } else if (view.phase === 'escalated') {
    const message = isRequestDecision(view) ? `${tag}${locale.requestDecision} · ${paneCommand()}`
      : isContinuation(view) ? `${tag}${locale.continueQuestion(view.kind === 'build')} · ${paneCommand()}` : locale.toastEscalated(tag, escalationDetail(view, escalation))
    $.ui.toast(message, { timeoutMs: 15000 })
  } else if (view.phase === 'done' || ownerEnded(view)) {
    $.ui.toast(ownerEnded(view) ? tag + ownerEnding(view) : view.kind === 'audit'
      ? locale.toastAuditDone(tag, view.findings.length)
      : locale.toastReviewDone(tag, view.round, doneWarning(view)), { timeoutMs: 8000 })
  } else if (view.phase === 'codex-failed') {
    $.ui.toast(locale.toastFailed(tag, clip(view.failure, 80)), { timeoutMs: 15000 })
  }
  return raised
}

// ---------------------------------------------------------------- actions

async function legacyPrefs($: EngineInterface) {
  // $.store is scoped to the installed plugin id. Its JSON files are under
  // <plugin cache>/store; non-simple ids use a sanitized name and a hash suffix.
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${await $.env.get('HOME')}/.claude`
  const cache = (await $.env.get('CLAUDE_CODE_PLUGIN_CACHE_DIR')) || `${config}/plugins`
  const root = `${cache}/store`
  const files = (await $.fs.list(root).catch(() => []))
    .filter((f) => f.kind === 'file' && /^(?:agent|codex)-duet(?:_[a-zA-Z0-9_-]+-[a-f0-9]{12})?\.json$/.test(f.name))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
  for (const file of files) {
    try {
      const prefs = JSON.parse(String(await $.fs.read(`${root}/${file.name}`))).prefs
      if (prefs && typeof prefs === 'object' && !Array.isArray(prefs)) return prefs as Partial<TwicePrefs>
    } catch {} // one damaged legacy store must not prevent the plugin from starting
  }
  return undefined
}

// A hot reload can bring the new plugin name into an open window. What the window knew as agent-duet
// (before 0.25.0) belongs to this Claude session: its tasks, the picks not sent yet and the ones already
// sent. A value under the new name (including {}) wins.
let adopted: Promise<void> | undefined
const adoptOnce = ($: EngineInterface) => adopted ??= adoptWindow($).then((isComplete) => {
  if (!isComplete) adopted = undefined // the next event tries again
}, (err) => {
  adopted = undefined
  throw err
})
async function adoptWindow($: EngineInterface) {
  let isComplete = true
  const missed = () => { isComplete = false; return undefined }
  if (await read($, { plugin: 'difftwice', key: 'sessions' } as const) === undefined) {
    const old = await read($, { plugin: 'agent-duet', key: 'sessions' } as const).catch(missed)
    if (old !== undefined) await update($, sessionsAtom, () => old)
  }
  if (await read($, { plugin: 'difftwice', key: 'focus' } as const) === undefined) {
    const old = await read($, { plugin: 'agent-duet', key: 'focus' } as const).catch(missed)
    if (old !== undefined) await update($, focusAtom, () => old)
  }
  if (await read($, { plugin: 'difftwice', key: 'hiddenFailures' } as const) === undefined) {
    const old = await read($, { plugin: 'agent-duet', key: 'hiddenFailures' } as const).catch(missed)
    if (old !== undefined) await update($, hiddenFailuresAtom, () => old)
  }
  if (await read($, { plugin: 'difftwice', key: 'seenEnd' } as const) === undefined) {
    const old = await read($, { plugin: 'agent-duet', key: 'seenEnd' } as const).catch(missed)
    if (old !== undefined) await update($, seenEndAtom, () => old)
  }
  if (await read($, { plugin: 'difftwice', key: 'escalations' } as const) === undefined) {
    const old = await read($, { plugin: 'agent-duet', key: 'escalations' } as const).catch(missed)
    if (old !== undefined) await update($, escalationsAtom, () => old)
  }
  if (await read($, { plugin: 'difftwice', key: 'choices' } as const) === undefined) {
    const old = await read($, { plugin: 'agent-duet', key: 'choices' } as const).catch(missed)
    if (old !== undefined) await update($, choicesAtom, () => old)
  }
  if (await read($, { plugin: 'difftwice', key: 'expanded' } as const) === undefined) {
    const old = await read($, { plugin: 'agent-duet', key: 'expanded' } as const).catch(missed)
    if (old !== undefined) await update($, expandedAtom, () => old)
  }
  return isComplete
}

async function restoreUi($: EngineInterface) {
  // Host atom values survive hot reloads (CoreEngineInterface.state); $.store
  // survives new sessions too. Prefer either new-name value to legacy data.
  const saved = await $.store.get('prefs')
  let prefs = saved
    ?? await read($, { plugin: 'difftwice', key: 'prefs' } as const)
    ?? await read($, { plugin: 'agent-duet', key: 'prefs' } as const).catch(() => undefined)
  const migrated = await $.store.get('rename-migrated')
  if (!migrated) prefs ??= await legacyPrefs($)
  if (!saved && prefs && typeof prefs === 'object') await $.store.set('prefs', prefs)
  if (!migrated) await $.store.set('rename-migrated', true)
  await adoptOnce($)
  await update($, prefsAtom, () => ({ ...DEFAULT_PREFS, ...(prefs && typeof prefs === 'object' ? prefs as Partial<TwicePrefs> : {}) }))
}

// Hot reload keeps atoms and loses module variables. /clear, /branch and
// /resume do the reverse. Restore in event order, even during overlapping
// turn and pane scans. Managed installations can miss classic.SessionStart.
let windowReady = Promise.resolve()
let pendingResume = false
function refreshWindow($: EngineInterface, source = '') {
  const event = loopEvent
  const identity = Promise.all([$.session.id().catch(() => ''), $.clock.now()])
  const work = windowReady.then(async () => {
    const [id, now] = await identity
    pendingResume ||= source === 'resume'
    await adoptOnce($)
    const stored = await read($, sessionsAtom)
    // A turn or Stop can reach the new module before session.start does.
    // Hydrate all window state together before interpreting a mismatch.
    if (!sessions.current) {
      const [focus, hidden, seen] = await Promise.all([read($, focusAtom), read($, hiddenFailuresAtom), read($, seenEndAtom)])
      sessions = stored ?? sessions
      mySessionId = sessions.current
      rememberedFocus = focus
      hiddenFailures = hidden
      seenEnd = seen
    }
    const changed = !!id && id !== mySessionId
    const confirmedParent = sessions.inferredParent && (source === 'clear' || source === 'fork')
    if (changed || (id && (pendingResume || confirmedParent))) {
      sessions = changeSession(sessions, id, now, pendingResume ? 'resume' : source)
      pendingResume = false
      mySessionId = id
      if (changed) loop.drives = loop.userSpoke = loop.ranSinceUser = false
    }
    if (event && event === loopEvent) {
      if (event.session !== mySessionId) event.apply()
      loopEvent = undefined
    }
    const reset = JSON.stringify(stored) !== JSON.stringify(sessions)
    if (reset || source) {
      // Startup already loaded the store and handled legacy preferences.
      if (source !== 'startup') {
        const saved = await $.store.get('prefs')
        await update($, prefsAtom, (prefs) => ({ ...DEFAULT_PREFS, ...(saved && typeof saved === 'object' ? saved as Partial<TwicePrefs> : prefs) }))
      }
      if (await read($, focusAtom) !== rememberedFocus) await update($, focusAtom, () => rememberedFocus)
      if (JSON.stringify(await read($, hiddenFailuresAtom)) !== JSON.stringify(hiddenFailures)) {
        await update($, hiddenFailuresAtom, () => hiddenFailures)
      }
      if (await read($, seenEndAtom) !== seenEnd) await update($, seenEndAtom, () => seenEnd)
      if (reset) await update($, sessionsAtom, () => sessions)
    }
    if (changed || source === 'startup') await publishLanguage($, paneLanguage).catch(() => {})
    return sessions
  })
  windowReady = work.then(() => {}, () => {})
  return work
}

async function setPref($: EngineInterface, name: keyof TwicePrefs, value?: boolean) {
  await refreshWindow($)
  // The store is shared. Only consult it if this window lost its displayed settings.
  const shown = await read($, { plugin: 'difftwice', key: 'prefs' } as const)
  const stored = shown ? undefined : await $.store.get('prefs').catch(() => undefined)
  let saved: TwicePrefs = DEFAULT_PREFS
  await update($, prefsAtom, (prefs: TwicePrefs | undefined) => {
    const current = { ...DEFAULT_PREFS, ...(stored && typeof stored === 'object' ? stored as Partial<TwicePrefs> : prefs) }
    saved = { ...current, [name]: value ?? !current[name] }
    return saved
  })
  await $.store.set('prefs', saved).catch(() => {}) // the toggle works this session even if saving fails
  return saved[name]
}

// ps prints lstart to whole seconds. Use the same locale and time zone on both hosts.
async function matchesRunner($: EngineInterface, pid: string, sessionId: string, latestStart: number) {
  const ps = await $.process.run(['ps', '-ww', '-o', 'lstart=', '-o', 'command=', '-p', pid],
    { env: { LC_ALL: 'C', TZ: 'UTC0' } })
  // Only an empty "no processes selected" result distinguishes a dead PID from a foreign one.
  if (ps.exitCode === 1 && !ps.stdout.trim() && !ps.stderr.trim() && !ps.isStdoutTruncated) return null
  if (ps.exitCode !== 0 || ps.isStdoutTruncated) return undefined
  const [, weekday, month, day, time, year, command] =
    /^(\w{3}) (\w{3}) +(\d{1,2}) (\d{2}:\d{2}:\d{2}) (\d{4})\s+(.+)$/.exec(ps.stdout.trim()) ?? []
  if (!day || !command) return false
  const started = Date.parse(`${weekday}, ${day.padStart(2, '0')} ${month} ${year} ${time} GMT`)
  const lateByMs = started - latestStart
  if (!Number.isFinite(lateByMs) || lateByMs > 1000) return false

  // Match from the executable through the subcommand. The installed path can contain spaces.
  const [, node, script, args = ''] =
    /^(.+?)\s+(\/.*?\/(?:difftwice|duet)\.mjs)\s+(?:start|reply|review|retry)(?:\s+(.*))?$/.exec(command) ?? []
  if (!node || !script || !/(?:^|\/)node(?:js)?$/.test(node)) return false
  if (/\s/.test(node) && (await $.fs.stat(node).catch(() => null))?.kind !== 'file') return false
  // A round outlives an update. Its runner can be scripts/duet.mjs, the name before 0.25.0, or another cached version.
  const own = [`${$.plugin.root}/scripts/difftwice.mjs`, `${$.plugin.root}/scripts/duet.mjs`]
  if (!own.includes(script)) {
    const [actual, ...installed] = await Promise.all([script, ...own].map(async (file) =>
      (await $.fs.stat(file, { resolve: true }).catch(() => null))?.realPath ?? file))
    const cache = CACHED.exec(installed[0]!)?.[1]
    if (!installed.includes(actual!) && !(cache && CACHED.exec(actual!)?.[1] === cache)) return false
  }
  return Array.from(args.matchAll(/(?:^|\s)--session\s+(\S+)/g)).every((match) => match[1] === sessionId)
}

async function focusedView($: EngineInterface, list?: TwiceView[]) {
  const focus = await read($, focusAtom)
  return (focus && (list ?? await read($, listAtom))?.find((v) => v.id === focus)) || await read($, viewAtom)
}

async function stopRound($: EngineInterface, given?: TwiceView | null) {
  await refreshWindow($)
  if (!given && !await read($, viewAtom)) await tick($)
  const view = given ?? await focusedView($)
  const round = view?.runningRound ?? (view?.isQueued ? view.round + 1 : null)
  if (!view || !round) return locale.noRoundToStop(engineName(view))
  if (!view.isMine || (!view.owner && !sameTree(view.project, await canonical($, await $.session.cwd())))) return locale.stopForeign
  const script = `${$.plugin.root}/scripts/difftwice.mjs`
  const manual = `node ${runnerCommand($)} stop --session ${view.id}`
  const refused = view.stopRequests ? `${locale.stopUnverified}\n${manual}` : locale.stopUnverified
  if (!view.attemptAt) return refused
  try {
    const root = await stateRoot($)
    const dir = `${root}/${view.id}`
    const lock = `${dir}/lock`
    const readLock = () => $.fs.read(lock).catch(err => {
      if (String(err).includes('ENOENT')) return ''
      throw err
    })
    const pid = String(await readLock()).trim()
    let live = false
    if (pid) {
      if (!Number.isSafeInteger(view.pid) || view.pid <= 1 || pid !== String(view.pid)) return refused
      const latestStart = Math.min((await $.fs.stat(lock)).mtimeMs, Date.parse(view.attemptAt))
      const match = await matchesRunner($, pid, view.id, latestStart)
      if (match === false || match === undefined) return refused
      live = match === true
    }
    if (live) {
      // Two concurrent starts can have the very same command line. A second claim
      // on this PID anywhere in the active store makes the selected lock ambiguous.
      const { seen } = await scanSessions($, root)
      for (const other of seen) {
        if (other.id === view.id || !['queued', 'awaiting-codex'].includes(other.st.phase)) continue
        const holder = await $.fs.read(`${root}/${other.id}/lock`).catch(() => '')
        if (String(holder).trim() === pid) return refused
      }
    }

    // Model and delivery updates can rewrite this file during ps. Recheck just
    // the attempt's identity and the lock immediately before signalling.
    const [ledger, holder] = await Promise.all([$.fs.read(`${dir}/state.json`), readLock()])
    const state = JSON.parse(String(ledger))
    if (state.id !== view.id || !isMine(state) || (state.owner ?? null) !== view.owner || state.phase !== view.phase
      || state.pending?.round !== round || (view.isQueued ? state.pending.queuedAt : state.pending.startedAt) !== view.attemptAt
      || String(holder).trim() !== pid) return refused
    if (state.pending.stopRequests) {
      const expected = JSON.stringify([view.owner, round, view.isQueued ? 'queuedAt' : 'startedAt', view.attemptAt])
      const result = await $.process.run(['node', script, 'stop', '--session', view.id], {
        timeoutMs: 30000,
        env: { DIFFTWICE_HOME: root, CLAUDE_CODE_SESSION_ID: mySessionId, DIFFTWICE_STOP_ATTEMPT: expected },
      })
      if (result.exitCode === 2) return `${locale.stopRemaining}\n${result.stderr.trim()}\n${manual}`
      return result.exitCode === 0 ? locale.stoppedRound(round) : result.exitCode === 3 ? locale.noRoundToStop(engineName(view)) : locale.stopTimeout
    }
    if (!live) return refused
    const signal = await $.process.run(['kill', '-TERM', pid]).catch(() => null)
    return signal?.exitCode === 0 ? locale.stoppingRound(round, view.isQueued) : locale.stopFailed(view.pid)
  } catch {} // gone, stale, or the host cannot prove ownership
  return refused
}

async function closeFailure($: EngineInterface, view: TwiceView) {
  try {
    await refreshWindow($)
    const root = await stateRoot($)
    const state = JSON.parse(String(await $.fs.read(`${root}/${view.id}/state.json`)))
    if (state.id !== view.id || !isMine(state)) {
      $.ui.toast(locale.dismissForeign)
      return
    }
    if (state.phase !== 'codex-failed' || state.kind !== view.kind
      || (state.kind === 'build' && state.updatedAt !== view.updatedAt)) {
      $.ui.toast(locale.failureChanged)
      return
    }
    if (state.kind === 'build') {
      await update($, hiddenFailuresAtom, (all) => hiddenFailures = { ...all, [view.id]: state.updatedAt })
      // An in-flight poll may have read the marks before this click.
      await freshTick($)
      $.ui.toast(locale.buildHidden(state.subject.branch))
      return
    }
    const result = await $.process.run(['node', `${$.plugin.root}/scripts/difftwice.mjs`, 'discard', '--session', view.id], {
      env: { DIFFTWICE_HOME: root, CLAUDE_CODE_SESSION_ID: mySessionId },
    })
    const message = (result.exitCode === 0 ? result.stdout : result.stderr || result.stdout).trimEnd()
    $.ui.toast(message || locale.dismissFailed)
    if (result.exitCode === 0) await tick($)
  } catch (err) {
    $.ui.toast(`${view.kind === 'build' ? locale.hideFailed : locale.dismissFailed} ${(err as Error)?.message ?? String(err)}`)
  }
}

function tracksDecision(current: TwiceEscalation | undefined, state: Pick<TwiceView, 'round' | 'maxRounds' | 'updatedAt' | 'decision'>) {
  if (current?.round !== (state.round ?? 0) || !!current.atLimit !== (isLimitDecision(state) && !parkedFirst(state))) return false
  // A new review in this round can change the set of decisions the owner needs to send together.
  return !!current.request === isRequestDecision(state)
    && !!current.continuation === isContinuation(state) && !!current.parkedFirst === parkedFirst(state)
    && ((!current.atLimit && !current.request && !current.continuation) || current.openedAt === state.updatedAt)
}

// Drop superseded picks so a later return to the same wording cannot revive
// them. Already sent decisions keep their original receipts.
function currentPicks(current: TwiceEscalation, st: any): TwiceEscalation {
  const picks = Object.entries(current.picked)
  const kept = picks.filter(([id]) => st.decision.issues.includes(id)
    && pickedSide(current, { id, choices: issueChoices(st.issues?.[id], st.kind === 'build') }))
  // Claude records parked decisions one at a time. Keep receipts for the other unchanged questions.
  const receipts = Object.entries(current.sent)
  const sent = receipts.filter(([id, side]) => !current.parkedFirst || (st.decision.issues.includes(id)
    && issueChoices(st.issues?.[id], st.kind === 'build')?.[side] === current.sentOutcomes?.[id]))
  if (kept.length === picks.length && sent.length === receipts.length) return current
  const sentOutcomes = Object.fromEntries(Object.entries(current.sentOutcomes ?? {}).filter(([id]) => sent.some(([key]) => key === id)))
  return { ...current, picked: Object.fromEntries(kept), sent: Object.fromEntries(sent), sentOutcomes }
}

// Follow every owned escalation, including tasks outside the visible list. Switching focus or
// reloading the pane keeps its rulings; a new round or a return from another phase starts fresh.
async function syncEscalations($: EngineInterface, seen: SessionFile[]) {
  const active = seen.filter(({ st }) => isMine(st) && st.phase === 'escalated'
    && (isRequestDecision(st) || isContinuation(st) || st.decision?.issues?.length))
  const previous = await read($, escalationsAtom)
  if (Object.keys(previous).length === active.length && active.every(({ id, st }) => {
    const current = previous[id]
    return current && tracksDecision(current, st) && currentPicks(current, st) === current
  })) return

  const legacy = await read($, choicesAtom)
  const imported = new Set<string>()
  const entries = active.map(({ id, st }) => {
    const fresh: TwiceEscalation = { round: st.round ?? 0, openedAt: st.updatedAt, picked: {}, sent: {} }
    if (parkedFirst(st)) fresh.parkedFirst = true
    else if (isLimitDecision(st)) fresh.atLimit = true
    if (isContinuation(st)) {
      fresh.continuation = 'pending'
      return { id, st, fresh }
    }
    if (isRequestDecision(st)) {
      fresh.request = 'pending'
      return { id, st, fresh }
    }
    for (const issueId of st.decision.issues) {
      const key = `${id}:${issueId}`
      if (legacy[key]) {
        fresh.picked[issueId] = legacy[key]
        imported.add(key)
      }
    }
    return { id, st, fresh }
  })
  await update($, escalationsAtom, (all) => Object.fromEntries(entries.map(({ id, st, fresh }) => {
    const current = all[id]
    return [id, currentPicks(current && tracksDecision(current, st) ? current : fresh, st)]
  })))
  if (imported.size) {
    await update($, choicesAtom, (all) => Object.fromEntries(Object.entries(all).filter(([key]) => !imported.has(key))))
  }
}

function sameEscalation(current: TwiceEscalation | undefined, shown: TwiceEscalation) {
  return current?.round === shown.round && current.openedAt === shown.openedAt
    && current.atLimit === shown.atLimit && !!current.request === !!shown.request
    && !!current.continuation === !!shown.continuation && current.parkedFirst === shown.parkedFirst
}

// Check the demo both when a press arrives and after reading the ledger or focus.
// Opening or leaving it during those reads must not activate a stale card.
async function canAnswer($: EngineInterface, view: TwiceView) {
  return (await focusedView($))?.id === view.id && !(await read($, demoAtom))
}

function changeEscalation($: EngineInterface, id: string, shown: TwiceEscalation, change: (current: TwiceEscalation) => TwiceEscalation) {
  return update($, escalationsAtom, (all) => {
    const current = all[id]
    return current && sameEscalation(current, shown) ? { ...all, [id]: change(current) } : all
  })
}

const sendingDecisions = new Set<string>()

type OwnerAnswer = { request: TwiceRequestChoice } | { continuation: TwiceContinuation } | { issues: TwiceIssue[]; singleChoice?: TwiceChoice }

const continuationReceipt = (choice: TwiceContinuation) => `${locale.sentStatus} · ${locale.continuation[choice]}`

const checkText = (check: TwiceView['requestChecks'][number]) => locale.requestCheck(check.who, check.status, check.notes, check.round)
const requestOptions = (view: TwiceView) => view.requestChecks?.[0]?.options ?? locale.requestOptions
const requestRound = (view: TwiceView, choice: TwiceRequestChoice) => choice === 'require' ? view.round + 1 : null
const requestReceipt = (view: TwiceView, choice: TwiceRequestChoice) => [
  locale.sentStatus, requestOptions(view)[choice], isLimitDecision(view) && locale.roundReceipt(requestRound(view, choice)),
].filter(Boolean).join(' · ')

// The policy can ask about only some of the open issues (e.g. a deadlock).
const outsideCard = (view: TwiceView) =>
  view.issues.filter((issue) => issue.status === 'open' && !issue.parked && !view.decision?.issues.includes(issue.id))

// Siding with the reviewer requires a change, whoever the reviewer is.
const issueRound = (view: TwiceView, sides: (TwiceChoice | undefined)[]) =>
  outsideCard(view).length || sides.includes(view.kind === 'build' ? 'claude' : 'codex') ? view.round + 1 : null

// A build review can change the proposal in the same round. A pending
// pick belongs to the outcome the owner saw, even across a pane reload.
function pickedSide(shown: TwiceEscalation | undefined, issue: Pick<TwiceIssue, 'id' | 'choices'>) {
  const pick = shown?.picked[issue.id]
  if (typeof pick === 'string') return issue.choices ? undefined : pick
  if (pick && pick.outcome === issue.choices?.[pick.side]) return pick.side
}

async function sendDecisions($: EngineInterface, view: TwiceView, shown: TwiceEscalation, answer: OwnerAnswer) {
  if (sendingDecisions.has(view.id)) return
  sendingDecisions.add(view.id)
  try {
    if (await read($, demoAtom)) return
    // A click can arrive from an old drawing between polls. Check the owner and displayed ledger
    // revision before delivering its message, and consult the current receipts even for a hotkey.
    const ledger = await $.fs.read(`${cache.root}/${view.id}/state.json`).then(parseLedger).catch(() => null)
    if (!ledger || ledger.id !== view.id || !isMine(ledger) || (ledger.owner ?? null) !== view.owner
      || ledger.phase !== 'escalated' || (ledger.round ?? 0) !== view.round || ledger.updatedAt !== view.updatedAt
      || ledger.kind !== view.kind || (ledger.maxRounds ?? 10) !== view.maxRounds
      || ledger.decision?.cause !== view.decision?.cause || isRequestDecision(ledger) !== ('request' in answer)
      || isContinuation(ledger) !== ('continuation' in answer) || parkedFirst(ledger) !== parkedFirst(view)) return
    const current = (await read($, escalationsAtom))[view.id]
    if (!current || !sameEscalation(current, shown) || !await canAnswer($, view)) return
    if ('continuation' in answer) {
      if (current.continuation !== 'pending' || ledger.decision.action !== 'escalate') return
      const latest = buildView(ledger, 0, null, null, null)
      if (JSON.stringify(latest.issues) !== JSON.stringify(view.issues) || latest.roundMinutes !== view.roundMinutes
        || JSON.stringify(latest.requestChecks) !== JSON.stringify(view.requestChecks)) return
      const choice = answer.continuation
      const answerFirst = choice === 'more' && unansweredByClaude(view)
      const option = choice === 'more' ? `${answerFirst ? '--responses - ' : ''}--max-rounds ${view.round + 3}` : '--as-is'
      const command = `${view.kind === 'build' ? 'review' : 'reply'} --session ${view.id} ${option}`
      const text = locale.continueMessage(view.id, locale.continuation[choice], command, answerFirst)
      const result = await $.prompt.submit({ text })
      if (result.drop !== undefined) return
      await changeEscalation($, view.id, shown, (state) => ({ ...state, continuation: choice }))
      $.ui.toast(continuationReceipt(choice))
      return
    }
    if ('request' in answer) {
      if (current.request !== 'pending' || ledger.decision.action !== 'escalate') return
      const checks = requestChecksFor(ledger)
      const decisive = checks[0]
      if (!decisive || checks.length !== view.requestChecks.length || checks.some((check, index) => {
        const displayed = view.requestChecks[index]
        return !displayed || check.round !== displayed.round || check.who !== displayed.who
          || check.status !== displayed.status || check.notes !== displayed.notes
          || check.options?.require !== displayed.options?.require || check.options?.accept !== displayed.options?.accept
      })) return
      const step = !current.atLimit ? undefined : answer.request === 'accept' && view.kind !== 'build'
        ? locale.recordRequestOnly : locale.roundInstruction(requestRound(view, answer.request))
      const text = locale.requestDecisionMessage(view.id, locale.requestOptions[answer.request], checkText(decisive), decisive.options?.[answer.request], step)
      const result = await $.prompt.submit({ text })
      if (result.drop !== undefined) return
      await changeEscalation($, view.id, shown, (latest) => ({ ...latest, request: answer.request }))
      $.ui.toast(requestReceipt(view, answer.request))
      return
    }
    const { issues, singleChoice } = answer
    const remaining = issues.filter((issue) => !current.sent[issue.id])
    if (!remaining.length) return
    // A stale final button must never authorize a round after a pick changes.
    if (current.atLimit && (singleChoice || remaining.length !== ledger.decision.issues?.length
      || remaining.some((issue, i) => issue.id !== ledger.decision.issues[i]))) return
    const sent: Record<string, TwiceChoice> = {}
    const sentOutcomes: Record<string, string> = {}
    const lines: string[] = []
    for (const issue of remaining) {
      const side = singleChoice ?? pickedSide(current, issue)
      if (current.atLimit && (!side || side !== pickedSide(shown, issue))) return
      if (!side) continue
      const outcome = issue.choices?.[side]
      if (issueChoices(ledger.issues?.[issue.id], view.kind === 'build')?.[side] !== outcome) return
      sent[issue.id] = side
      if (outcome) sentOutcomes[issue.id] = outcome
      // In a build Claude reviews: siding with the delegate withdraws the issue.
      const line = view.kind === 'build'
        ? side === 'codex' ? locale.buildChooseCodex(issue.id, engineName(view)) : locale.buildChooseClaude(issue.id)
        : side === 'codex' ? locale.reviewChooseCodex(issue.id, engineName(view)) : locale.reviewChooseClaude(issue.id)
      lines.push(outcome ? `${line} · ${locale.quotedChoice(outcome)}` : line)
    }
    if (!lines.length) {
      $.ui.toast(locale.chooseFirst)
      return
    }
    const next = issueRound(view, Object.values(sent))
    const step = current.parkedFirst ? locale.recordParked : current.atLimit ? locale.roundInstruction(next) : undefined
    const result = await $.prompt.submit({ text: locale.decisionsMessage(view.id, lines.join('\n'), step) })
    if (result.drop !== undefined) return
    await changeEscalation($, view.id, shown, (latest) => ({
      ...latest,
      picked: Object.fromEntries(Object.entries(latest.picked).filter(([id]) => !sent[id])),
      sent: { ...latest.sent, ...sent },
      sentOutcomes: { ...latest.sentOutcomes, ...sentOutcomes },
    }))
    const outcome = lines.length === 1 && Object.values(sentOutcomes)[0]
    const receipt = outcome ? `${locale.sentStatus} · ${outcome}` : locale.decisionsSent
    $.ui.toast(current.atLimit ? `${receipt} · ${locale.roundReceipt(next)}` : receipt)
  } finally {
    sendingDecisions.delete(view.id)
  }
}

async function resolveExisting($: EngineInterface, path: string) {
  // A directory may be created by an earlier command in this Bash call. Resolve its
  // existing parent and keep the missing suffix lexical, including on a migration link.
  let parent = path
  while (parent) {
    const real = (await $.fs.stat(parent, { resolve: true }).catch(() => null))?.realPath
    if (real) return lexicalPath(real + path.slice(parent.length))
    const slash = parent.lastIndexOf('/')
    if (slash <= 0) break
    parent = parent.slice(0, slash)
  }
  return lexicalPath(path)
}

async function canonical($: EngineInterface, path: string) {
  // Some stat implementations normalize their input first. Resolve each prefix before
  // stepping up so Git's chdir("link/..") reaches the symlink target's physical parent.
  const [first, ...parents] = path.split(/\/\.\.(?=\/|$)/)
  let dir = await resolveExisting($, first || '/')
  for (const rest of parents) {
    dir = await resolveExisting($, (dir.slice(0, dir.lastIndexOf('/')) || '/') + rest)
  }
  return dir
}

const covers = (root: string, dir: string) => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`)

// Targets can be working directories or explicit Git directories. A linked
// worktree and a submodule each own both their checkout and its metadata.
async function sameCheckout($: EngineInterface, root: string, dir: string) {
  if (!covers(root, dir)) return false
  const relative = dir.slice(root.length).replace(/^\//, '')
  if (/^\.git(?:\/|$)/.test(relative)) return !/^\.git\/(?:worktrees|modules)\/[^/]+/.test(relative)
  while (dir !== root) {
    try {
      const git = `${dir}/.git`
      const entry = await $.fs.stat(git)
      if (entry.kind === 'file' || (entry.kind === 'dir' && (await $.fs.stat(`${git}/HEAD`)).kind === 'file')) return false
    } catch (err) {
      // Missing ancestors (including a future mkdir) are still in the tree.
      // If the host cannot read a boundary, keep the old prefix protection.
      if (!/\b(?:ENOENT|ENOTDIR)\b/.test(String(err))) return true
    }
    dir = dir.slice(0, dir.lastIndexOf('/')) || '/'
  }
  return true
}

const guardCandidates = (seen: SessionFile[], now: number) => seen.filter(({ id, st }) =>
  id === st.id && isRunning(st, now) && (st.kind === 'build' || (st.kind === 'code' && st.phase !== 'codex-failed')))

const inProgress = (st: { phase: string }) => st.phase === 'queued' || st.phase === 'awaiting-codex'

// A process the pane cannot identify is unsafe to signal, but may still
// be reviewing this folder. Only a missing holder or PID releases the guard.
async function runnerStatus($: EngineInterface, root: string, id: string, st: any) {
  let pid: string
  try {
    pid = String(await $.fs.read(`${root}/${id}/lock`)).trim()
  } catch (err) {
    return /\bENOENT\b/.test(String(err)) ? 'gone' : 'unknown'
  }
  if (!pid) return 'gone'
  if (!/^\d+$/.test(pid) || !Number.isSafeInteger(Number(pid)) || Number(pid) <= 1) return 'unknown'
  const start = Date.parse(st.pending?.startedAt ?? st.pending?.queuedAt ?? st.updatedAt)
  const match = await matchesRunner($, pid, id, start).catch(() => undefined)
  if (match === null) return 'gone'
  if (match === undefined) return 'unknown'
  return match ? 'live' : 'other'
}

type GuardHit = SessionFile & { runner?: 'gone' | 'other' }
async function blockingSession($: EngineInterface, root: string, candidates: SessionFile[], targets: (string | null)[]): Promise<GuardHit | undefined> {
  for (const session of candidates) {
    const { id, st } = session
    const folder = await canonical($, st.cwd)
    let hit = targets.includes(null)
    for (const dir of targets) {
      if (hit) break
      if (dir !== null) hit = await sameCheckout($, folder, dir)
    }
    if (!hit) continue
    if (!inProgress(st)) return session
    const status = await runnerStatus($, root, id, st)
    if (status === 'other' || (status === 'gone' && st.kind === 'build')) return { ...session, runner: status }
    if (status !== 'gone') return session
    // The runner may have finished, saved a waiting round and released
    // the lock between the poll and this check.
    const file = await $.fs.stat(`${root}/${id}/state.json`).catch(() => null)
    if (!file || file.mtimeMs !== session.mtimeMs || file.size !== session.size) {
      const latest = await $.fs.read(`${root}/${id}/state.json`).then(parseLedger).catch(() => null)
      if (!latest) return session
      if (isRunning(latest, await $.clock.now()) && latest.phase !== 'codex-failed') return { ...session, st: latest }
    }
  }
}

async function decisionSent($: EngineInterface, st: any) {
  if (st.phase !== 'escalated' || !isMine(st)) return false
  const receipt = (await read($, escalationsAtom))[st.id]
  return tracksDecision(receipt, st) && answered(st, receipt)
}

function reviewState({ st, runner }: GuardHit, sent: boolean) {
  if (runner === 'gone' || st.phase === 'codex-failed') return isMine(st) ? locale.guardFailedBuild : locale.guardFailed
  if (runner === 'other') return st.kind === 'build' && isMine(st) ? locale.guardUnverifiedBuild : locale.guardUnverified
  if (st.phase === 'queued') return locale.guardQueued(engineName(st))
  if (st.phase === 'awaiting-codex') return locale.guardRunning(engineName(st))
  if (st.phase === 'escalated') return sent ? locale.guardSent : locale.guardOwner
  if (st.kind === 'build') return locale.guardReviewBuild
  return locale.guardClaude
}

async function refusal($: EngineInterface, hit: GuardHit, unknown: boolean) {
  const { id, st } = hit
  const build = st.kind === 'build'
  if (unknown) return locale.guardUnknown(st.cwd, id, build)
  const mine = isMine(st)
  const sent = await decisionSent($, st)
  const lines = [build ? locale.guardBuild(st.cwd, id) : locale.commitDenied(st.cwd, id), reviewState(hit, sent)]
  if (!mine) lines.push(build ? locale.guardForeignBuild : locale.guardForeign)
  if (st.phase === 'escalated' && !sent) {
    const buttons = isRequestDecision(st) || isContinuation(st) || st.decision?.issues?.length
    lines.push(!buttons ? locale.guardTellClaude : mine ? locale.guardDecide : locale.guardDecideThere)
  }
  if (mine && (sent || st.phase === 'awaiting-author')) lines.push(locale.guardFinish)
  if (build) {
    if (st.phase !== 'codex-failed' && !hit.runner) lines.push(locale.guardFinishBuild)
  } else {
    lines.push(inProgress(st) && hit.runner !== 'other' ? locale.guardStop : locale.guardClose(id), locale.guardTerminal)
  }
  return lines.join(paneLanguage === 'zh' ? '' : ' ')
}

// Never infer a destructive command's target from the selected task. The
// pane can show a demo, another window's task or our own task in a previous folder.
const reviewKind = (st: any) => ['code', 'file', 'plan', 'audit'].includes(st.kind)
const closable = (st: any) => st.phase === 'starting' || ACTIVE_PHASES.includes(st.phase)
const reviewId = (id: string) => validSessionId(id) && !id.startsWith('-')

const placeAt = async ($: EngineInterface, project: Project): Promise<TwicePlace> =>
  ({ branch: await branchAt($, project), folder: project.checkout || project.folder })
const placeName = ({ branch, folder }: TwicePlace, width = Infinity) => [branch, wrapPath(folder, width - 4)].filter(Boolean).join(' · ')

type Compared = { commit: TwiceCommit | null; news: boolean; files?: TwiceFiles }
// Both ending as is and overruling the reviewer are the owner's decision.
type ComparisonSource = Pick<TwiceView, 'engine' | 'comparison'> & { approval?: { by?: string } }
const comparisonWords = (state: ComparisonSource, commit?: TwiceCommit | null) =>
  locale.compare(state.comparison?.isAccepted ?? (state.approval?.by === 'owner'), engineName(state), commit?.single ? commit.head.slice(0, 7) : '')

async function runComparison($: EngineInterface, root: string, s: SessionFile, committed: boolean): Promise<Compared> {
  const argv = ['node', `${$.plugin.root}/scripts/difftwice.mjs`, 'verify', '--session', s.id, '--json']
  if (committed) argv.push('--committed')
  const result = await $.process.run(argv, {
    timeoutMs: committed ? 15000 : 30000,
    env: { DIFFTWICE_HOME: root, CLAUDE_CODE_SESSION_ID: '' },
  })
  const invalid = comparisonWords(s.st).invalid
  if (result.exitCode !== 0) throw new Error(oneLine(result.stderr || result.stdout) || invalid)
  let data
  try { data = JSON.parse(result.stdout) } catch { throw new Error(invalid) }
  const files = data?.files
  if (typeof data?.news !== 'boolean' || (data.commit !== null && !commitRecord(data.commit))
    || (!committed && !(countOfFiles(files?.index) && countOfFiles(files.ready) && typeof files.exact === 'boolean' && typeof files.rest === 'boolean' && (files.hidden === null || listedPaths(files.hidden))
      && [files.changed, files.missing, files.staged, files.extra, files.unreviewed, files.apart].every(listedPaths)))) throw new Error(invalid)
  return data
}

function commitNote($: EngineInterface, { st, id }: SessionFile, c: TwiceCommit) {
  const t = comparisonWords(st, c)
  const quote = (list: TwicePaths, n: number) => list.paths.slice(0, n).map(p => JSON.stringify(p)).join(t.separator)
  const n = Math.min(c.other.count, c.stale.count ? 4 : 5)
  const lines = []
  if (n) lines.push(t.noteOther(quote(c.other, n), `${runnerCommand($)} verify --session ${id}`))
  if (c.stale.count) lines.push(t.noteStale(quote(c.stale, 5 - n)))
  return lines.length ? `difftwice ${id}: ${lines.join(' ')}` : ''
}

// The command has already run. Even a failed command may have committed
// successfully before failing on a later step, such as a push.
async function afterCommit($: EngineInterface, dirs: (string | null)[]) {
  const { root, seen, now, unreadable, ids } = await tickLedgers($, true)
  const latest = newestCode(seen)
  const targets = await Promise.all(dirs.map(dir => dir === null ? null : canonical($, dir)))
  const notes = []
  let compared = false
  for (const s of latest.values()) {
    const check = comparison(s, latest, now)
    // Even a regular commit after a reset can replace the approved version.
    if (!check || unreadable.has(s.id) || now - Date.parse(check.approvedAt) >= ACTIVE_MS) continue
    const folder = await canonical($, s.st.cwd)
    let match = targets.includes(null) && owns(ids, s.st) && related(ids, s.st.owner)
    for (const dir of targets) {
      if (match) break
      if (dir !== null) match = await sameCheckout($, folder, dir)
    }
    if (!match) continue
    const result = await runComparison($, root, s, true).catch(() => null)
    if (!result) continue
    compared = true
    if (lastComparison?.id === s.id) lastComparison = undefined
    if (result.news && result.commit) notes.push(commitNote($, s, result.commit))
  }
  // Publish the new record before the next prompt can dismiss the old one.
  if (compared) await freshTick($).catch(() => {})
  return notes.filter(Boolean)
}

type ComparisonLine = { text: string; tone?: ThemeKey; dim?: boolean }
function comparisonLines(t: ReturnType<Locale['compare']>, c: TwiceCommit | null, files?: TwiceFiles, width = Infinity) {
  const names = ({ paths, count }: TwicePaths) => paths.slice(0, 3).map(p => wrapPath(p, width - 4)).join(t.separator)
    + (count > 3 ? t.more(count - 3) : '')
  const info: ComparisonLine[] = [], warnings: ComparisonLine[] = [], working: ComparisonLine[] = []
  if (c) {
    if (settled(c)) {
      const text = !c.single ? t.settled : c.outside.count ? t.all : t.exact
      info.push(c.away ? { text: t.away + names(c.away) } : { text, tone: 'success' })
    } else {
      for (const kind of ['other', 'stale'] as const) {
        if (c[kind].count) warnings.push({ text: t[kind] + names(c[kind]), tone: 'warning' },
          { text: kind === 'other' ? t.otherStep : t.staleStep })
      }
      if (!warnings.length) info.push({ text: t.partial(c.same, c.total) })
      if (c.left.count) info.push({ text: t.missing + names(c.left), dim: true })
    }
    if (c.outside.count && !c.away) info.push({ text: t.outside + names(c.outside), dim: true })
  }
  if (files) {
    const { index, changed, ready, exact, missing, staged, extra, unreviewed, apart, rest, hidden } = files
    const due = ready + missing.count + staged.count
    if (changed.count) working.push({ text: t.changed + names(changed), tone: 'warning' })
    else if (due && !warnings.length) working.push({ text: t.same(rest), tone: 'success' })
    if (due && !index) working.push({ text: t.nothing, dim: true })
    else if (due) {
      // Only an exact match is green. Committing in parts is fine, but the person must see what stays out.
      working.push(exact ? { text: t.ready(ready), tone: 'success' } : { text: t.part(ready, due, rest) })
      if (missing.count) working.push({ text: t.unstaged + names(missing) })
    }
    if (apart.count && !c?.away) working.push({ text: t.apart + names(apart) })
    if (staged.count) working.push({ text: t.staged + names(staged), tone: 'warning' })
    // Once nothing from the review is left to commit, whatever is staged is later work.
    if (extra.count) working.push({ text: t.extra + names(extra), ...(due || !settled(c) ? { tone: 'warning' } : { dim: true }) })
    if (unreviewed.count) working.push({ text: t.unreviewed + names(unreviewed), dim: true })
    if (!hidden || hidden.count) working.push({ text: hidden ? t.hidden + names(hidden) : t.hiddenUnknown, dim: true })
  }
  return { info, warnings, working }
}

// Matching files say nothing about the checks. The command's answer stands alone, so it repeats the title's warning.
function failedCheckLines(st: any, t: ReturnType<Locale['compare']>) {
  if (st.decision?.cause === 'as-is') return []
  const receipt = paneVerification(lastTurnOf(st)?.verification)
  const failed = receipt.checks.filter(failedCheck)
  const missed = missedFailures(receipt)
  const count = failed.length + missed.length
  if (!count) return []
  const warning = locale.doneWithFailures(false, count)
  const commands = failed.slice(0, 3).map(check => checkCommand(check.command)).join(t.separator)
    + (failed.length > 3 ? t.more(failed.length - 3) : '')
  return [`⚠️ ${commands ? t.checks(warning, commands) : warning}`, ...missed.map(check => missedLine(engineName(st), check))]
}

// A click refers to a particular approval. The command takes the review picked in the task list, otherwise the one
// of this checkout. Worktrees hold different code, so a neighbor's review is only named, never compared by itself.
async function verifyReview($: EngineInterface, clicked?: TwiceView) {
  const fallback = locale.compare(false, 'Codex', '')
  try {
    const { root, seen, now, unreadable, error } = await tickLedgers($, true)
    const latest = newestCode(seen)
    const shown = await read($, demoAtom) ? null : await focusedView($)
    if (clicked && clicked.id !== shown?.id) return fallback.none
    const cwd = await currentFolder($)
    const here = cwd ? await projectAt($, cwd) : null
    // The button goes once everything is committed. The command still answers.
    const candidates = [...latest.values()].filter(s => {
      const check = comparison(s, latest, now)
      return !unreadable.has(s.id) && check && (!clicked || check.canVerify)
    })
    let task: SessionFile | undefined
    if (clicked) {
      if (unreadable.has(clicked.id)) throw new Error(error || clicked.id)
      task = candidates.find(s => s.id === clicked.id && s.st.approval.at === clicked.comparison?.approvedAt)
    } else {
      if (!here) return fallback.none
      const picked = shown?.comparison && await read($, focusAtom) === shown.id
      if (shown?.comparison && unreadable.has(shown.id)) {
        const project = await projectAt($, shown.project)
        if (sameProject(here, project) && (picked || project.checkout === here.checkout)) throw new Error(error || shown.id)
      }
      const nearby: { s: SessionFile; project: Project }[] = []
      for (const s of candidates.sort((a, b) => started(b) - started(a))) {
        const isPicked = picked && s.id === shown.id, project = await projectAt($, s.st.cwd)
        // A removed worktree leaves its folder's name to the checkout above it. Only a review picked by hand is still tried.
        if (!sameProject(here, project) || (!isPicked && project.checkout !== project.folder)) continue
        nearby.push({ s, project })
        if (isPicked) task = s
      }
      task ??= nearby.find(({ project }) => project.checkout === here.checkout)?.s
      if (!task && nearby.length) {
        const places = await Promise.all(nearby.map(({ project }) => placeAt($, project)))
        const branch = await branchAt($, here), others = places.slice(0, 3).map(p => placeName(p)).join(fallback.separator)
        return fallback.noneHere(branch && !places.some(p => p.branch === branch) ? branch : tail(here.checkout),
          others + (places.length > 3 ? fallback.more(places.length - 3) : ''), places.length,
          !!shown?.comparison?.canVerify && nearby.some(({ s }) => s.id === shown.id))
      }
    }
    if (!task) return fallback.none
    const { id, st } = task
    const project = await projectAt($, st.cwd)
    const place = here && project.checkout !== here.checkout ? await placeAt($, project) : undefined
    if (comparing.has(id)) return fallback.running
    comparing.add(id)
    lastComparison = undefined
    try {
      await freshTick($)
      const { commit, files } = await runComparison($, root, task, false)
      lastComparison = { id, approvedAt: st.approval.at, commitAt: commit?.at, at: await $.clock.now(), files, place }
      const { warnings, info, working } = comparisonLines(comparisonWords(st, commit), commit, files)
      const result = resultText(storedResult(st), engineName(st), false)
      const failed = failedCheckLines(st, fallback)
      const format = ({ text, tone }: ComparisonLine) => tone === 'success' ? `✓ ${text}` : tone === 'warning' ? `⚠️ ${text}` : text
      const rest: ComparisonLine[] = []
      for (const line of [...info, ...working]) {
        if (line.tone === 'warning') warnings.push(line)
        else rest.push(line)
      }
      return [...(place ? [fallback.place(placeName(place))] : []), ...warnings.map(format), ...failed,
        ...(result ? [result] : []), ...rest.map(format)].join('\n')
    } catch (err) {
      const error = fallback.failed(oneLine((err as Error)?.message ?? err))
      const commitAt = commitRecord(st.approval.commit) ? st.approval.commit.at : undefined
      lastComparison = { id, approvedAt: st.approval.at, commitAt, at: await $.clock.now(), error }
      return error
    } finally {
      comparing.delete(id)
      await freshTick($)
    }
  } catch (err) {
    const error = fallback.failed(oneLine((err as Error)?.message ?? err))
    if (clicked) $.ui.toast(error)
    return error
  }
}

async function listReviews($: EngineInterface) {
  const { root, seen, unreadable } = await tickLedgers($, true)
  const cwd = await canonical($, await $.session.cwd())
  const lines: string[] = []
  for (const { id, st } of seen) {
    if (!reviewId(id) || id !== st.id || unreadable.has(id) || !reviewKind(st) || !closable(st)) continue
    if (!(st.owner && isMine(st)) && !await sameCheckout($, await canonical($, st.cwd), cwd)) continue
    let state = phaseLabel(st.phase, engineName(st))
    if (inProgress(st) || st.phase === 'starting') {
      const status = await runnerStatus($, root, id, st)
      if (status === 'gone') state = st.phase === 'starting' ? locale.phaseNotStarted : locale.phaseGone
      if (status === 'other') state = locale.phaseUnverified
    } else if (await decisionSent($, st)) state = locale.sentStatus
    lines.push(`${state} · ${st.cwd} · ${paneCommand()} close ${id}`)
  }
  if (unreadable.size) lines.push(locale.closeUnreadable)
  return lines.length ? lines.join('\n') : locale.closeNone
}

async function closeReview($: EngineInterface, id: string) {
  if (!id) return listReviews($).catch(() => locale.closeUnreadable)
  if (!reviewId(id)) return locale.closeInvalid
  const root = await stateRoot($)
  const dir = `${root}/${id}`
  const file = `${dir}/state.json`
  let st
  try {
    // discard deletes a build's branch and worktree. Require a fresh,
    // matching review ledger even when the pane already knows the id.
    if ((await $.fs.stat(dir)).isLink || (await $.fs.stat(file)).isLink) return locale.closeReadFailed(id)
    st = parseLedger(await $.fs.read(file))
  } catch (err) {
    return /\bENOENT\b/.test(String(err)) ? locale.closeUnknown(id) : locale.closeReadFailed(id)
  }
  if (st?.id !== id) return locale.closeUnknown(id)
  const report = `${dir}/report.md`
  if (st.kind === 'build') {
    if (st.phase === 'finished' || st.phase === 'discarded') return locale.closeEndedBuild(id, report, st.phase === 'discarded')
    return locale.closeBuild(id)
  }
  if (!reviewKind(st)) return locale.closeUnknown(id)
  if (!closable(st)) return locale.closeEnded(id, report, st.phase === 'discarded')

  const script = `${$.plugin.root}/scripts/difftwice.mjs`
  const result = await $.process.run(['node', script, 'discard', '--session', id], {
    env: { DIFFTWICE_HOME: root, CLAUDE_CODE_SESSION_ID: '' },
  }).catch(() => null)
  if (!result || result.exitCode === 126 || result.exitCode === 127 || result.stderr?.includes(`Cannot find module '${script}'`)) {
    const quote = (path: string) => `'${path.replaceAll("'", "'\\''")}'`
    return `${locale.closeManual}\nDIFFTWICE_HOME=${quote(root)} CLAUDE_CODE_SESSION_ID='' node ${runnerCommand($)} discard --session ${id}`
  }
  if (result.exitCode !== 0) {
    const reason = oneLine(result.stderr || result.stdout)
    return reason.includes(`session ${id} is busy`) ? locale.closeBusy(id) : reason || locale.dismissFailed
  }

  const scan = await freshTick($)
  const closed = locale.closeDone(id, report)
  if (st.kind !== 'code') return closed
  if (!scan.complete || scan.root !== root) return `${closed}\n${locale.closeCheckFailed(st.cwd)}`
  const others = scan.candidates.filter(task => task.id !== id)
  const other = await blockingSession($, root, others, [await canonical($, st.cwd)])
  const status = other ? locale.closeBlocked(st.cwd, other.id, other.st.kind === 'build') : locale.closeFree(st.cwd)
  return `${closed}\n${status}`
}

// One folder inside the other: the review's repository and this Claude session are the same project.
const sameTree = (a: string, b: string) => covers(a, b) || covers(b, a)

// Views already passed the window's ownership check. The note can reach
// earlier conversations in this lineage, the Stop reminder only the current id.
const inConversation = (view: TwiceView) => view.isMine && (!view.owner || related(sessions, view.owner))

type StopFacts = {
  stop_hook_active: boolean
  last_assistant_message?: string
  background_tasks?: readonly unknown[]
  session_crons?: readonly unknown[]
}

// The loop waits on Claude, yet Claude ended its turn: the text that sends it back, or null to let it stop.
// It stays quiet when the person is the one to move: a question to them, their own message that the loop
// did not answer, background work that will wake the session, or a second stop in a row.
async function holdReason($: EngineInterface, e: StopFacts) {
  if (e.stop_hook_active || (loop.userSpoke && !loop.ranSinceUser)) return null
  if ((e.background_tasks?.length ?? 0) > 0 || (e.session_crons?.length ?? 0) > 0) return null
  if (/[?？][*_~"'`\p{Pe}\p{Pf}\s]*$/u.test(e.last_assistant_message ?? '')) return null
  await freshTick($) // the round may have ended a moment ago
  const cwd = await canonical($, await $.session.cwd())
  const waiting = lastList.filter((v) => v.isActive && CLAUDE_PHASES.includes(v.phase)
    && (v.owner ? v.owner === mySessionId : loop.drives && sameTree(v.project, cwd)))
  if (!waiting.length) return null
  const after = locale.holdAfter
  if (waiting.length > 1) {
    const each = waiting.map((v) => `${v.id} (${v.label}: ${v.phase === 'awaiting-review' ? locale.holdReview : locale.holdReply} ${v.round}/${v.maxRounds})`)
    return locale.holdMany(waiting.length, each.join('; '), after)
  }
  const view = waiting[0]
  if (!view) return null
  const open = view.issues.filter((i) => i.status === 'open' && !i.parked).length
  const step = view.phase === 'awaiting-review'
    ? locale.holdReviewStep(view.round, view.maxRounds, engineName(view))
    : locale.holdReplyStep(view.round, view.maxRounds, open)
  return locale.holdOne(view.id, step, after)
}

type PaneKit = Pick<ElementTable, 'Box' | 'Button' | 'Markdown' | 'Text'> & Partial<Pick<ElementTable, 'Progress'>>
type ToggleFold = (key: string, fallback?: boolean) => () => void

async function paneFolds($: EngineInterface) {
  const expanded = (await read($, expandedAtom)) ?? {}
  const toggle: ToggleFold = (key, fallback = false) => () => {
    void update($, expandedAtom, (all) => ({ ...all, [key]: !(all?.[key] ?? fallback) }))
  }
  return { expanded, toggle }
}

function chip({ Text }: PaneKit, text: string, color: ThemeKey, key?: string) {
  return <Text key={key} size="caption" weight="semibold" backgroundColor={color} color="inverseText" maxLines={1}>{` ${text} `}</Text>
}

function card({ Box }: PaneKit, key: string, borderColor: ThemeKey, content: RenderChildren) {
  return (
    <Box key={key} flexDirection="column" borderStyle="round" borderColor={borderColor} paddingX="sm" paddingY="sm" gap="sm">
      {content}
    </Box>
  )
}

type CheckStatus = keyof Locale['checkCounts']
const CHECK_PREVIEW = 3

function checkExit(check: VerificationCheck) {
  // Older receipts kept one event per segment. A zero is conclusive only if every exit is known.
  const { events } = check
  return check.event?.exit_code ?? events?.find((e) => e.exit_code != null && e.exit_code !== 0)?.exit_code
    ?? (events?.length && events.every((e) => e.exit_code === 0) ? 0 : null)
}

// Use only the basic layout props here so the same rows work in the plain fallback.
function checkRow({ Box, Text }: PaneKit, key: string, check: VerificationCheck, status?: string) {
  const note = oneLine(check.note)
  const command = checkCommand(check.command)
  const exit = checkExit(check)
  const description = [status, note && command].filter(Boolean).join(': ')
  const detail = [description, exit != null && `(exit ${exit})`].filter(Boolean).join(' ')
  return (
    <Box key={key} flexDirection="column">
      <Text wrap="wrap">{status ? note || command : `${check.issue} · ${note}`}</Text>
      {detail ? <Text dimColor wrap="wrap">{detail}</Text> : null}
    </Box>
  )
}

function retryHint(view: TwiceView) {
  if (view.errorKind === 'signed-out' && view.engine === 'codex') return locale.retryLogin
  if (view.errorKind === 'usage-limit') return locale.retryLimit
  if (view.errorKind === 'stopped') return locale.retryStopped
  return locale.retryHint
}

// Some surfaces wrap only at whitespace. Keep even an unbroken path
// inside the card without abbreviating directory or file names.
function wrapPath(path: string, columns: number) {
  let text = '', used = 0
  for (const ch of oneLine(path)) {
    const cells = wide.test(ch) ? 2 : 1
    if (used && used + cells > columns) {
      text += '\n'
      used = 0
    }
    text += ch
    used += cells
  }
  return text
}

function comparisonBlock($: EngineInterface, { Text, Button, Box }: PaneKit, view: TwiceView, width: number) {
  if (!view.comparison) return { block: null, warnings: [] }
  const { commit, canVerify, running, answer } = view.comparison
  const t = comparisonWords(view, commit)
  const { info, warnings, working } = comparisonLines(t, commit, answer?.files, width)
  if (answer?.place && working.length) working.unshift({ text: t.place(placeName(answer.place, width)) })
  if (answer?.error) working.push({ text: answer.error, tone: 'error' })
  const rows = (key: string, lines: ComparisonLine[]) => lines.map(({ text, tone, dim }, i) =>
    <Text key={`${key}-${i}`} color={tone} dimColor={dim} wrap="wrap">{tone === 'success' ? `✓ ${text}` : text}</Text>)
  const block = info.length || canVerify || working.length ? (
    <Box flexDirection="column" gap="sm">
      {info.length ? <Box flexDirection="column">{rows('commit', info)}</Box> : null}
      {running ? <Text>{t.running}</Text> : canVerify
        ? <Button key="verify" label={t.button} onPress={async () => { await verifyReview($, view) }} /> : null}
      {rows('working', working)}
      {answer && working.length ? <Text dimColor>{answer.ageMs < 60_000 ? t.justNow : t.age(ago(answer.ageMs))}</Text> : null}
    </Box>
  ) : null
  return { block, warnings: rows('commit-warning', warnings) }
}

function turnChangeLines({ Text }: PaneKit, view: TwiceView, width: number) {
  if (!view.turnChanges?.length) return []
  const changes = view.turnChanges.filter(file => {
    const path = oneLine(file.path)
    return !view.readOnlyViolations.some(v => v.path === path || (path.endsWith('/') && v.path.startsWith(path)))
  })
  const shown = changes.slice(0, 3)
  const omitted = Math.max(0, (view.turnChangesTotal ?? 0) - view.turnChanges.length)
  const more = changes.length - shown.length + omitted
  const rows = []
  if (shown.length || more) rows.push(
    <Text key="turn-changes" color="warning" wrap="wrap">{locale.turnChanges(engineName(view))}</Text>,
  )
  for (const [i, file] of shown.entries()) {
    const path = wrapPath(file.path, width - 4)
    rows.push(<Text key={`turn-file-${i}`} wrap="wrap">{`${locale.readOnlyChanges[file.change]} · ${path}`}</Text>)
  }
  if (more) rows.push(<Text key="turn-more" wrap="wrap">{locale.turnMore(more)}</Text>)
  return rows
}

function verificationBlocks(kit: PaneKit, view: PaneView, expanded: Record<string, boolean>, toggle: ToggleFold) {
  const { Box, Button, Text } = kit
  const alerts = (view.readOnlyViolations ?? []).map((violation, n) => (
    <Text key={`read-only-${n}`} color="warning" wrap="wrap">
      {locale.readOnlyViolation(violation.path, locale.readOnlyChanges[violation.change], engineName(view))}
    </Text>
  ))
  // The log confirms the exit. The reviewer must explain how it shows an open defect.
  const reviewing = (ownerEnded(view) || !['done', 'discarded'].includes(view.phase)) && ['plan', 'code', 'file'].includes(view.kind)
  const warnings: ({ check: VerificationCheck; status: CheckStatus; unavailable?: boolean } | { missed: MissedFailure })[] =
    missedFailures(view.verification).map(missed => ({ missed }))
  const probes: VerificationCheck[] = []
  for (const check of view.verification?.checks ?? []) {
    if (check.outcome === 'skipped') continue
    if (check.confirmation === 'contradicted' || check.confirmation === 'unconfirmed') {
      warnings.push({ check, status: check.confirmation })
    } else if (failedCheck(check)) {
      const exit = checkExit(check)
      const unavailable = reviewing && (exit === 126 || exit === 127)
      if (reviewing && !unavailable && check.issue && check.note?.trim()
        && view.issues.some((i) => i.id === check.issue && i.status === 'open')) probes.push(check)
      else warnings.push({ check, status: 'failed', unavailable })
    }
  }
  if (warnings.length) {
    const summary = (['unconfirmed', 'contradicted', 'failed'] as const).map((status) => {
      const count = warnings.filter((row) => 'missed' in row ? status === 'failed'
        : status === 'failed' ? failedCheck(row.check) : row.status === status).length
      return count ? locale.checkCounts[status](count) : ''
    }).filter(Boolean).join(' · ')
    const rows = (items: typeof warnings) => items.map((row, n) => 'missed' in row
      ? <Text key={`check-${n}`} wrap="wrap">{missedLine(engineName(view), row.missed)}</Text>
      : checkRow(kit, `check-${n}`, row.check, row.unavailable ? locale.couldNotRun : locale.verificationChecks[row.status]))
    // Claude handles these checks until the build ends or needs the owner's decision.
    if (view.kind === 'build' && ['queued', 'awaiting-codex', 'awaiting-review', 'codex-failed'].includes(view.phase)) {
      const round = view.verificationRound ?? view.round
      const key = `${view.id}:build-checks:${round}`
      const shown = !!expanded[key]
      return { alerts, evidence: (
        <Box key="build-checks" flexDirection="column">
          <Button key="fold-build-checks" label={locale.buildChecks(shown, round, summary)} plain dimColor onPress={toggle(key)} />
          {shown ? rows(warnings) : null}
        </Box>
      ) }
    }
    const key = `${view.id}:checks`
    const shown = !!expanded[key]
    alerts.push(
      <Text key="verification-summary" color="warning" wrap="wrap">{summary}</Text>,
      ...rows(shown ? warnings : warnings.slice(0, CHECK_PREVIEW)),
    )
    if (warnings.length > CHECK_PREVIEW) alerts.push(
      <Button key="fold-checks" label={locale.moreChecks(shown, warnings.length - CHECK_PREVIEW)} plain onPress={toggle(key)} />,
    )
  }
  if (view.phase === 'done' && !ownerEnded(view) && view.turnChanges?.length) {
    alerts.push(<Text key="turn-approval" color="warning" wrap="wrap">{locale.turnApproval(engineName(view))}</Text>)
  }
  const key = `${view.id}:probes`
  const shown = !!expanded[key]
  const evidence = probes.length ? (
    <Box key="probes" flexDirection="column">
      <Button key="fold-probes" label={locale.reviewerProbes(shown, engineName(view), probes.length)} plain onPress={toggle(key)} />
      {shown ? probes.map((check, n) => checkRow(kit, `probe-${n}`, check)) : null}
    </Box>
  ) : null
  return { alerts, evidence }
}

function settingsBlock($: EngineInterface, kit: PaneKit, prefs: TwicePrefs, expanded: boolean, toggle: ToggleFold) {
  const { Box, Button, Text } = kit
  const row = (key: keyof TwicePrefs) => (
    <Box key={`row-${key}`} gap="sm" alignItems="flex-start">
      <Box key={`control-${key}`} width={8} flexShrink={0}>
        <Button key={`pref-${key}`} label={locale.prefState(prefs[key])} variant={prefs[key] ? 'primary' : 'secondary'}
          onPress={() => { void setPref($, key) }} />
      </Box>
      <Box flexDirection="column" flexShrink={1} minWidth={0}>
        <Box gap="sm" flexWrap="wrap" alignItems="center">
          <Text weight="semibold" wrap="wrap">{locale.prefNames[key]}</Text>
          {key === 'sound'
            ? <Button key="sound-test" label={locale.soundsButton} plain onPress={() => { void playAll($) }} /> : null}
        </Box>
        <Text size="caption" color="subtle" wrap="wrap">{locale.prefHints[key]}</Text>
      </Box>
    </Box>
  )
  return (
    <Box flexDirection="column">
      <Button key="settings" label={locale.settings(expanded)} plain dimColor onPress={toggle('settings')} />
      {expanded ? card(kit, 'settings-card', 'subtle', (['band', 'toasts', 'sound'] as const).map(row)) : null}
    </Box>
  )
}

const paneTitle = (view: TwiceView) => (locale.paneTitles as Record<string, string>)[view.kind] ?? TITLE

function escalationFor(view: TwiceView | null, all: Record<string, TwiceEscalation>) {
  if (view?.isMine && view.phase === 'escalated' && tracksDecision(all[view.id], view)) return all[view.id]
}

const sentRequest = (escalation?: TwiceEscalation) => escalation?.request === 'pending' ? undefined : escalation?.request
const sentContinuation = (escalation?: TwiceEscalation) => escalation?.continuation === 'pending' ? undefined : escalation?.continuation

const unanswered = (view: TwiceView, escalation?: TwiceEscalation) =>
  (view.decision?.issues ?? []).filter((id) => !escalation?.sent[id])

const answered = (view: TwiceView, escalation?: TwiceEscalation) => !!escalation && (isRequestDecision(view)
  ? !!sentRequest(escalation) : isContinuation(view) ? !!sentContinuation(escalation)
    : !!view.decision?.issues?.length && !unanswered(view, escalation).length)

function paneStatus(view: TwiceView, escalation?: TwiceEscalation): { text: string; tone: ThemeKey } {
  if (wrongCommit(view)) return { text: comparisonWords(view).chip, tone: 'warning' }
  if (ownerEnded(view)) return { text: view.phase === 'finished' ? `${locale.endedByOwner} · ${locale.chipFinished}` : locale.endedByOwner, tone: 'inactive' }
  if (view.isProcessGone || view.phase === 'codex-failed') return { text: locale.chipFailed, tone: 'error' }
  switch (view.phase) {
    case 'awaiting-codex': return { text: locale.chipRunning(clock(view.elapsedMs)), tone: 'suggestion' }
    case 'queued': return { text: locale.chipQueued(view.queuedAhead), tone: 'inactive' }
    case 'awaiting-author':
    case 'awaiting-review': return { text: locale.chipClaudeTurn, tone: 'suggestion' }
    case 'escalated':
      if (answered(view, escalation)) return { text: locale.sentStatus, tone: 'success' }
      return { text: isRequestDecision(view) ? locale.requestDecision : locale.chipDecision, tone: 'warning' }
    case 'done': {
      const warning = doneWarning(view)
      return warning ? { text: warning, tone: 'warning' } : { text: locale.chipDone, tone: 'success' }
    }
    case 'finished': return { text: locale.chipFinished, tone: 'success' }
    case 'discarded': return { text: view.kind === 'build' ? locale.chipDiscarded : locale.closedLabel, tone: 'inactive' }
    case 'starting': return { text: locale.chipStarting, tone: 'suggestion' }
    default: return { text: phaseLabel(view.phase, engineName(view)), tone: 'inactive' }
  }
}

function paneSubject(view: TwiceView) {
  // A plan supplied on stdin and an automatically named build branch live under the session id.
  if (view.kind === 'build' && view.label === view.id) return tail(view.project)
  return view.subject.replaceAll(`${view.id}/plan.md`, 'plan.md') || tail(view.project)
}

function paneHeader($: EngineInterface, kit: PaneKit, view: TwiceView, escalation?: TwiceEscalation) {
  const { Box, Button, Text } = kit
  const status = paneStatus(view, escalation)
  const engine = engineName(view)
  const model = modelTag(view.codexModel, engine)
  const pending = view.isQueued || view.phase === 'codex-failed' || view.phase === 'starting'
  const round = view.runningRound ?? (pending ? view.round + 1 : view.round)
  const caption = [paneSubject(view), [engine, model].filter(Boolean).join(' '), locale.roundOf(round, view.maxRounds)]
  if (view.isQueued) caption.push(clock(view.elapsedMs))
  return (
    <Box flexDirection="column">
      <Box gap="sm" flexWrap="wrap" alignItems="center">
        <Text size="heading" weight="semibold" wrap="wrap">{paneTitle(view)}</Text>
        {chip(kit, status.text, status.tone, 'status')}
        {(view.runningRound || view.isQueued) && view.isMine && (view.stopRequests || (view.pid > 0 && !view.isProcessGone))
          ? <Button key="stop" label={locale.stopButton} onPress={() => { void stopRound($, view).then((text) => $.ui.toast(text)) }} />
          : null}
        {view.failureAction ? <Button key={view.failureAction} label={view.failureAction === 'hide' ? locale.hideButton : locale.dismissButton}
          onPress={() => { void closeFailure($, view) }} /> : null}
      </Box>
      <Text size="caption" color="subtle" wrap="wrap">{caption.join(' · ')}</Text>
      {view.isMine ? null : <Text color="warning" wrap="wrap">{locale.otherSession}</Text>}
    </Box>
  )
}

function widgetResult(view: TwiceView) {
  if (ownerEnded(view)) return ownerEnding(view)
  const commands = view.verification ? [
    ...missedFailures(view.verification).map(check => missedLine(engineName(view), check)),
    ...view.verification.checks.filter(failedCheck).map(check => checkCommand(check.command)),
  ].join(', ') : ''
  return commands || viewResult(view)
}

function glance(kit: PaneKit, view: TwiceView | null, width: number, escalation?: TwiceEscalation) {
  const { Box, Text } = kit
  if (!view) return <Box width={width} flexDirection="column"><Text>{TITLE}</Text><Text maxLines={1}>{locale.noSessions}</Text></Box>
  const status = paneStatus(view, escalation)
  const failedChecks = view.phase === 'done' && status.tone === 'warning'
  let detail = paneSubject(view)
  const mismatch = wrongCommit(view)
  if (mismatch) detail = comparisonLines(comparisonWords(view, mismatch), mismatch).warnings[0]!.text
  else if (view.isProcessGone) detail = locale.phaseGone
  else if (view.phase === 'codex-failed') detail = view.failure || retryHint(view)
  else if (view.phase === 'escalated') {
    const remaining = unanswered(view, escalation)
    const sent = sentRequest(escalation)
    const choice = sentContinuation(escalation)
    if (!view.isMine) detail = locale.otherSession
    else if (isContinuation(view)) detail = choice ? locale.continuation[choice] : locale.continueQuestion(view.kind === 'build')
    else if (sent) detail = requestOptions(view)[sent]
    else if (isRequestDecision(view)) detail = view.requestChecks?.[0]?.notes || locale.requestGuidance
    else if (view.decision?.cause && !view.decision.issues.length) detail = view.decision.reason
    else if (!escalation || remaining.length) detail = locale.widgetDecision(remaining.join(', '))
    else detail = (view.decision?.issues ?? []).map((id) =>
      `${id} · ${escalation.sentOutcomes?.[id] ?? (escalation.sent[id] === 'codex' ? engineName(view) : 'Claude')}`).join(', ')
  } else if (view.runningRound) {
    const { what, freshness } = nowText(view)
    detail = [what, freshness].filter(Boolean).join(' · ')
  } else if (view.isQueued) detail = `${clock(view.elapsedMs)} · ${detail}`
  else if (CLAUDE_PHASES.includes(view.phase)) {
    const open = view.issues.filter((issue) => issue.status === 'open' && !issue.parked)
    detail = [locale.roundOf(view.round, view.maxRounds), open.length && locale.openIssues(open.length)].filter(Boolean).join(' · ')
  } else if (view.phase === 'done' || view.phase === 'finished') {
    if (view.kind === 'audit') detail = view.result || locale.findings(view.findings.length)
    else detail = widgetResult(view) || detail
  }
  return (
    <Box width={width} flexDirection="column">
      <Box gap="sm" alignItems="center">
        {failedChecks ? null : <Box flexShrink={1} minWidth={0}><Text size="heading" weight="semibold" maxLines={1}>{paneTitle(view)}</Text></Box>}
        {chip(kit, status.text, status.tone, 'status')}
      </Box>
      <Text maxLines={1} wrap="truncate-end">{detail}</Text>
    </Box>
  )
}

// If clipping hides the difference, let the buttons stack. For a very
// long common prefix, identify the two actions beside their full text.
function requestLabels(options: Record<TwiceRequestChoice, string> | undefined, width: number, fullWidth: number) {
  if (!options) return locale.requestOptions
  for (const limit of [width, fullWidth]) {
    const require = clipLabel(options.require, limit)
    const accept = clipLabel(options.accept, limit)
    if (require.toLowerCase() !== accept.toLowerCase()) return { require, accept }
  }
  return {
    require: clipLabel(`${locale.requestOptions.require} · ${options.require}`, fullWidth),
    accept: clipLabel(`${locale.requestOptions.accept} · ${options.accept}`, fullWidth),
  }
}

const failedFixes = ({ failedFixes: n = 0 }: TwiceIssue) => n >= 2 ? locale.failedFixes(n) : ''

function continuationBlock($: EngineInterface, kit: PaneKit, view: TwiceView, escalation: TwiceEscalation | undefined, plain: boolean) {
  const { Box, Text, Button } = kit
  const build = view.kind === 'build'
  const { author, reviewer } = view.roles
  const open = view.issues.filter(i => i.status === 'open')
  const dispute = (i: TwiceIssue) => contested(i.parked, i.lastAction)
  const cause = view.decision?.cause
  let why = locale.policyStop
  if (!open.length) why = locale.noChangesNamed(reviewer)
  else if (cause === 'stall') why = open.some(i => i.failedFixes && view.decision?.stuck?.includes(i.id)) ? locale.stuck
    : open.some(dispute) ? locale.stalled : locale.agreeing(reviewer, author)
  else if (cause === 'round-limit') {
    why = locale.outOfRounds(Math.min(view.round, view.maxRounds), view.maxRounds)
    if (!build && open.every(i => i.lastAction === 'fixed' && i.answerRound === view.round)) why += ' ' + locale.allFixed(author, reviewer)
  }
  const agreed = open.filter(i => !dispute(i))
  const waiting = open.filter(i => i.parked || i.lastAction === 'needs-user')
  const disputed = open.filter(i => dispute(i) && !waiting.includes(i))
  const line = (i: TwiceIssue) => <Text key={i.id} wrap="wrap">{[`${severityLabel(i.severity)} · ${i.plain || i.title.replace(/^Request: /, '')}`,
    dispute(i) && i.authorPlain ? `${author}: ${i.authorPlain}` : '', failedFixes(i)].filter(Boolean).join(' · ')}</Text>
  const sent = sentContinuation(escalation)
  const button = (choice: TwiceContinuation, shown: TwiceEscalation) => {
    const onPress = () => sendDecisions($, view, shown, { continuation: choice })
    const hotkey = choice === 'more' ? '1' : '2'
    const label = locale.continuation[choice]
    return plain ? <Button key={choice} label={label} onPress={onPress} />
      : <Button key={choice} label={label} onPress={onPress} variant="secondary" hotkey={hotkey} />
  }
  const more = !open.length ? locale.checkAgain(reviewer)
    : build ? locale.fixAndReview(author) : locale.recheck(reviewer)
  const contents = (
    <Box flexDirection="column" gap={plain ? 0 : 'xs'}>
      <Text wrap="wrap" {...(plain ? {} : { weight: 'semibold' as const })}>{locale.continueQuestion(build)}</Text>
      <Text wrap="wrap">{why}</Text>
      {agreed.length ? <Text wrap="wrap">{build ? locale.unfixed : unansweredByClaude(view) ? locale.openNow : locale.unchecked(author, reviewer)}</Text> : null}
      {agreed.map(line)}
      {disputed.length ? <Text wrap="wrap">{locale.disagrees(author)}</Text> : null}
      {disputed.map(line)}
      {waiting.length ? <Text wrap="wrap">{locale.parkedReason(author)}</Text> : null}
      {waiting.map(line)}
      {view.requestChecks.length ? <Box flexDirection="column">
        <Text wrap="wrap">{locale.acceptGap}</Text>
        {view.requestChecks.map(check => <Text key={check.who} wrap="wrap">{checkText(check)}</Text>)}
      </Box> : null}
      {sent ? <Text wrap="wrap">{continuationReceipt(sent)}</Text>
        : escalation ? <Box flexDirection="column">
            {button('more', escalation)}
            <Text wrap="wrap">{more + (view.roundMinutes ? ' ' + locale.roundTime(view.roundMinutes) : '')}</Text>
          </Box> : null}
      {!sent && escalation ? <Box flexDirection="column">
        {button('as-is', escalation)}
        <Text wrap="wrap">{build ? locale.endBuild : locale.endReview}</Text>
      </Box> : null}
      {!sent && escalation ? <Text wrap="wrap" color="subtle">{locale.replyInOwnWords}</Text> : null}
    </Box>
  )
  return plain ? contents : card(kit, 'continuation', sent ? 'success' : 'warning', contents)
}

const stackDemoChoices = (width: number, plain: boolean) => width - (plain ? 0 : 4) < 80

// The plain demo keeps its advertised hotkeys even without card styling.
function decisionBlock($: EngineInterface, kit: PaneKit, view: TwiceView, width: number, escalation?: TwiceEscalation, plain = false, compact = false) {
  if (isContinuation(view)) return continuationBlock($, kit, view, escalation, plain)
  const { Box, Button, Text } = kit
  const issues = (view.decision?.issues ?? []).flatMap((id) => view.issues.find((issue) => issue.id === id) ?? [])
  // Reserve the card edges, the gap and the button's brackets and hotkey.
  // On narrow surfaces the buttons can stack and use the whole row.
  const inner = width - (plain ? 0 : 4)
  const padding = plain && view.id !== DEMO ? 2 : 5
  const stackDemo = view.id === DEMO && stackDemoChoices(width, plain)
  const labelWidth = (inner >= 68 && !stackDemo ? Math.floor((inner - 1) / 2) : inner) - padding
  const decisionButtons = (hasOutcomes: boolean, first: RenderChildren, second: RenderChildren) => {
    if (stackDemo) return <Box flexDirection="column">{first}{second}</Box>
    const row = <Box flexWrap="wrap" gap={1}>{first}{second}</Box>
    return hasOutcomes ? row : (
      <Box flexDirection="column">
        {row}
        <Text dimColor wrap="wrap">{locale.replyInOwnWords}</Text>
      </Box>
    )
  }
  if (isRequestDecision(view) || (!view.decision?.cause && !issues.length)) {
    const sent = sentRequest(escalation)
    const options = view.requestChecks?.[0]?.options
    const labels = requestOptions(view)
    const buttons = requestLabels(options, labelWidth, inner - padding)
    const requestButton = (choice: TwiceRequestChoice, shown: TwiceEscalation) => {
      const label = buttons[choice]
      const onPress = () => sendDecisions($, view, shown, { request: choice })
      if (plain) return <Button key={`request-${choice}`} label={label} onPress={onPress} />
      return <Button key={`request-${choice}`} label={label} onPress={onPress} variant="secondary" hotkey={choice === 'require' ? '1' : '2'} />
    }
    const notes = (
      <Box flexDirection="column">
        {(view.requestChecks ?? []).map((check) => (
          <Text key={check.who} wrap="wrap">{checkText(check)}</Text>
        ))}
        {!sent && options ? (['require', 'accept'] as const).map((key) => buttons[key] !== options[key]
          ? <Text key={key} wrap="wrap">{`${locale.requestOptions[key]} · ${options[key]}`}</Text> : null) : null}
        {!sent && escalation?.atLimit
          ? <Text wrap="wrap">{locale.requestLimit(labels.require, labels.accept, view.round + 1)}</Text> : null}
        {sent ? <Text wrap="wrap">{requestReceipt(view, sent)}</Text>
          : escalation?.request === 'pending' && view.requestChecks.length
            ? decisionButtons(!!options, requestButton('require', escalation), requestButton('accept', escalation))
            : <Text wrap="wrap">{locale.requestGuidance}</Text>}
      </Box>
    )
    return plain ? notes : card(kit, 'request-check', sent ? 'success' : 'warning', notes)
  }
  if (!issues.length) {
    const reason = <Text wrap="wrap">{view.decision?.reason}</Text>
    return plain ? reason : card(kit, 'decision-reason', 'warning', reason)
  }
  const engine = engineName(view)
  const atLimit = isLimitDecision(view) && !parkedFirst(view)
  const outside = outsideCard(view)
  const single = issues.length === 1
  const direct = parkedFirst(view) || (single && !atLimit)
  const remaining = issues.filter((issue) => !escalation?.sent[issue.id])
  const picked = remaining.filter((issue) => pickedSide(escalation, issue)).length
  const left = unanswered(view, escalation).length - picked
  const next = issueRound(view, issues.map((issue) => escalation?.sent[issue.id] ?? pickedSide(escalation, issue)))
  const sideName = (side: TwiceChoice) => side === 'codex' ? engine : 'Claude'
  const choiceLabel = (issue: TwiceIssue, side: TwiceChoice) => {
    const selected = !direct && pickedSide(escalation, issue) === side
    const outcome = issue.choices?.[side]
    const full = outcome ? locale.choiceLabel(sideName(side), outcome, selected)
      : side === 'codex' ? locale.chooseCodex(selected, engine) : locale.chooseClaude(selected)
    const label = outcome ? clipLabel(full, labelWidth) : full
    return { selected, label, detail: label !== full ? outcome : undefined }
  }
  const choiceButton = (issue: TwiceIssue, side: TwiceChoice, shown: TwiceEscalation) => {
    const { selected, label } = choiceLabel(issue, side)
    const pick = issue.choices ? { side, outcome: issue.choices[side] } : side
    const onPress = async () => {
      if (view.id === DEMO) {
        await update($, demoAtom, current => !current || current.sent.C3 || current.opening !== (shown as TwiceDemo).opening
          ? current : { ...current, sent: { C3: side } })
        return scrollDemo($)
      }
      if (direct) return sendDecisions($, view, shown, { issues: [issue], singleChoice: side })
      if (await read($, demoAtom) || !await canAnswer($, view)) return
      return changeEscalation($, view.id, shown, (current) => current.sent[issue.id] ? current
        : { ...current, picked: { ...current.picked, [issue.id]: pick } })
    }
    // A surface finds a button again by its key after a redraw: a late press on the demo must never land on a real card.
    const buttonKey = `${view.id === DEMO ? 'demo-' : ''}pick-${side}-${issue.id}`
    const hotkey = single ? (side === 'codex' ? '1' : '2') : undefined
    if (plain) return <Button key={buttonKey} label={label} onPress={onPress} hotkey={view.id === DEMO ? hotkey : undefined} />
    return (
      <Button key={buttonKey} label={label} onPress={onPress} variant={selected ? 'primary' : 'secondary'}
        hotkey={hotkey} />
    )
  }
  const send = () => escalation && sendDecisions($, view, escalation, { issues: remaining })
  const label = atLimit ? locale.sendAtLimit(next) : locale.sendDecisions(picked, remaining.length)
  return (
    <Box flexDirection="column" gap={plain ? 0 : 'sm'}>
      {issues.map((issue) => {
        const side = escalation?.sent[issue.id]
        const outcome = escalation?.sentOutcomes?.[issue.id]
        const choicesRow = side ? <Text wrap="wrap">{outcome ? `${locale.sentStatus} · ${sideName(side)} · ${outcome}` : locale.sentRuling(sideName(side))}</Text>
          : escalation ? decisionButtons(atLimit || !!issue.choices, choiceButton(issue, 'codex', escalation), choiceButton(issue, 'claude', escalation))
          : null
        const fullChoice = (key: TwiceChoice) => {
          const { detail } = choiceLabel(issue, key)
          return !side && detail ? <Text wrap="wrap">{detail}</Text> : null
        }
        const heading = `${issue.id} · ${severityLabel(issue.severity)}`
        const title = [issue.title, failedFixes(issue)].filter(Boolean).join(' · ')
        const author = issue.authorPlain || issue.authorNote
        const reviewer = issue.plain || issue.codexReply
        const delegate = view.kind === 'build' ? author : reviewer
        const claude = view.kind === 'build' ? reviewer : author
        const why = view.id === DEMO ? view.decision?.reason : issue.parked || issue.lastAction === 'needs-user' ? locale.parkedReason(view.roles.author)
          : view.decision?.cause === 'deadlock' || issue.disputes >= 2 ? locale.deadlock(engine)
            : view.decision?.cause === 'stall' ? locale.stalled : atLimit ? '' : locale.policyStop
        const decision = [
          choicesRow,
          view.id === DEMO ? <Text key="demo-choose" wrap="wrap">{locale.demo.choose}</Text> : null,
          why ? <Text wrap="wrap">{why}</Text> : null,
        ]
        const key = `esc-${issue.id}`
        if (plain) return (
          <Box key={key} flexDirection="column">
            <Text>{issue.disputes ? `${heading} · ${locale.disputedTimes(issue.disputes)}` : heading}</Text>
            <Text wrap="wrap">{title}</Text>
            {decision}
            {delegate ? <Text>{`${engine}: ${delegate}`}</Text> : null}
            {fullChoice('codex')}
            {claude ? <Text>{`Claude: ${claude}`}</Text> : null}
            {fullChoice('claude')}
          </Box>
        )
        const contents = [
          <Box gap="sm" flexWrap="wrap" alignItems="center">
            {chip(kit, heading, severityColor(issue.severity))}
            {issue.disputes ? <Text size="caption" color="subtle">{locale.disputedTimes(issue.disputes)}</Text> : null}
          </Box>,
          <Text weight="semibold" wrap="wrap">{title}</Text>,
          ...decision,
          <Box flexDirection="column">
            <Text weight="semibold" color="suggestion">{engine}</Text>
            {delegate ? <Text wrap="wrap">{delegate}</Text> : null}
            {fullChoice('codex')}
          </Box>,
          <Box flexDirection="column">
            <Text weight="semibold" color="claude">Claude</Text>
            {claude ? <Text wrap="wrap">{claude}</Text> : null}
            {fullChoice('claude')}
          </Box>,
        ]
        return compact
          ? <Box key={key} flexDirection="column" borderStyle="round" borderColor="warning" paddingX="sm">{contents}</Box>
          : card(kit, key, 'warning', contents)
      })}
      {escalation && atLimit && remaining.length > 0 ? (
        <Box flexDirection="column">
          <Text key="round-limit" wrap="wrap">{locale.roundLimit(locale.roundOf(view.round, view.maxRounds))}</Text>
          {left > 0 ? <Text key="picks-left" wrap="wrap">{locale.picksLeft(left)}</Text> : null}
          <Text dimColor wrap="wrap">{outside.length
            ? locale.otherOpenIssues(outside.map((i) => i.id).join(', ')) : locale.roundHint(view.roles.author)}</Text>
        </Box>
      ) : null}
      {escalation && !direct && remaining.length > 0 && (!atLimit || left === 0) ? (
        plain ? <Button key="send-decisions" label={label} onPress={send} />
          : <Button key="send-decisions" variant="primary" label={label} onPress={send} />
      ) : null}
      {escalation && atLimit && !remaining.length
        ? <Text key="round-receipt" wrap="wrap">{locale.roundReceipt(next)}</Text> : null}
    </Box>
  )
}

function turnActivity({ Box, Markdown, Text }: PaneKit, view: TwiceView) {
  return [
    view.narration ? <Markdown text={clip(`${engineName(view)}${wordsAge(view)}: ${view.narration}`, NARRATION_MAX)} /> : null,
    view.plan.length ? (
      <Box flexDirection="column">
        {view.plan.map((step, n) => (
          <Box key={`plan-${n}`} gap="sm">
            <Text color={step.done ? 'success' : 'subtle'}>{step.done ? '☑' : '☐'}</Text>
            <Box flexGrow={1} flexShrink={1} minWidth={0}><Text dimColor={step.done} wrap="wrap">{step.text}</Text></Box>
          </Box>
        ))}
      </Box>
    ) : null,
    view.activity.length ? (
      <Box flexDirection="column">
        {view.activity.map((what, n) => <Box key={`act-${n}`}><Text dimColor wrap="wrap">{`  · ${what}`}</Text></Box>)}
      </Box>
    ) : null,
    view.commands ? <Text size="caption" color="subtle">{locale.commandsCompleted(view.commands)}</Text> : null,
  ]
}

function nowBlock(kit: PaneKit, view: TwiceView) {
  const { Progress, Text } = kit
  const { what, freshness } = nowText(view)
  const now = locale.now(what)
  return card(kit, 'now', 'subtle', [
    Progress ? <Progress label={freshness ? now : locale.nowHeading} valueText={freshness || what} color="suggestion" />
      : <Text wrap="wrap">{[now, freshness].filter(Boolean).join(' · ')}</Text>,
    ...turnActivity(kit, view),
  ])
}

function issueResult(issue: TwiceIssue) {
  if (issue.status === 'open') return failedFixes(issue)
  return issue.recheck ? recheckResult(issue.recheck) : ''
}

function recheckResult({ state, checks, other }: TwiceRecheck, expanded = false) {
  // A newer runner can add a result this pane cannot name. Still show its original checks.
  if (typeof state !== 'string' || !Object.hasOwn(locale.recheckRow, state)) return ''
  const runs = checks.flatMap(c => c.again ?? [])
  const failed = runs.filter(run => run.exit !== 0)
  if (!expanded) return locale.recheckRow[state](checks.length, runs.length, failed.length)
  if (state === 'none') return locale.recheckLine.none(checks.length)
  if (state === 'other') return other ? locale.recheckLine.other(checks.length, runs.length, other.round) : ''
  const run = failed[0] ?? runs[0]
  return run ? locale.recheckLine[state](checks.length, runs.length, run.round, run.exit, failed.length) : ''
}

function issueHistory({ Box, Text }: PaneKit, view: TwiceView, issue: TwiceIssue, ruling = '', plain = false) {
  const { recheck } = issue
  const result = recheck ? recheckResult(recheck, true) : ''
  const repeated = recheck && ['passed', 'failed'].includes(recheck.state) ? result : ''
  const answer = issue.lastAction ? ` (${actionLabel(issue.lastAction)})` : ''
  const author = issue.authorNote ? `${view.roles.author}${answer}: ${issue.authorNote}` : ''
  const reviewer = issue.codexReply ? `${view.roles.reviewer}: ${issue.codexReply}` : ''
  const said = [
    issue.plain,
    issue.authorPlain ? `${view.roles.author}: ${issue.authorPlain}` : '',
    ...(recheck ? [author, result, reviewer] : [reviewer, author]),
    ruling,
    [statusLabel(issue.status), issue.parked ? locale.parkedForOwner : '', issue.disputes ? locale.disputes(issue.disputes) : '']
      .filter(Boolean).join(' · '),
  ].filter(Boolean)
  if (!said.length) return null
  return (
    <Box flexDirection="column" {...(plain ? {} : { paddingLeft: 'md' as const, gap: 'xs' as const })}>
      {recheck?.checks.slice(0, CHECK_PREVIEW).map((check, n) => (
        <Box key={`failure-${issue.id}-${n}`} flexDirection="column">
          <Text wrap="wrap">{locale.checkNote(recheck.round, oneLine(check.note) || locale.verificationChecks.failed)}</Text>
          <Text dimColor wrap="wrap">{`${checkCommand(check.command)} (exit ${check.exit})`}</Text>
        </Box>
      ))}
      {recheck && recheck.checks.length > CHECK_PREVIEW
        ? <Text dimColor wrap="wrap">{locale.checksLeft(recheck.checks.length - CHECK_PREVIEW)}</Text> : null}
      {said.map((text, n) => (
        <Box key={`said-${issue.id}-${n}`}>
          <Text {...(text === repeated ? {} : { color: 'subtle' as const })} wrap="wrap">{text}</Text>
        </Box>
      ))}
    </Box>
  )
}

function plainRechecks(kit: PaneKit, view: TwiceView) {
  const { Box, Text } = kit
  return view.issues.filter(i => i.recheck).map(issue => (
    <Box key={`issue-${issue.id}`} flexDirection="column">
      <Text dimColor wrap="wrap">{[issue.id, issue.title, issueResult(issue)].filter(Boolean).join(' · ')}</Text>
      {issueHistory(kit, view, issue, '', true)}
    </Box>
  ))
}

function issuesBlock(kit: PaneKit, view: TwiceView, expanded: Record<string, boolean>, toggle: ToggleFold) {
  const { Box, Button, Progress, Text } = kit
  const badge = (id: string, severity: string, mark: string, color: ThemeKey) => (
    <Box gap="xs" alignItems="center" flexShrink={0}>
      <Text color={color}>{mark}</Text>
      <Text mono>{id}</Text>
      {chip(kit, severityLabel(severity), severityColor(severity))}
    </Box>
  )

  if (view.kind === 'audit') {
    if (view.phase !== 'done') return null
    return (
      <Box flexDirection="column" gap="sm">
        {view.result ? <Text wrap="wrap">{locale.result(view.result)}</Text> : null}
        {view.findings.length > 0 ? <Text size="heading" weight="semibold">{locale.findings(view.findings.length)}</Text> : null}
        {view.findings.map((finding) => (
          <Box key={`finding-${finding.id}`} gap="sm" alignItems="flex-start">
            {badge(finding.id, finding.severity, '●', 'suggestion')}
            <Box flexDirection="column" flexShrink={1} flexGrow={1} minWidth={0}>
              <Text wrap="wrap">{finding.title}</Text>
              {finding.location ? <Text size="caption" color="subtle" mono wrap="wrap">{finding.location}</Text> : null}
            </Box>
          </Box>
        ))}
        <Text size="caption" color="subtle" wrap="wrap">{locale.reportHint}</Text>
      </Box>
    )
  }

  if (!view.issues.length) return null
  const open = view.issues.filter((issue) => issue.status === 'open' && !issue.parked)
  const parked = view.issues.filter((issue) => issue.status === 'open' && issue.parked)
  const closed = view.issues.filter((issue) => issue.status !== 'open')
  const closedKey = `${view.id}:closed`
  const ruling = view.id === DEMO && view.decision?.action === 'owner-decided' ? view.decision.reason : ''
  const expandClosed = closed.length === view.issues.length || !!ruling
  const showClosed = expanded[closedKey] ?? expandClosed
  const fraction = locale.closedFraction(closed.length, view.issues.length)

  const issueRow = (issue: TwiceIssue) => {
    const key = `${view.id}:${issue.id}`
    const shown = expanded[key] ?? false
    const isClosed = issue.status !== 'open'
    const color = issue.status === 'resolved' ? 'success' : isClosed ? 'inactive' : issue.parked ? 'warning' : 'suggestion'
    const quote = isClosed ? '' : issue.quoteCheck?.mark === 'MISSING' ? locale.quoteMissing
      : issue.quoteCheck?.mark.startsWith('other_file:') ? locale.quoteOtherFile
      : issue.quoteCheck?.mark.startsWith('partial:') ? locale.quotePartial : ''
    const result = issueResult(issue)
    return (
      <Box key={`issue-${issue.id}`} flexDirection="column">
        <Box gap="sm" alignItems="flex-start">
          <Button key={`fold-${key}`} label={shown ? '▾' : '▸'} plain dimColor onPress={toggle(key)} />
          {badge(issue.id, issue.severity, statusMark(issue), color)}
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text dimColor={isClosed} wrap="wrap">
              {`${issue.title}${quote ? ` · ${quote}` : ''}${issue.disputes ? ` ⚔×${issue.disputes}` : ''}${result ? ` · ${result}` : ''}`}
            </Text>
          </Box>
        </Box>
        {shown ? issueHistory(kit, view, issue, issue.id === 'C3' ? ruling : '') : null}
      </Box>
    )
  }

  return (
    <Box key="issues" flexDirection="column" gap="sm">
      <Box gap="sm" alignItems="center" flexWrap="wrap">
        <Text size="heading" weight="semibold">{locale.issuesHeading}</Text>
        {parked.length > 0 ? <Text size="caption" color="subtle" wrap="wrap">{locale.parkedIssues(parked.length)}</Text> : null}
      </Box>
      {Progress
        ? <Progress label={locale.closedLabel} value={closed.length} max={view.issues.length} valueText={fraction} color="success" />
        : <Text size="caption" color="subtle" wrap="wrap">{`${progress(closed.length, view.issues.length)} ${locale.closedLabel} · ${fraction}`}</Text>}
      {[...open, ...parked].map(issueRow)}
      {closed.length > 0 ? (
        <Button key="fold-closed" label={locale.closedIssues(showClosed, closed.length)} plain dimColor onPress={toggle(closedKey, expandClosed)} />
      ) : null}
      {showClosed ? closed.map(issueRow) : null}
    </Box>
  )
}

async function detailsBlock($: EngineInterface, kit: PaneKit, view: TwiceView, expanded: Record<string, boolean>, toggle: ToggleFold, root: string, plain = false) {
  const { Box, Button, Text } = kit
  const key = `${view.id}:details`
  const shown = expanded[key] ?? false
  const elapsed = clock(view.rounds.reduce((sum, round) => sum + round.seconds, 0) * 1000)
  const score = view.score
  const showScore = view.kind !== 'audit' && Object.values(score).some((n) => n > 0)
  const report = `${root}/${view.id}/report.md`
  const hasReport = shown && root && (await $.fs.stat(report).catch(() => null))?.kind === 'file'
  const counts = view.rounds.map((r) => r.open)
  const decision = ownerEnded(view) ? ownerEnding(view)
    : view.decision && (view.id === DEMO ? view.decision.reason : locale.decision(view.decision.action, view.decision.reason))
  const history = shown && counts.length ? locale.openByRound(sparkline(counts), counts.join(' → ')) : ''
  const totals = shown ? tokenTotals(view) : ''
  const button = <Button key="details" label={locale.details(shown, view.rounds.length, elapsed)} plain dimColor onPress={toggle(key)} />
  if (plain) return (
    <Box flexDirection="column">
      {button}
      {shown ? <Text wrap="wrap">{decision}</Text> : null}
      {shown ? <Text wrap="wrap">{history}</Text> : null}
    </Box>
  )
  return (
    <Box flexDirection="column" gap="sm">
      {button}
      {shown ? (
        <Box flexDirection="column" gap="sm" paddingLeft="sm">
          <Text size="caption" mono wrap="wrap">{locale.sessionId(view.id)}</Text>
          {view.subject && paneSubject(view) !== view.subject ? <Text size="caption" wrap="wrap">{view.subject}</Text> : null}
          <Text size="caption" wrap="wrap">{locale.model(modelText(view.codexModel, engineName(view)))}</Text>
          {view.isProcessGone && view.runningRound ? turnActivity(kit, view) : null}
          {decision ? <Text wrap="wrap">{decision}</Text> : null}
          {hasReport ? <Text size="caption" color="subtle" mono wrap="wrap">{locale.reportPath(report)}</Text> : null}
          {showScore ? (
            <Box flexDirection="column" gap="xs">
              <Text weight="semibold">{locale.scoreHeading}</Text>
              <Text wrap="wrap">{locale.authorScore(view.roles.author, score.fixed, score.disputed, score.parked)}</Text>
              <Text wrap="wrap">{locale.reviewerScore(view.roles.reviewer, score.conceded, score.ownerDecided)}</Text>
            </Box>
          ) : null}
          {view.kind !== 'audit' && counts.length > 0 ? (
            <Text size="caption" color="subtle" wrap="wrap">{history}</Text>
          ) : null}
          {totals ? <Text size="caption" color="subtle" wrap="wrap">{totals}</Text> : null}
          {view.rounds.map((round) => (
            <Box key={`round-${round.n}`}>
              <Text size="caption" color="subtle" wrap="wrap">
                {locale.roundSummary(round.n, clock(round.seconds * 1000), ownerEnded(view) && round.n === view.round ? '' : round.verdict,
                  view.kind === 'audit' ? null : round.open,
                  round.tokens === null ? '' : tokenCount(round.tokens, round.cached, true))}
              </Text>
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  )
}

function footerLabel(view: TwiceView, escalation?: TwiceEscalation) {
  if (view.isQueued) return view.isProcessGone ? 'DiffTwice ⚠️ retry' : locale.footerQueued(view.queuedAhead)
  if (view.runningRound) return view.isProcessGone ? 'DiffTwice ⚠️ retry' : `DiffTwice r${view.runningRound} ⏳ ${clock(view.elapsedMs)}`
  if (answered(view, escalation)) return `DiffTwice · ${locale.sentStatus}`
  if (view.phase === 'escalated') return isRequestDecision(view) ? `DiffTwice 🙋 ${locale.requestDecision}` : locale.footerEscalated
  if (view.phase === 'codex-failed') return locale.footerFailed
  return `DiffTwice r${view.round} ${view.phase === 'awaiting-review' ? '🔍' : '✍️'}`
}

// "DiffTwice ×5 ⏳3 ⏸1 🙋" for several tasks: how many run, wait in the queue, and need the owner.
function footerSummary(active: TwiceView[], escalations: Record<string, TwiceEscalation>) {
  const running = active.filter((v) => v.runningRound && !v.isProcessGone).length
  const queued = active.filter((v) => v.isQueued && !v.isProcessGone).length
  const pending = active.filter((view) => view.phase === 'escalated' && !answered(view, escalationFor(view, escalations)))
  const needYou = pending.length > 0 || active.some((v) => v.phase === 'codex-failed' || v.isProcessGone)
  const request = pending.some(isRequestDecision)
  return `DiffTwice ×${active.length}${running ? ` ⏳${running}` : ''}${queued ? ` ⏸${queued}` : ''}${needYou ? ' 🙋' : ''}${request ? ` ${locale.requestDecision}` : ''}`
}

const escalationDetail = (v: TwiceView, escalation?: TwiceEscalation) =>
  isContinuation(v) ? locale.continueQuestion(v.kind === 'build') : unanswered(v, escalation).join(', ') || v.decision?.reason || ''

// One line per task for the pane's list: what it is, where it stands, how long, on what model.
function taskLine(v: TwiceView, escalation?: TwiceEscalation) {
  if (wrongCommit(v)) return `${comparisonWords(v).chip} · ${v.label}`
  const model = modelTag(v.codexModel, engineName(v))
  if (v.isProcessGone) return locale.taskGone(v.label)
  if (v.isQueued) return locale.taskQueued(v.label, v.queuedAhead, clock(v.elapsedMs))
  if (v.runningRound) return locale.taskRunning(v.label, v.runningRound, v.maxRounds, clock(v.elapsedMs), model)
  if (v.phase === 'escalated') {
    if (answered(v, escalation)) return `${v.label} · ${locale.sentStatus}`
    if (isRequestDecision(v)) return `🙋 ${v.label} · ${locale.requestDecision}`
    if (isContinuation(v)) return `🙋 ${v.label} · ${locale.continueQuestion(v.kind === 'build')}`
    return locale.taskEscalated(v.label, unanswered(v, escalation).join(', '))
  }
  if (v.kind === 'audit' && v.phase === 'done') return locale.taskAuditDone(v.label, v.findings.length)
  if (ownerEnded(v)) return `${v.label} · ${locale.endedByOwner}`
  return locale.taskOther(taskPhase(v), v.label, v.phase === 'codex-failed' ? v.round + 1 : v.round, v.maxRounds)
}

function phaseForClaude(view: TwiceView, escalations: Record<string, TwiceEscalation>) {
  if (view.phase !== 'escalated') return phaseLabel(view.phase, engineName(view))
  return answered(view, escalationFor(view, escalations)) ? locale.noteSent : locale.noteOwner
}

// Several tasks at once: one short line each, so the note stays small.
function tasksNote(active: TwiceView[], runner: string, escalations: Record<string, TwiceEscalation>) {
  const each = active.map((v) => {
    const open = v.issues.filter((i) => i.status === 'open' && !i.parked).length
    return locale.taskNote(v.id, v.kind, v.label, v.runningRound ?? v.round, v.maxRounds, phaseForClaude(v, escalations), open)
  })
  return locale.tasksNote(active.length, each.join('; '), runner)
}

function contextNote(view: TwiceView, runner: string, escalations: Record<string, TwiceEscalation>) {
  const phase = phaseForClaude(view, escalations)
  if (view.kind === 'audit') {
    return locale.auditNote(view.id, view.subject, view.runningRound ? locale.codexWorking(engineName(view)) : phase, view.phase === 'done' ? view.findings.length : null, runner)
  }
  const open = view.issues.filter((i) => i.status === 'open' && !i.parked).map((i) => `${i.id} [${i.severity}] ${clip(i.title, 60)}`)
  const parked = view.issues.filter((i) => i.status === 'open' && i.parked).map((i) => i.id)
  return [
    locale.reviewNote(view.id, view.kind, view.subject, view.runningRound ?? view.round, view.maxRounds, Boolean(view.runningRound), phase, view.decision ? locale.noteDecision(view.decision.action, view.decision.reason) : ''),
    open.length ? locale.noteOpen(open.join('; ')) : locale.noOpenIssues,
    parked.length ? locale.noteParked(parked.join(', ')) : '',
    locale.noteNext(runner, view.id),
  ].filter(Boolean).join(' ')
}

// Forgets the task picked in the list, unless the person has just picked another one. The usual order decides again.
async function dropPick($: EngineInterface, id: string): Promise<string> {
  await update($, focusAtom, (current) => rememberedFocus = current === id ? '' : current)
  return (await read($, focusAtom)) ?? ''
}

async function selectTask($: EngineInterface, id: string) {
  if (lastComparison && lastComparison.id !== id) lastComparison = undefined
  await update($, focusAtom, () => rememberedFocus = id)
  await leaveDemo($)
}

function taskList($: EngineInterface, { Box, Text, Button }: PaneKit, list: TwiceView[], width: number,
  escalations: Record<string, TwiceEscalation>, view: TwiceView | null) {
  return (
    <Box flexDirection="column">
      <Text size="caption" color="subtle" wrap="wrap">
        {locale.taskCounts(list.filter((v) => v.runningRound).length, list.filter((v) => v.isQueued).length, list.length)}
      </Text>
      {list.map((task) => {
        const selected = task.id === view?.id
        const escalation = escalationFor(task, escalations)
        const label = clip(`${selected ? '▸' : ' '} ${taskLine(task, escalation)}`, width)
        return (
          <Button key={`task-${task.id}`} label={label} plain onPress={() => selectTask($, task.id)}>
            <Text weight={selected ? 'semibold' : 'regular'} color={paneStatus(task, escalation).tone}>{label}</Text>
          </Button>
        )
      })}
    </Box>
  )
}

// ---------------------------------------------------------------- hooks

// The example exists only in the pane. Never publish it to the runner-backed atoms.
const DEMO = ':demo:'
const demoPhones = { codex: '020 7946 0123', claude: '020 7946 0456' }
const demoAtom = atom({ plugin: 'difftwice', key: 'demo' } as const, null)
let openings = 0
async function scrollToStart($: EngineInterface) {
  // An older host can lack scroll, and some surfaces refuse to move the pane.
  try { await $.ui.scroll({ in: PANE, to: 'start' }) } catch {}
}
const scrollDemo = async ($: EngineInterface) => { if (await read($, demoAtom)) await scrollToStart($) }

// Leaves the demo that is open, or only the given opening of it. Then the task drawn in its place starts from the top.
async function leaveDemo($: EngineInterface, opening?: string) {
  let left = false
  await update($, demoAtom, (demo) => {
    left = !!demo && (opening === undefined || demo.opening === opening)
    return left ? null : demo
  })
  if (left && opening !== undefined) await scrollToStart($)
  return left
}

async function startDemo($: EngineInterface, open = false) {
  await update($, expandedAtom, folds => Object.fromEntries(Object.entries(folds).filter(([key]) => !key.startsWith(DEMO + ':'))))
  const known = (await $.fs.list(await stateRoot($)).catch(() => [])).filter((entry) => entry.kind === 'dir').map((entry) => entry.name)
  const since = await $.clock.now()
  await update($, demoAtom, () => ({
    round: 3, openedAt: '2026-01-01T00:03:00Z', picked: {}, sent: {}, opening: `${since}:${++openings}`, since, known,
  }))
  const opened = open ? await showPane($, true) : undefined
  await scrollDemo($)
  return opened
}

function demoView(shown: TwiceEscalation) {
  const d = locale.demo
  const side = shown.sent.C3
  const fixed = { by: 'claude', action: 'fixed', note: d.fix }
  const disputed = { by: 'claude', action: 'disputed', note: d.quote }
  const author = { by: 'claude', action: 'disputed', note: d.author(demoPhones.claude), choice: d.claude }
  // A pick settles the question for the owner. C3 stays open until the next round.
  const view = buildView({
    id: DEMO, cwd: 'acme/contacts-import', kind: 'code', phase: side ? 'awaiting-author' : 'escalated',
    round: shown.round, maxRounds: 10, updatedAt: shown.openedAt,
    decision: side ? { action: 'owner-decided', reason: `${d.decided} · ${side === 'codex' ? 'Codex' : 'Claude'} · ${d[side]} · ${demoPhones[side]}`, issues: [] }
      : { action: 'escalate', cause: 'deadlock', reason: d.deadlock, issues: ['C3'] },
    rounds: [
      { n: 1, verdict: 'revise', open: 3, startedAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:01:00Z' },
      { n: 2, verdict: 'revise', open: 1, startedAt: '2026-01-01T00:01:00Z', finishedAt: '2026-01-01T00:02:00Z' },
      { n: 3, verdict: 'revise', open: 1, startedAt: '2026-01-01T00:02:00Z', finishedAt: shown.openedAt },
    ],
    issues: {
      C1: { id: 'C1', severity: 'high', title: d.empty, status: 'resolved', author: fixed,
        recheck: { state: 'passed', round: 1, checks: [
          { command: 'pytest -q -k test_empty_csv', exit: 1, note: d.repro, again: { round: 2, exit: 0 } },
        ] },
        codexReply: d.resolved, history: [{ by: 'codex', body: d.repro }, fixed, { by: 'codex', reply: d.resolved }] },
      C2: { id: 'C2', severity: 'medium', title: d.bom, status: 'withdrawn', author: disputed, history: [disputed] },
      C3: { id: 'C3', severity: 'medium', title: side ? d.contact : d.phone, disputes: 2, status: 'open', author,
        codexReply: d.reviewer(demoPhones.codex), choices: { codex: { text: d.codex }, claude: { text: d.claude } },
        history: [{ ...author, round: 1 }, { ...author, round: 2 }] },
    },
  }, Date.parse(shown.openedAt), null, null, null)
  // Count the ruling separately from Claude's two disputes.
  if (side) view.score.ownerDecided = 1
  return view
}

async function demoPane($: EngineInterface, kit: PaneKit, width: number, shown: TwiceDemo, task: TwiceView | null,
  list: TwiceView[], escalations: Record<string, TwiceEscalation>,
  pane: { surface: string, props: { placement?: string, scroll?: { bodyRows: number } | null } }, plain = false) {
  const { Box, Text, Button } = kit
  const d = locale.demo
  const view = demoView(shown)
  const side = shown.sent.C3
  const badge = plain ? <Text>{d.chip}</Text> : chip(kit, d.chip, 'suggestion', 'demo-chip')
  // A task that was running before the person opened the demo stays in sight and one press away.
  const real = [task, ...list].find((v) => v?.isMine && activeInPane(v))
  const realLine = real ? d.real(taskLine(real, escalationFor(real, escalations))) : ''
  if (pane.props.placement === 'widget') return <Box flexDirection="column"><Text>{paneTitle(view)}</Text>{badge}
    {real ? <Text maxLines={1} wrap="truncate-end">{realLine}</Text> : null}
  </Box>
  // It shares the first row when at least the task's name fits there: the choices stay in the first six rows.
  // What does not fit goes under it. A wrapped row would put its gap, an empty line, between the two.
  const cells = (parts: string[]) => parts.reduce((sum, text) => sum + cellsOf(text) + 1, -1)
  const room = width - cells([` ${d.chip} `, paneTitle(view), `[ ${d.leave} ]`, '[  ]'])
  // Going back to the task that waits under the demo is no pick either: the next task may still take the pane.
  const back = async (id: string) => (await focusedView($))?.id === id ? leaveDemo($) : selectTask($, id)
  const toReal = real ? <Button key="demo-real-task" label={clipLabel(realLine, room >= 24 ? room : width - 4)} onPress={() => back(real.id)} /> : null
  // With normal card spacing, the last line of the hint fits in 12 rows, or 13 with stacked choices.
  const compact = pane.surface === 'terminal' && pane.props.placement === 'inline'
    && (pane.props.scroll?.bodyRows ?? Infinity) < (stackDemoChoices(width, plain) ? 13 : 12)
  const { expanded, toggle } = await paneFolds($)
  const phone = view.issues.find(issue => issue.id === 'C3')
  const crash = view.issues.find(issue => issue.id === 'C1')!
  const proof = `C1 · ${issueResult(crash)}`
  const isProven = expanded[`${DEMO}:proof`] ?? false
  const isHintBeside = cells([`3: [ ▸ ${proof} ]`, d.proof]) <= width
  const closed = view.issues.filter(issue => issue.status !== 'open').length
  return (
    <Box width={width} flexDirection="column" gap={1}>
      <Box flexDirection="column" gap={compact ? 0 : 1}>
        <Box flexWrap="wrap" gap={1}>
          {badge}
          <Text>{paneTitle(view)}</Text>
          <Button key="leave-demo" label={d.leave} onPress={() => leaveDemo($)} />
          {room >= 24 ? toReal : null}
        </Box>
        {room >= 24 ? null : toReal}
        {side ? <Box key="esc-C3" flexDirection="column">
          <Text wrap="wrap">{view.decision?.reason}</Text>
          {/* The point of the plugin: the same check failed and then passed. Its two runs open right here. */}
          {plain ? <Text wrap="wrap">{proof}</Text> : <Box flexDirection={isHintBeside ? 'row' : 'column'} gap={isHintBeside ? 1 : 0}>
            <Button key="demo-proof" label={`${isProven ? '▾' : '▸'} ${proof}`} hotkey="3" onPress={toggle(`${DEMO}:proof`)} />
            {isProven ? null : <Text key="demo-proof-hint" wrap="wrap">{d.proof}</Text>}
          </Box>}
          {/* Six rows of a small terminal hold the two runs. What each side said is in the list of issues. */}
          {isProven && !plain ? <Box key="demo-proof-runs">
            {issueHistory(kit, view, compact ? { ...crash, authorNote: '', codexReply: '' } : crash, '', compact)}
          </Box> : null}
          <Text wrap="wrap">{side === 'codex' ? d.change : d.keep}</Text>
          {plain ? <Text wrap="wrap">{`Codex: ${phone?.codexReply}`}</Text> : null}
          {plain ? <Text wrap="wrap">{`Claude: ${phone?.authorNote}`}</Text> : null}
        </Box> : decisionBlock($, kit, view, width, shown, plain, compact)}
        {side ? <Box key="demo-next" flexDirection="column">
          <Text wrap="wrap">{`${d.check} · ${paneCommand()} doctor`}</Text>
          {/* Before the command: a small pane can end right after it. */}
          <Text wrap="wrap">{d.cost}</Text>
          <Text wrap="wrap">{`${d.start} · /difftwice:run code`}</Text>
        </Box> : null}
      </Box>
      <Box flexDirection="column">
        <Text wrap="wrap">{`${paneSubject(view)} · ${locale.roundOf(view.round, view.maxRounds)}`}</Text>
        <Text key="demo-notice" wrap="wrap">{d.notice}</Text>
        <Text key="demo-hint" wrap="wrap">{d.exit}</Text>
      </Box>
      {plain ? list.map(task => <Button key={`task-${task.id}`} plain label={clip(taskLine(task, escalationFor(task, escalations)), width)}
        onPress={() => selectTask($, task.id)} />)
        : list.length ? taskList($, kit, list, width, escalations, null) : null}
      <Box key="demo-history" flexDirection="column">
        <Text wrap="wrap">{d.fixed}</Text>
        <Text wrap="wrap">{d.withdrawn}</Text>
      </Box>
      {plain ? <Box flexDirection="column">
        {side ? <Text>{`${locale.closedLabel} · ${locale.closedFraction(closed, view.issues.length)}`}</Text> : null}
        {plainRechecks(kit, view)}
        <Text>{`C2 · ${d.bom} · ${d.quote}`}</Text>
      </Box> : issuesBlock(kit, view, expanded, toggle)}
      {plain && !side ? null : await detailsBlock($, kit, view, expanded, toggle, '', plain)}
    </Box>
  )
}

// Why the diagnostics gave no answer, as far as that can be told without Node. A program that did not start proves
// little: a missing working folder fails the same way, with ENOENT. So ask the shell before calling Node missing.
async function nodeTrouble($: EngineInterface, hasRun: boolean) {
  const d = locale.doctor
  const ask = async (argv: string[]) => {
    const result = await $.process.run(argv, { cwd: '/', timeoutMs: 5000 }).catch(() => null)
    return result?.exitCode === 0 ? result.stdout.trim() : ''
  }
  if (!hasRun && await ask(['/bin/sh', '-c', 'if command -v node >/dev/null 2>&1; then echo found; else echo missing; fi']) === 'missing') {
    return `✗ ${d.noNode}`
  }
  const [, version = '', major] = /^v((\d+)\.\d+\.\d+\S*)$/.exec(await ask(['node', '--version'])) ?? []
  return Number(major) < 22 ? `✗ Node ${version}${d.end}${locale.doctorHints.node}` : ''
}

async function doctor($: EngineInterface) {
  const script = `${$.plugin.root}/scripts/difftwice.mjs`
  const d = locale.doctor
  let hasRun = false
  try {
    const result = await $.process.run(['node', script, 'doctor', '--json'], {
      cwd: await $.session.cwd(), timeoutMs: 30000,
      env: { DIFFTWICE_HOME: await stateRoot($), CLAUDE_CODE_SESSION_ID: mySessionId },
    })
    hasRun = true
    if (![0, 1].includes(result.exitCode)) throw new Error()
    const { checks } = JSON.parse(result.stdout)
    const fields: Record<string, string[]> = {
      node: ['version'], git: ['version'], ps: ['readable'],
      codex: ['bin', 'found', 'version', 'model', 'effort', 'modelSource', 'effortSource', 'listed', 'signedIn'],
      agy: ['bin', 'found', 'model', 'effort', 'modelSource', 'effortSource', 'checked'],
      engine: ['engine', 'source', 'sandbox', 'sandboxSource', 'mode', 'modeSource'], state: ['path', 'access'],
      directory: ['branch', 'changed'], timeout: ['timeoutMin', 'timeoutSource'], language: ['language', 'source'],
    }
    if (!Array.isArray(checks) || checks.length !== Object.keys(fields).length
      || new Set(checks.map(c => c.id)).size !== checks.length) throw new Error()
    return checks.map(({ id, status, values: v, next }) => {
      if (!Object.hasOwn(fields, id) || !v || !fields[id]!.every(field => Object.hasOwn(v, field))
        || !['ok', 'info', 'warn', 'fail'].includes(status) || (!next && !['ok', 'info'].includes(status))) throw new Error()
      if (status === 'info') {
        if (!['agy', 'codex'].includes(id) || v.found || next) throw new Error()
        return oneLine(`– ${id === 'agy' ? 'agy' : 'Codex'} ${v.bin} (${d.optional})`)
      }
      const mark = ({ ok: '✓', warn: '⚠', fail: '✗' } as Record<string, string>)[status]
      const setting = (value: string | number | null, source: string) => value == null ? d.fallback
        : `${value} (${source === 'default' ? d.fallback : source})`
      const model = `${d.model} ${setting(v.model, v.modelSource)} · ${d.effort} ${setting(v.effort, v.effortSource)}`
      const values: Record<string, string> = {
        node: `Node ${v.version}`, git: `Git ${v.version ?? d.missing}`,
        ps: `ps · ${d.identity}`,
        codex: `Codex ${v.bin} (${v.found ? v.version ?? '?' : d.missing}) · ${model} · ${v.signedIn == null ? '' : (v.signedIn ? d.signedIn : d.signedOut) + ' · '}${v.listed == null ? d.unknown : v.listed ? d.listed : d.absent}${v.permissions ? ` · ${v.permissions} → --sandbox inherit` : ''}`,
        // An installed agy proves nothing about its account.
        agy: `agy ${v.bin} ${v.found ? '' : d.missing} · ${model} · ${d.unchecked}`,
        engine: `${d.engine} · ${setting(v.engine, v.source)} · ${d.sandbox} ${setting(v.sandbox, v.sandboxSource)}${v.sandbox === 'inherit' && v.mode ? ` → ${v.mode}` : ''}`,
        state: `${d.state} · ${v.path} · ${d[v.access as 'writable' | 'creatable' | 'blocked']}`,
        directory: v.branch ? `Git ${v.branch} · ${d.files} · ${v.changed ?? '?'}` : d.outside,
        timeout: `${d.turnLimit} ${setting(v.timeoutMin, v.timeoutSource)}`,
        language: `${d.language} · ${v.source === 'prompt' ? d.prompt : `${v.language ?? '?'} (${v.source})`}`,
      }
      const parts: string[] = []
      // Without any engine both Codex and the engine row advise the same. Say it once, on the row that decides.
      if (next && !(next.key === 'noEngine' && id === 'codex' && checks.some(c => c.id === 'engine' && c.next?.key === 'noEngine'))) {
        const hint = locale.doctorHints[next.key as keyof Locale['doctorHints']]
        const args = next.values
        if (typeof hint === 'function') parts.push(hint({ ...v, name: engineName(v) }, args))
        else if (typeof hint === 'string') parts.push(hint)
        else throw new Error()
        if (args.other && next.key !== 'otherEngine') parts.push(`--engine ${args.other}`)
        if (args.models && next.key === 'model') parts.push(...args.models.map((m: string) => `--model ${m}`))
        if (args.efforts && next.key === 'effort') parts.push(...args.efforts.map((level: string) => `--effort ${level}`))
      }
      return oneLine(`${mark} ${values[id]}` + (parts.length ? d.end + parts.join(' ') : ''))
    }).join('\n')
  } catch {
    return await nodeTrouble($, hasRun) || `${d.error} · node ${runnerCommand($)} doctor`
  }
}

async function languageOption($: EngineInterface, current: unknown) {
  const fallback = typeof current === 'string' ? current : 'auto'
  if (['en', 'ru', 'zh'].includes(fallback)) return fallback
  // userConfig options live under the installed plugin id, independently of $.store.
  // Keep the old language until the owner explicitly configures the new plugin (auto included).
  try {
    const configs = await $.settings.read({ key: 'pluginConfigs' })
    if (!configs || typeof configs !== 'object') return fallback
    const choices = Object.entries(configs).flatMap(([id, config]) => {
      const language = (config as { options?: { language?: unknown } })?.options?.language
      return typeof language === 'string' && ['auto', 'en', 'ru', 'zh'].includes(language) ? [{ id, language }] : []
    })
    if (choices.some((c) => /^difftwice(?:@|$)/.test(c.id))) return fallback
    const market = /\/cache\/([^/]+)\//.exec($.plugin.root)?.[1]
    for (const name of ['agent-duet', 'codex-duet']) {
      const legacy = choices.filter((c) => c.id === name || c.id.startsWith(`${name}@`))
      if (!legacy.length) continue
      const source = $.plugin.root.includes('/skills/') ? 'skills-dir' : market === 'difftwice' ? name : market
      const own = legacy.find((c) => c.id === (source ? `${name}@${source}` : name))
      if (own) return own.language
      // A custom/inline install can use the sole old choice. Never guess between conflicting installs.
      return new Set(legacy.map((c) => c.language)).size === 1 ? legacy[0]!.language : fallback
    }
    return fallback
  } catch { return fallback }
}

async function preferredLanguage($: EngineInterface) {
  const value = (await $.env.get('LC_ALL')) || (await $.env.get('LC_MESSAGES')) || (await $.env.get('LANG'))
  if (value) return value
  // macOS GUI sessions often have no POSIX locale variables.
  try {
    const { exitCode, stdout } = await $.process.run(['defaults', 'read', '-g', 'AppleLanguages'])
    if (exitCode !== 0) return ''
    const list = /^\s*\(([\s\S]*)\)\s*$/.exec(stdout)
    if (!list) return ''
    const languages = list[1]!.split(',').map((entry) => entry.trim())
    if (!languages.every((entry) => /^(?:"[a-zA-Z][a-zA-Z0-9_-]*"|[a-zA-Z][a-zA-Z0-9_-]*)$/.test(entry))) return ''
    return languages[0]!.replace(/"/g, '')
  } catch {
    // Missing commands and unreadable preferences leave English as the default.
    return ''
  }
}

// The pane's command under the name Claude Code accepted. A person's own skill or another plugin can already
// have /difftwice: their command must run, and our messages must name ours.
let commandName: 'difftwice' | 'difftwice-pane' | null = null
const paneCommand = () => `/${commandName ?? 'difftwice'}`

// Edits every text among the values put into a message, and in the message made from them.
function eachText<T>(value: T, edit: (text: string) => string): T {
  if (typeof value === 'string') return edit(value) as T
  if (Array.isArray(value)) return value.map((item) => eachText(item, edit)) as T
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, eachText(item, edit)])) as T
  }
  return value
}

// The same messages for a pane called by another command. A folder, an issue's title or what the person typed
// can contain /difftwice too: those values are put into a message unchanged.
const HELD = '\uE000'
function calledBy<T>(command: string, value: T): T {
  if (typeof value === 'string') return value.replace(/(?<!\w)\/difftwice(?![\w:-])/g, command) as T // not in a link
  if (typeof value === 'function') {
    return ((...args: unknown[]) => {
      const made = value(...eachText(args, (text) => text.replaceAll('/difftwice', HELD)))
      return eachText(calledBy(command, made), (text) => text.replaceAll(HELD, '/difftwice'))
    }) as T
  }
  if (Array.isArray(value)) return value.map((item) => calledBy(command, item)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, calledBy(command, item)])) as T
  }
  return value
}

async function runCommand($: EngineInterface, args: string) {
  const typed = args.replace(/(?:^|\s)#.*/s, '').trim()
  const [what = '', value = '', extra] = typed.split(/\s+/)
  // The skill has a name of its own: Claude Code refuses a mod's command that shares one with a skill.
  if (['plan', 'code', 'file', 'build', 'audit', 'status'].includes(what)) return { text: locale.startHint(args.replace(/(?:^|\s)#\s.*/s, '').trim()) }
  if (extra) return { text: locale.commandUsage }
  if (what === 'doctor' && !value) return { text: await doctor($) }
  if (!what || (what === 'demo' && !value)) {
    if (!what) await leaveDemo($)
    const opened = what ? await startDemo($, true) : await showPane($)
    return { text: opened?.isPlaced === false ? locale.paneWaiting(opened.reason) : locale.paneOpened }
  }
  if (what === 'stop' && !value) return { text: await stopRound($) }
  if (what === 'verify' && !value) return { text: await verifyReview($) }
  if (what === 'close') return { text: await closeReview($, value) }
  if (what === 'sound' && value === 'test') {
    void playAll($)
    return { text: locale.soundPreview }
  }
  if (value && value !== 'on' && value !== 'off') return { text: locale.commandUsage }
  if (what === 'score') return { text: locale.scoreAlways }
  if (what === 'band' || what === 'toasts' || what === 'sound') {
    const isOn = await setPref($, what, value === 'on' ? true : value === 'off' ? false : undefined)
    return { text: locale.commandSetting(locale.prefNames[what], isOn) }
  }
  return { text: locale.commandUsage }
}

export const register: Register = (on, options) => {
  locale = options.language === 'ru' ? ru : options.language === 'zh' ? zh : en
  on('session.start', async ($, e, next) => {
    windowFolder = e.cwd
    let language = await languageOption($, options.language)
    if (language !== 'en' && language !== 'ru' && language !== 'zh') {
      const code = (await preferredLanguage($)).toLowerCase()
      language = code.startsWith('ru') ? 'ru' : code.startsWith('zh') ? 'zh' : 'en'
    }
    locale = language === 'ru' ? ru : language === 'zh' ? zh : en
    paneLanguage = language
    // A person's own skill or another mod can hold the name already. The rest of the pane must still work.
    commandName = await $.command.register({ name: 'difftwice', description: locale.commandDescription })
      .then(() => 'difftwice' as const, () => null)
    if (!commandName) {
      const own = calledBy('/difftwice-pane', locale)
      commandName = await $.command.register({ name: 'difftwice-pane', description: own.commandDescription })
        .then(() => 'difftwice-pane' as const, () => null)
      if (commandName) locale = own
    }
    await restoreUi($)
    await refreshWindow($, 'startup')
    $.clock.every(POLL_MS, async () => { await tick($) })
    await tick($)
    return next(e)
  })

  on('classic.SessionStart', async ($, e, next) => {
    if (['clear', 'resume', 'fork'].includes(e.source)) {
      await refreshWindow($, e.source)
      await freshTick($)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A background completion can wake Claude before the next poll. Take a
  // fresh snapshot now, not at completion when the next round may be running.
  const turns = new Map<string, TurnSnapshot>()
  const turnKey = (e: { agentId?: string; turnId: string }) => JSON.stringify([e.agentId, e.turnId])
  on('turn.start', ($, e, next) => {
    try {
      if (e.agentId) {
        const snapshot = currentScan ?? { previous: waiting, ready: Promise.resolve(waiting) }
        const ready = refreshWindow($).then(() => snapshot.ready).catch(() => undefined)
        turns.set(turnKey(e), { previous: snapshot.previous, ready })
      } else {
        turns.set(turnKey(e), refreshLedgers($, true).snapshot)
      }
    } catch { /* Accounting must never affect the turn. */ }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    try {
      const key = turnKey(e)
      const turn = turns.get(key)
      turns.delete(key)
      if (turn) {
        const usage = e.usage
        let received = false
        const save = turn.ready.then(tasks => {
          received = true
          return tasks ? recordTurn($, tasks, sessions, usage) : recordTurn($, turn.previous, sessions)
        })
        await observeUsage($, save)
        // A failed or permanently stalled scan leaves a lower bound for
        // tasks known to be waiting. A late success still saves the turn.
        if (!received && turn.previous.length) {
          void $.clock.sleep(POLL_MS).then(async () => {
            if (!received) await recordTurn($, turn.previous, sessions)
          }).catch(() => {})
        }
      }
    } catch { /* A missing count must not change the result. */ }
    return next(e)
  })

  on('command.run', { command: 'difftwice' }, async ($, e, next) => commandName === 'difftwice' ? runCommand($, e.args) : next(e))
  on('command.run', { command: 'difftwice-pane' }, async ($, e, next) => commandName === 'difftwice-pane' ? runCommand($, e.args) : next(e))

  // Remembers that this session ran the runner, then keeps Claude from committing, pushing or stashing in
  // a repository while a code review or a build runs there, whichever Claude session drives it.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const command = String(e.command ?? '')
    if (!e.agentId && /\b(?:difftwice|duet)\.mjs\b/.test(command)) {
      markLoop('runner')
      await refreshWindow($)
    }
    let targets: (string | null)[]
    let commits: (string | null)[] = []
    try {
      const home = (await $.env.get('HOME')) ?? ''
      // The pane can keep its last folder, but the guard needs the current one.
      // An unresolved expansion tells the shell parser the location is unknown.
      let cwd = ''
      try { cwd = await $.session.cwd() } catch {}
      const writes = gitWrites(command, cwd || '$PWD', home)
      targets = [...new Set(writes.flatMap((write) => write.dirs))]
      commits = [...new Set(writes.filter(w => w.action === 'commit').flatMap(w => w.dirs))]
    } catch {
      // Excessive nesting or another unreadable command must not throw out of this gating hook.
      // Fall back conservatively only for a Git mention while a session is guarded.
      targets = /\bgit\b/.test(command) ? [null] : []
    }
    if (!targets.length) return next(e)
    const { root, candidates } = await freshTick($) // a review may have started or finished since the pane polled
    if (candidates.length) {
      const resolved = await Promise.all(targets.map((dir) => dir === null ? null : canonical($, dir)))
      const hit = await blockingSession($, root, candidates, resolved)
      if (hit) return { deny: await refusal($, hit, resolved.includes(null)) }
    }
    const result = await next(e)
    if (!commits.length || result.deny !== undefined) return result
    try {
      const notes = await afterCommit($, commits)
      if (notes.length) return { ...result, context: [...(result.context ?? []), ...notes] }
    } catch { /* A comparison must never change the outcome of Bash. */ }
    return result
  })

  // The person's own messages in the review's project carry the session's state, so a compacted context
  // still knows the loop. Notifications do not: a finished round's output already says everything.
  on('prompt.submit', async ($, e, next) => {
    const isPerson = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    if (isPerson) markLoop('person')
    else if (!e.turnId) markLoop('notification')
    // Read the line before the scan: a review that ends during it is still news.
    const seen = isPerson ? endShown(await read($, viewAtom)) : ''
    if (isPerson) await freshTick($)
    else await refreshWindow($)
    if (!isPerson) return next(e)
    if (seen) await update($, seenEndAtom, () => seenEnd = seen)
    const folder = await currentFolder($)
    const cwd = folder && await canonical($, folder)
    const active = lastList.filter((v) => v.isActive && !v.superseded && inConversation(v) && (v.owner || (cwd && sameTree(v.project, cwd))))
    const first = active[0]
    if (!first) return next(e)
    const runner = runnerCommand($)
    const escalations = active.some(v => v.phase === 'escalated') ? await read($, escalationsAtom) : {}
    const note = active.length === 1 ? contextNote(first, runner, escalations) : tasksNote(active, runner, escalations)
    return next({ ...e, context: [...(e.context ?? []), note] })
  })

  // A turn that ends while the loop waits on Claude goes back once; see holdReason.
  on('classic.Stop', async ($, e, next) => {
    await refreshWindow($)
    const result = await next(e)
    if (result.block) return result
    const reason = await holdReason($, e).catch(() => null)
    return reason ? { ...result, block: reason } : result
  })

  // Other mods may draw above the prompt too: their rows stay under ours.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const below = await next(e)
    const view: TwiceView | null = await read($, viewAtom)
    const prefs: TwicePrefs = { ...DEFAULT_PREFS, ...(await read($, prefsAtom)) }
    // The end stays until the person hides it or writes again, for ten minutes at most.
    const end = endShown(view)
    const seen = await read($, seenEndAtom)
    const mismatch = view && wrongCommit(view)
    const recentDone = view && end && seen !== end && !seen.startsWith(end + ':')
      && (await $.clock.now()) - Date.parse(mismatch?.at ?? view.updatedAt) < RECENT_MS
    if (e.props.hasSurvey || !view || (!activeInPane(view) && !recentDone) || !view.isMine || !prefs.band) return below
    const { Box, Button, Text } = $.ui.resolve(e)
    const width = Math.max(20, (e.props.bodyColumns ?? e.viewport?.columns ?? 80) - 10)
    let line = locale.bandAuthor(view.round, view.maxRounds, view.issues.filter((i) => i.status === 'open' && !i.parked).length)
    let color: ThemeKey = 'suggestion'
    if (view.isQueued) {
      line = view.isProcessGone
        ? locale.bandQueueGone
        : locale.bandQueued(view.label, view.queuedAhead, clock(view.elapsedMs), engineName(view))
    } else if (view.runningRound) {
      line = view.isProcessGone
        ? locale.bandRoundGone(view.runningRound)
        : `⏳ ${engineName(view)}${modelTag(view.codexModel, engineName(view)) ? ` ${modelTag(view.codexModel, engineName(view))}` : ''} · r${view.runningRound}/${view.maxRounds} · ${clock(view.elapsedMs)} · ${bandNow(view)}`
    } else if (view.phase === 'awaiting-review') {
      line = locale.bandReview(view.round, view.maxRounds, engineName(view))
    } else if (view.phase === 'escalated') {
      const escalation = escalationFor(view, await read($, escalationsAtom))
      const sent = answered(view, escalation)
      line = sent ? `${locale.sentStatus} · DiffTwice`
        : isRequestDecision(view) ? `🙋 ${locale.requestDecision} · DiffTwice` : locale.bandEscalated(escalationDetail(view, escalation))
      color = sent ? 'success' : 'warning'
    } else if (view.phase === 'codex-failed') {
      line = locale.bandFailed(view.failure)
      color = 'error'
    } else if (end) {
      const status = paneStatus(view)
      if (status.tone === 'warning') line = status.text
      else if (ownerEnded(view)) line = ownerEnding(view)
      else {
        const result = viewResult(view)
        line = `${result ? `✅ ${result}` : locale.phase.done} · DiffTwice · r${view.round}/${view.maxRounds}`
      }
      color = status.tone
    }
    // the others go into a count; the pane lists them
    const others = ((await read($, listAtom)) ?? []).filter((v: TwiceView) => activeInPane(v) && v.id !== view.id).length
    if (others) line = locale.bandOthers(line, others)
    return (
      <Box flexDirection="column">
        <Box gap={1}>
          <Text color={color}>{view.outcome || (isRequestDecision(view) && view.requestChecks?.[0]?.options) ? clipLabel(line, width) : clip(line, width)}</Text>
          <Button key="open-pane" label={locale.paneButton} plain onPress={() => pressPane($)} />
          {/* A desktop draws its own close control and the label names it. A terminal draws the label: one sign leaves room for the result. */}
          {recentDone ? <Button key="hide-end" role="dismiss" label={e.surface === 'terminal' ? '✕' : locale.hideButton} plain
            onPress={() => update($, seenEndAtom, () => seenEnd = end)} /> : null}
        </Box>
        {below}
      </Box>
    )
  })

  // A short label in the footer while a session is live, even with the band off; it opens the pane.
  // A terminal outside fullscreen takes no clicks there, so it gets plain text.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const below = await next(e)
    const view: TwiceView | null = await read($, viewAtom)
    if (!view?.isMine || !activeInPane(view)) return below
    const { Box, Button, Text } = $.ui.resolve(e)
    const active = ((await read($, listAtom)) ?? []).filter(activeInPane)
    const escalations = await read($, escalationsAtom)
    const label = active.length > 1 ? footerSummary(active, escalations) : footerLabel(view, escalationFor(view, escalations))
    const isPressable = e.surface !== 'terminal' || e.viewport?.isFullscreen === true
    return (
      <Box flexDirection="row" alignItems="center" gap={1}>
        {isPressable
          ? <Button key="difftwice-footer" label={label} plain dimColor onPress={() => pressPane($)} />
          : <Text dimColor>{label}</Text>}
        {below}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e)
    const { Box, Button, Text } = kit
    const list = (await read($, listAtom)) ?? []
    const view = await focusedView($, list)
    const escalations = await read($, escalationsAtom)
    const width = Math.max(1, e.props.bodyColumns ?? e.viewport?.columns ?? 80)
    const demo = await read($, demoAtom)
    if (demo) return demoPane($, kit, width, demo, view, list, escalations, e)
    if (e.props.placement === 'widget') {
      const task = view || list[0] || null
      return glance(kit, task, width, escalationFor(task, escalations))
    }

    const prefs = { ...DEFAULT_PREFS, ...(await read($, prefsAtom)) }
    const { expanded, toggle } = await paneFolds($)
    const diag: TwiceDiag = (await read($, diagAtom)) ?? { root: '', error: '' }
    const settings = settingsBlock($, kit, prefs, !!expanded.settings, toggle)
    const tasks = list.some(task => task.id !== view?.id) ? taskList($, kit, list, width, escalations, view) : null
    if (!view) return (
      <Box width={width} flexDirection="column" gap="md">
        {tasks ?? <Text size="heading" weight="semibold" wrap="wrap">{locale.noSessions}</Text>}
        <Text wrap="wrap">{locale.emptyHint}</Text>
        <Button key="demo" label={locale.demo.open} onPress={() => startDemo($)} />
        <Text mono>{`${paneCommand()} doctor`}</Text>
        <Box flexDirection="column">
          {['/difftwice:run code', '/difftwice:run plan', '/difftwice:run audit'].map((cmd) => <Text key={cmd} mono>{cmd}</Text>)}
        </Box>
        <Text dimColor size="caption" wrap="wrap">{locale.lookingIn(diag.root || '…')}</Text>
        {diag.error ? <Text color="error" wrap="wrap">{locale.readError(diag.error)}</Text> : null}
        {settings}
      </Box>
    )

    const escalation = escalationFor(view, escalations)
    const header = paneHeader($, kit, view, escalation)
    const result = viewResult(view, !ownerEnded(view))
    const { alerts, evidence } = verificationBlocks(kit, view, expanded, toggle)
    const { block, warnings } = comparisonBlock($, kit, view, width)
    warnings.push(...turnChangeLines(kit, view, width))
    let headline: RenderChildren = header
    if (view.phase === 'escalated') {
      headline = [header,
        <Box flexDirection="column" gap="sm">
          {decisionBlock($, kit, view, width, escalation)}
          {alerts}
        </Box>
      ]
    } else if (view.phase === 'codex-failed' || view.isProcessGone) {
      // Keep the failure action beside the status.
      headline = card(kit, 'failure', 'error', [
        header,
        <Text size="heading" weight="semibold">{locale.failureHeading}</Text>,
        view.failure || view.isProcessGone ? <Text wrap="wrap">{view.failure || locale.phaseGone}</Text> : null,
        <Text wrap="wrap">{retryHint(view)}</Text>,
        ...alerts,
      ])
    } else warnings.push(...alerts)
    return (
      <Box width={width} flexDirection="column" gap="md">
        {tasks}
        {headline}
        {block}
        {ownerEnded(view) ? <Text wrap="wrap">{ownerEnding(view)}</Text> : null}
        {warnings.length ? card(kit, 'needs-a-look', 'warning', [
          <Text size="heading" weight="semibold">{locale.needsALook}</Text>, ...warnings,
        ]) : null}
        {diag.error ? <Text color="error" wrap="wrap">{locale.readErrorStale(diag.error)}</Text> : null}
        {result ? <Text key="result" wrap="wrap">{result}</Text> : null}
        {verificationNotes(view).map((text, n) => <Text key={`verification-${n}`} size="caption" dimColor wrap="wrap">{text}</Text>)}
        {view.runningRound && !view.isProcessGone ? nowBlock(kit, view) : null}
        {evidence}
        {issuesBlock(kit, view, expanded, toggle)}
        {await detailsBlock($, kit, view, expanded, toggle, diag.root)}
        {settings}
      </Box>
    )
  }).catch(async ($, e) => {
    // Registration-level recovery also handles hosts that reject a prop after the hook returned its tree.
    const kit = $.ui.resolve(e)
    const { Box, Button, Text } = kit
    const demo = await read($, demoAtom)
    const escalations = await read($, escalationsAtom)
    const view = await focusedView($)
    if (demo) return demoPane($, kit, e.props.bodyColumns ?? e.viewport?.columns ?? 80, demo, view,
      await read($, listAtom), escalations, e, true)
    if (!view) return <Box flexDirection="column">
      <Text>{locale.noSessions}</Text>
      <Button key="demo" label={locale.demo.open} onPress={() => startDemo($)} />
      <Text>{`/difftwice:run code · ${paneCommand()} doctor`}</Text>
    </Box>
    const escalation = escalationFor(view, escalations)
    const status = paneStatus(view, escalation)
    const label = view.phase === 'done' && status.tone === 'warning'
      ? <Text color="warning">{status.text}</Text> : <Text>{status.text}</Text>
    if (e.props.placement === 'widget') {
      const detail = view.phase === 'done' || view.phase === 'finished' ? widgetResult(view) : ''
      return <Box flexDirection="column"><Text>{paneTitle(view)}</Text>{label}
        {detail ? <Text maxLines={1} wrap="truncate-end">{detail}</Text> : null}
      </Box>
    }
    const { expanded, toggle } = await paneFolds($)
    const { alerts, evidence } = verificationBlocks(kit, view, expanded, toggle)
    const width = e.props.bodyColumns ?? e.viewport?.columns ?? 80
    const { block, warnings } = comparisonBlock($, kit, view, width)
    alerts.unshift(...warnings, ...turnChangeLines(kit, view, width))
    const result = viewResult(view, !ownerEnded(view))
    const requestIssues = isRequestDecision(view) && view.phase === 'escalated' ? view.issues.filter((issue) => issue.status === 'open') : []
    return (
      <Box flexDirection="column">
        <Text>{paneTitle(view)}</Text>
        {label}
        {block}
        {ownerEnded(view) ? <Text wrap="wrap">{ownerEnding(view)}</Text> : null}
        {view.phase === 'escalated' ? decisionBlock($, kit, view, e.props.bodyColumns ?? e.viewport?.columns ?? 80, escalation, true) : null}
        {view.failure || view.isProcessGone ? <Text>{view.failure || locale.phaseGone}</Text> : null}
        {view.phase === 'codex-failed' || view.isProcessGone ? <Text wrap="wrap">{retryHint(view)}</Text> : null}
        {alerts.length ? <Box key="needs-a-look" flexDirection="column">
          <Text>{locale.needsALook}</Text>
          {alerts}
        </Box> : null}
        {result ? <Text key="result" wrap="wrap">{result}</Text> : null}
        {verificationNotes(view).map((text, n) => <Text key={`verification-${n}`} dimColor wrap="wrap">{text}</Text>)}
        {evidence}
        {requestIssues.length ? <Box flexDirection="column">
          <Text>{locale.issuesHeading}</Text>
          {requestIssues.map((issue) => <Text key={`issue-${issue.id}`} wrap="wrap">{[issue.id, issue.title, failedFixes(issue)].filter(Boolean).join(' · ')}</Text>)}
        </Box> : null}
        {plainRechecks(kit, view)}
      </Box>
    )
  })
}
