export type TwiceChoice = 'codex' | 'claude'
export type TwiceRequestChoice = 'require' | 'accept'
export type TwiceContinuation = 'more' | 'as-is'
export type TwiceEscalation = {
  round: number
  openedAt: string // ledger timestamp when the pane first observed this escalation
  atLimit?: boolean // earlier receipts and ordinary decisions cannot authorize an extra round
  picked: Record<string, TwiceChoice | { side: TwiceChoice; outcome: string }>
  sent: Record<string, TwiceChoice> // issue id → side accepted by prompt.submit
  sentOutcomes?: Record<string, string> // the wording at submission, even if a later review revises it
  request?: 'pending' | TwiceRequestChoice
  continuation?: 'pending' | TwiceContinuation
  parkedFirst?: boolean
}
// The demo's card. A task started in this window after it opened takes the pane over.
export type TwiceDemo = TwiceEscalation & {
  opening: string // this opening: a press or a slow read from an earlier one changes nothing
  since: number // when it opened
  known: string[] // the sessions that existed by then
}
export type TwiceEngine = 'codex' | 'agy'

export type TwicePrefs = { band: boolean; toasts: boolean; sound: boolean }

// Earlier ids belong to the window, but only some belong to the current conversation.
export type TwiceSessions = {
  current: string
  previous: Record<string, { leftAt: number }>
  parents: Record<string, string>
  inferredParent?: boolean // a poll saw this id before the host identified the switch
}

// What the pane says about its own reading: which folder, and the last error if a read failed.
export type TwiceDiag = { root: string; error: string }

export type TwiceRecheck = {
  state: 'passed' | 'failed' | 'partial' | 'other' | 'none'
  round: number
  checks: { command: string; exit: number; note: string; again: { round: number; exit: number } | null }[]
  other?: { round: number; command: string; note: string }
}

export type TwiceIssue = {
  id: string
  severity: string
  title: string
  status: string
  parked: boolean
  disputes: number
  failedFixes?: number
  recheck?: TwiceRecheck
  lastAction: string | null
  answerRound?: number
  codexReply: string
  authorNote: string
  plain?: string
  authorPlain?: string
  choices?: Record<TwiceChoice, string>
  quoteCheck?: { mark: string; round: number; path?: string; tree?: string }
}

export type TwiceRound = { n: number; verdict: string; seconds: number; open: number; tokens: number | null; cached: number | null }

export type TwiceResult = {
  by: 'reviewer' | 'owner' | 'as-is' | 'unreviewed'
  resolved: number
  withdrawn: number
  open: number
  sentBack: number
  ran?: number // check counts are absent when the last turn has no receipt
  passed?: number
  unconfirmed?: number
  test?: string
}

export type TwiceVerification = {
  label: 'executed' | 'partial' | 'static-analysis-only' | 'unknown'
  checks: {
    command: string
    outcome: 'passed' | 'failed' | 'skipped'
    exit_code?: number // only on a check listed as skipped: how it failed in the log
    note: string
    issue?: string // reviewer link to a defect in the same reply
    confirmation: 'confirmed' | 'contradicted' | 'unconfirmed' | 'skipped'
    event?: { index?: number; command: string; loggedCommand?: string; cwd?: string; exit_code: number | null; status: string | null }
    events?: { command: string; exit_code: number | null; status: string | null }[] // compound check, one event per segment
  }[]
  gaps: string[]
  unreported?: { index: number; command: string; cwd?: string; exit_code: number }[]
}

// One finding of an audit (--kind audit); the evidence and the recommendation stay in the session's report.md.
export type TwiceFinding = { id: string; severity: string; title: string; location: string }

export type TwicePlanStep = { text: string; done: boolean }

export type TwiceFileChange = { path: string; change: 'added' | 'changed' | 'removed' }
export type TwiceReadOnlyViolation = TwiceFileChange & { round?: number }

export type TwicePaths = { count: number; paths: string[] }
export type TwiceCommit = {
  head: string
  at: string
  single: boolean
  total: number
  same: number
  left: TwicePaths
  stale: TwicePaths
  other: TwicePaths
  outside: TwicePaths
  away?: TwicePaths // everything was committed, but this branch never held these files as approved
}
// What this branch still lacks from the review: the working files and the index, each against the approval.
export type TwiceFiles = {
  index: number // files the next commit would change
  changed: TwicePaths // still to be committed, with another version in the working folder
  ready: number // staged as approved
  exact: boolean // the next commit is exactly the rest of the approved work, and completes it on this branch
  missing: TwicePaths // nothing staged
  staged: TwicePaths // staged in another version
  extra: TwicePaths // staged, but not part of what the review leaves to commit
  unreviewed: TwicePaths // other edits, not staged
  apart: TwicePaths // reviewed files this branch holds in another version, with nothing left to commit
  rest: boolean // part of the review is on this branch already
  hidden: TwicePaths | null // local edits Git hides, null when Git could not tell
}
// Another checkout of the project: its branch, if it is on one, and its folder.
export type TwicePlace = { branch: string; folder: string }
export type TwiceComparison = {
  approvedAt: string
  isAccepted: boolean // the owner ended the review or overruled the reviewer
  canVerify: boolean
  commit: TwiceCommit | null
  running: boolean
  answer?: { ageMs: number; files?: TwiceFiles; error?: string; place?: TwicePlace }
}

