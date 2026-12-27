import type { EngineInterface } from 'claude-code'
import type { TwiceRound, TwiceSessions, TwiceView } from '../types'
import { owns, related } from './sessions.ts'

type Totals = { input: number; output: number; cached: number | null }

const counter = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

// Both engines report the whole conversation. Codex includes reads in input,
// agy excludes them. Neither needs a separate reasoning/thinking allowance.
export function delegateRounds(st: any): TwiceRound[] {
  const agy = st.engine === 'agy'
  const last = new Map<string, Totals>()
  let thread = ''
  return (st.rounds ?? []).map((r: any) => {
    const round: TwiceRound = {
      n: r.n, verdict: r.verdict, open: r.open ?? 0,
      seconds: Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000) || 0,
      tokens: null, cached: null,
    }
    // On upgrade, the first named thread may continue an older, unnamed one.
    if (!thread && r.threadId) {
      const unnamed = last.get('')
      if (unnamed) last.set(r.threadId, unnamed)
    }
    thread = r.threadId || thread
    const usage = r.usage
    if (!counter(usage?.input_tokens) || !counter(usage?.output_tokens)) return round
    const input = usage.input_tokens
    const output = usage.output_tokens
    const reads = agy ? usage.cache_read_tokens : usage.cached_input_tokens
    const cached = counter(reads) ? reads : null
    const before = last.get(thread)
    last.set(thread, { input, output, cached })
    const resumed = before && input >= before.input && output >= before.output
      && (cached === null || before.cached === null || cached >= before.cached)
    const deltaIn = resumed ? input - before.input : input
    const deltaOut = resumed ? output - before.output : output
    // A delta needs two known counters. Older ledgers may only have input and output.
    if (!resumed) round.cached = cached
    else if (cached !== null && before.cached !== null) round.cached = cached - before.cached
    const newInput = agy ? deltaIn : Math.max(0, deltaIn - (round.cached ?? 0))
    round.tokens = newInput + deltaOut
    return round
  })
}

const FILE = 'claude-usage.json'
const counters = ['input_tokens', 'cache_creation_input_tokens', 'output_tokens', 'cache_read_input_tokens'] as const
type Counters = Record<typeof counters[number], number>
type ClaudeRound = Counters & { turns: number; incomplete: boolean }
type UsageFile = { version: 1; rounds: Record<number, ClaudeRound> }
export type WaitingTask = { root: string; id: string; owner: string; round: number }

export const validSessionId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)

// Only the state root itself may be a migration link. Listing the directory
// also sees dangling links, which a failed stat could mistake for a new file.
async function usageFile($: EngineInterface, root: string, id: string) {
  if (!validSessionId(id)) return
  const dir = `${root}/${id}`
  const stat = await $.fs.stat(dir)
  if (stat.kind !== 'dir' || stat.isLink) return
  const files = await $.fs.list(dir)
  const ledger = files.find(entry => entry.name === 'state.json')
  if (ledger?.kind !== 'file' || ledger.isLink) return
  // A differently cased link can be the same path on macOS.
  const entry = files.find(entry => entry.name.toLowerCase() === FILE)
  if (entry && (entry.name !== FILE || entry.kind !== 'file' || entry.isLink)) return
  return { dir, path: `${dir}/${FILE}`, exists: !!entry }
}

// Validate the whole shape before using a value or carrying it into a write.
// In particular, never copy extra fields out of an event or a foreign file.
async function readUsage($: EngineInterface, path: string, round: number): Promise<UsageFile | undefined> {
  const file = JSON.parse(String(await $.fs.read(path)))
  if (file?.version !== 1 || Object.keys(file).length !== 2 || !file.rounds
      || typeof file.rounds !== 'object' || Array.isArray(file.rounds)) return
  for (const n of Object.keys(file.rounds)) {
    const r = file.rounds[n]
    if (!/^[1-9]\d*$/.test(n) || Number(n) > round || !r || typeof r.incomplete !== 'boolean'
        || !counter(r.turns) || !counters.every(key => counter(r[key])) || Object.keys(r).length !== counters.length + 2) return
  }
  return file
}

export async function claudeTotal($: EngineInterface, root: string, st: any): Promise<TwiceView['claudeTokens']> {
  const file = await usageFile($, root, st.id)
  if (!file?.exists) return
  const data = await readUsage($, file.path, st.round)
  if (!data) return
  const total = { tokens: 0, cached: 0, incomplete: false }
  let turns = 0
  for (const r of Object.values(data.rounds)) {
    total.tokens += r.input_tokens + r.cache_creation_input_tokens + r.output_tokens
    total.cached += r.cache_read_input_tokens
    turns += r.turns
    total.incomplete ||= r.incomplete
  }
  if (!turns) return
  // A build has a verdict once Claude reviewed it. In a review the author's
  // replies live on the issues, even when the next delegate attempt failed.
  const missing = (n: number) => counter(n) && n > 0 && !data.rounds[n]
  total.incomplete ||= st.kind === 'build'
    ? (st.rounds ?? []).some((r: any) => r.verdict && missing(r.n))
    : Object.values(st.issues ?? {}).some((issue: any) =>
      (issue.author?.action !== 'owner-decided' && missing(issue.author?.round))
      || issue.history?.some((h: any) => h.by === 'claude' && h.action !== 'owner-decided' && missing(h.round)))
  return total
}

async function addTurn($: EngineInterface, task: WaitingTask, sessions: TwiceSessions, usage?: Partial<Counters>) {
  const { root, id, owner, round } = task
  if (!related(sessions, owner)) return
  const file = await usageFile($, root, id)
  if (!file) return
  // The first reply after /clear can transfer ownership to the new id. Both
  // ends must still belong to this conversation when the turn completes.
  const st = JSON.parse(String(await $.fs.read(`${file.dir}/state.json`)))
  if (st.id !== id || !owns(sessions, st) || !related(sessions, st.owner)
    || st.kind === 'audit' || !counter(st.round) || st.round < round) return
  const data: UsageFile | undefined = file.exists ? await readUsage($, file.path, st.round) : { version: 1, rounds: {} }
  if (!data) return
  const r = data.rounds[round] ??= {
    input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0,
    turns: 0, incomplete: false,
  }
  if (usage && counter(usage.input_tokens) && counter(usage.output_tokens)) {
    for (const key of counters) {
      const count = usage[key] ?? 0
      if (counter(count)) r[key] += count
      else r.incomplete = true
    }
    r.turns++
  } else r.incomplete = true
  await $.fs.write(file.path, `${JSON.stringify(data)}\n`)
}

// One writer per task. Keep read/modify/write serialized even when a
// subagent's completion has already returned to the host.
const writes = new Map<string, Promise<void>>()
export function recordTurn($: EngineInterface, tasks: WaitingTask[], sessions: TwiceSessions, usage?: Partial<Counters>) {
  return Promise.all(tasks.map(task => {
    const key = `${task.root}/${task.id}`
    const previous = writes.get(key) ?? Promise.resolve()
    const pending = previous.then(() => addTurn($, task, sessions, tasks.length === 1 ? usage : undefined))
      .catch(() => {}).finally(() => {
        if (writes.get(key) === pending) writes.delete(key)
      })
    writes.set(key, pending)
    return pending
  }))
}
