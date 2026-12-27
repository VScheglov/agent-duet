import type { TwiceSessions } from '../types'

// Each ledger scan keeps the ids it saw, even when a later scan finishes first.
export function changeSession(before: TwiceSessions, current: string, now: number, source: string): TwiceSessions {
  const previous = { ...before.previous }
  const parents = { ...before.parents }
  let inferredParent = false
  if (before.current && current !== before.current) {
    // Resuming an earlier conversation restores its own ancestry.
    if (source !== 'resume' && !previous[current]) {
      parents[current] = before.current
      inferredParent = !source
    }
    previous[before.current] = { leftAt: now }
  } else if (source === 'resume' && before.inferredParent) {
    // A poll can see a new id before classic.SessionStart tells us why.
    delete parents[current]
  }
  delete previous[current]
  return { current, previous, parents, inferredParent }
}

// Queue waits, automatic follow-ups and retries from a terminal can all
// start a turn after /clear without another Claude window taking ownership.
export function owns(sessions: TwiceSessions, st: any) {
  if (!st.owner) return false
  if (st.owner === sessions.current) return true
  const past = sessions.previous[st.owner]
  if (!past) return false
  const taken = st.ownedAt ?? st.pending?.queuedAt ?? st.pending?.startedAt ?? st.rounds?.at(-1)?.startedAt
  return Date.parse(taken ?? st.createdAt ?? st.updatedAt) <= past.leftAt
}

export function related(sessions: TwiceSessions, owner: string) {
  const seen = new Set<string>()
  for (let id: string | undefined = sessions.current; id && !seen.has(id); id = sessions.parents?.[id]) {
    if (id === owner) return true
    seen.add(id)
  }
  return false
}

function subjectKey(st: any) {
  if (st.kind === 'code') return JSON.stringify([st.kind, st.cwd])
  if (st.kind !== 'plan' && st.kind !== 'file') return
  // stdin is saved under a different session directory on every start.
  const paths = (st.subject?.paths ?? []).map((p: string, i: number) => st.subject?.listedPaths?.[i] === '-' ? '-' : p)
  return JSON.stringify([st.kind, paths.includes('-') ? st.cwd : null, paths.sort()])
}

type Replacement = { id: string; phase: string; createdAt: number; updatedAt: number; attemptAt: number }

// The list is ordered by last write. A slow failure can be written after
// the replacement review, so prefer the runner's creation time when known.
export function replacedFailures(owned: { id: string; mtimeMs: number; st: any }[]) {
  const newest = new Map<string, Replacement>()
  const failed = new Map<string, { key: string; attemptAt: number }>()
  for (const { id, st, mtimeMs } of owned) {
    if (st.phase === 'discarded' || st.phase === 'starting') continue
    const key = subjectKey(st)
    if (!key) continue
    const createdAt = Date.parse(st.createdAt) || mtimeMs
    const attemptAt = Date.parse(st.pending?.queuedAt ?? st.pending?.startedAt)
    if (createdAt > (newest.get(key)?.createdAt ?? -1)) {
      newest.set(key, { id, phase: st.phase, createdAt, updatedAt: Date.parse(st.updatedAt) || mtimeMs, attemptAt: attemptAt || createdAt })
    }
    if (st.phase === 'codex-failed' && !st.round && !st.rounds?.length) failed.set(id, { key, attemptAt })
  }
  const replaced = new Map<string, Replacement>()
  for (const [id, { key, attemptAt }] of failed) {
    const replacement = newest.get(key)
    // Retrying the first review after the newer one's last update takes it back.
    if (!replacement || replacement.id === id || attemptAt > replacement.updatedAt) continue
    replaced.set(id, replacement)
  }
  return replaced
}