export type TwiceScore = { fixed: number; disputed: number; conceded: number; parked: number; ownerDecided: number }

// What an engine turn runs on. fromConfig names values from its config; agy can take
// only the family from settings.json and the level from --effort, so the whole slug
// must not be marked as coming from config in that case.
// tier: a service tier beyond the standard one ("priority" is Fast), from config.toml, then from Codex's own
// log while the turn runs ("default" once it says the turn got the standard tier); absent when unknown.
export type TwiceModel = { model: string | null; effort: string | null; fromConfig: string[]; family?: string; tier?: string }

export type TwiceView = {
  id: string
  engine: TwiceEngine // states from before engine selection use codex
  kind: string
  label: string // a short name for lists and toasts: a build's branch, a review's repository or files
  isQueued: boolean // the turn waits for a free Codex slot (at most DIFFTWICE_MAX_PARALLEL run at once)
  queuedAhead: number | null // turns queued before this one, across every owner
  cwd: string // where Codex works: the session's folder, or a build's worktree
  project: string // the folder the session belongs to: a build's repository, else cwd
  owner: string | null // the Claude session id that drives the review; null for reviews from before owners
  isMine: boolean // this Claude session drives it (or it predates owners): only then the mod announces it
  updatedAt: string // the state's last write, ISO
  codexModel: TwiceModel // the pending turn's, else the last delegate round's; before 0.6.1, the session's own choice
  subject: string
  roles: { author: string; reviewer: string } // who writes and who reviews: Claude/Codex, or the reverse in a build
  round: number
  maxRounds: number
  phase: string
  isActive: boolean
  superseded?: boolean // a new review replaced this first failed attempt
  runningRound: number | null
  attemptAt: string | null // queuedAt or startedAt identifies the displayed attempt across retries
  elapsedMs: number
  pid: number
  stopRequests: boolean // the CLI can verify a surviving delegate group after a crash
  isProcessGone: boolean
  failureAction: 'hide' | 'dismiss' | null // a failed turn whose runner has exited, in this Claude session or without an owner
  failure: string
  errorKind?: 'signed-out' | 'usage-limit' | 'stopped'
  decision: { action: string; cause?: string; reason: string; issues: string[]; question?: 'continue' | 'parked'; unrechecked?: string[]; stuck?: string[] } | null
  roundMinutes?: number
  requestChecks: { who: string; status: string; notes: string; round?: number; options?: Record<TwiceRequestChoice, string> }[]
  verification: TwiceVerification | null // the latest real Codex turn; null for audits
  outcome?: TwiceResult // the runner's stored result for finished reviews and builds
  comparison?: TwiceComparison // a finished code review with a recorded starting commit
  readOnlyViolations: TwiceReadOnlyViolation[] // cumulative read-only changes reported by the runner
  turnChanges?: TwiceFileChange[]
  turnChangesTotal?: number
  issues: TwiceIssue[]
  findings: TwiceFinding[] // an audit's, [] for every other kind
  result: string // an audit's summary, '' for every other kind
  rounds: TwiceRound[]
  claudeTokens?: { tokens: number; cached: number; incomplete: boolean }
  activity: string[]
  current: string
  narration: string // Codex's latest words with their paragraphs, markdown as Codex wrote it
  narrationAgeMs: number | null // how old Codex's last words are; known from the runner's _at stamps (0.7.2 on)
  quietMs: number | null // since Codex's event stream last grew
  logAgeMs: number | null // since Codex's own log of the thread changed: it grows while Codex thinks in silence
  plan: TwicePlanStep[]
  commands: number
  score: TwiceScore
}

declare module 'claude-code' {
  interface PluginState {
    // Compatibility reads only: what an open window knew as agent-duet (before 0.25.0), carried over on a hot reload.
    'agent-duet': {
      sessions: TwiceSessions | null
      focus: string
      hiddenFailures: Record<string, string>
      seenEnd: string
      prefs: TwicePrefs
      choices: Record<string, TwiceChoice>
      escalations: Record<string, TwiceEscalation>
      expanded: Record<string, boolean>
    }
    'difftwice': {
      sessions: TwiceSessions | null
      demo: TwiceDemo | null // pane only, never a runner task
      view: TwiceView | null
      list: TwiceView[] // this Claude session's tasks in play, newest change first
      focus: string // the task picked in the pane's list
      hiddenFailures: Record<string, string> // failed build session id → updatedAt of the hidden attempt
      seenEnd: string // '<session>:<round>' of the end the person has seen above the prompt
      prefs: TwicePrefs
      choices: Record<string, TwiceChoice> // unscoped picks imported from older pane versions
      escalations: Record<string, TwiceEscalation> // by runner session, retired on phase or round change
      // Folds: '<session>:<issue>', '<session>:closed', '<session>:details', '<session>:checks'
      // (all warning rows), '<session>:probes' (reviewer evidence) and 'settings'. Absent is the default.
      expanded: Record<string, boolean>
      diag: TwiceDiag
    }
  }
}
