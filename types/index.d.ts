export type DuetChoice = 'codex' | 'claude'
export type DuetRequestChoice = 'require' | 'accept'
export type DuetContinuation = 'more' | 'as-is'
export type DuetEscalation = {
  round: number
  openedAt: string // ledger timestamp when the pane first observed this escalation
  atLimit?: boolean // earlier receipts and ordinary decisions cannot authorize an extra round
  picked: Record<string, DuetChoice | { side: DuetChoice; outcome: string }>
  sent: Record<string, DuetChoice> // issue id → side accepted by prompt.submit
  sentOutcomes?: Record<string, string> // the wording at submission, even if a later review revises it
  request?: 'pending' | DuetRequestChoice
  continuation?: 'pending' | DuetContinuation
  parkedFirst?: boolean
}
export type DuetEngine = 'codex' | 'agy'

export type DuetPrefs = { band: boolean; toasts: boolean; sound: boolean }

// Earlier ids belong to the window, but only some belong to the current conversation.
export type DuetSessions = {
  current: string
  previous: Record<string, { leftAt: number }>
  parents: Record<string, string>
  inferredParent?: boolean // a poll saw this id before the host identified the switch
}

// What the pane says about its own reading: which folder, and the last error if a read failed.
export type DuetDiag = { root: string; error: string }

export type DuetRecheck = {
  state: 'passed' | 'failed' | 'partial' | 'other' | 'none'
  round: number
  checks: { command: string; exit: number; note: string; again: { round: number; exit: number } | null }[]
  other?: { round: number; command: string; note: string }
}

export type DuetIssue = {
  id: string
  severity: string
  title: string
  status: string
  parked: boolean
  disputes: number
  failedFixes?: number
  recheck?: DuetRecheck
  lastAction: string | null
  answerRound?: number
  codexReply: string
  authorNote: string
  plain?: string
  authorPlain?: string
  choices?: Record<DuetChoice, string>
  quoteCheck?: { mark: string; round: number; path?: string; tree?: string }
}

export type DuetRound = { n: number; verdict: string; seconds: number; open: number; tokens: number | null; cached: number | null }

export type DuetVerification = {
  label: 'executed' | 'partial' | 'static-analysis-only' | 'unknown'
  checks: {
    command: string
    outcome: 'passed' | 'failed' | 'skipped'
    note: string
    issue?: string // reviewer link to a defect in the same reply
    confirmation: 'confirmed' | 'contradicted' | 'unconfirmed' | 'skipped'
    event?: { index?: number; command: string; loggedCommand?: string; cwd?: string; exit_code: number | null; status: string | null }
    events?: { command: string; exit_code: number | null; status: string | null }[] // compound check, one event per segment
  }[]
  gaps: string[]
}

// One finding of an audit (--kind audit); the evidence and the recommendation stay in the session's report.md.
export type DuetFinding = { id: string; severity: string; title: string; location: string }

export type DuetPlanStep = { text: string; done: boolean }

export type DuetFileChange = { path: string; change: 'added' | 'changed' | 'removed' }
export type DuetReadOnlyViolation = DuetFileChange & { round?: number }

export type DuetPaths = { count: number; paths: string[] }
export type DuetCommit = {
  head: string
  at: string
  single: boolean
  total: number
  same: number
  left: DuetPaths
  stale: DuetPaths
  other: DuetPaths
  outside: DuetPaths
  away?: DuetPaths // everything was committed, but this branch never held these files as approved
}
// What this branch still lacks from the review: the working files and the index, each against the approval.
export type DuetFiles = {
  index: number // files the next commit would change
  changed: DuetPaths // still to be committed, with another version in the working folder
  ready: number // staged as approved
  exact: boolean // the next commit is exactly the rest of the approved work, and completes it on this branch
  missing: DuetPaths // nothing staged
  staged: DuetPaths // staged in another version
  extra: DuetPaths // staged, but not part of what the review leaves to commit
  unreviewed: DuetPaths // other edits, not staged
  apart: DuetPaths // reviewed files this branch holds in another version, with nothing left to commit
  rest: boolean // part of the review is on this branch already
  hidden: DuetPaths | null // local edits Git hides, null when Git could not tell
}
// Another checkout of the project: its branch, if it is on one, and its folder.
export type DuetPlace = { branch: string; folder: string }
export type DuetComparison = {
  approvedAt: string
  isAccepted: boolean // the owner ended the review or overruled the reviewer
  canVerify: boolean
  commit: DuetCommit | null
  running: boolean
  answer?: { ageMs: number; files?: DuetFiles; error?: string; place?: DuetPlace }
}

export type DuetScore = { fixed: number; disputed: number; conceded: number; parked: number; ownerDecided: number }

// What an engine turn runs on. fromConfig names values from its config; agy can take
// only the family from settings.json and the level from --effort, so the whole slug
// must not be marked as coming from config in that case.
// tier: a service tier beyond the standard one ("priority" is Fast), from config.toml, then from Codex's own
// log while the turn runs ("default" once it says the turn got the standard tier); absent when unknown.
export type DuetModel = { model: string | null; effort: string | null; fromConfig: string[]; family?: string; tier?: string }

export type DuetView = {
  id: string
  engine: DuetEngine // states from before engine selection use codex
  kind: string
  label: string // a short name for lists and toasts: a build's branch, a review's repository or files
  isQueued: boolean // the turn waits for a free Codex slot (at most AGENT_DUET_MAX_PARALLEL run at once)
  queuedAhead: number | null // turns queued before this one, across every owner
  cwd: string // where Codex works: the session's folder, or a build's worktree
  project: string // the folder the session belongs to: a build's repository, else cwd
  owner: string | null // the Claude session id that drives the review; null for reviews from before owners
  isMine: boolean // this Claude session drives it (or it predates owners): only then the mod announces it
  updatedAt: string // the state's last write, ISO
  codexModel: DuetModel // the pending turn's, else the last delegate round's; before 0.6.1, the session's own choice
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
  requestChecks: { who: string; status: string; notes: string; round?: number; options?: Record<DuetRequestChoice, string> }[]
  verification: DuetVerification | null // the latest real Codex turn; null for audits
  comparison?: DuetComparison // a finished code review with a recorded starting commit
  readOnlyViolations: DuetReadOnlyViolation[] // cumulative read-only changes reported by the runner
  turnChanges?: DuetFileChange[]
  turnChangesTotal?: number
  issues: DuetIssue[]
  findings: DuetFinding[] // an audit's, [] for every other kind
  result: string // an audit's summary, '' for every other kind
  rounds: DuetRound[]
  claudeTokens?: { tokens: number; cached: number; incomplete: boolean }
  activity: string[]
  current: string
  narration: string // Codex's latest words with their paragraphs, markdown as Codex wrote it
  narrationAgeMs: number | null // how old Codex's last words are; known from the runner's _at stamps (0.7.2 on)
  quietMs: number | null // since Codex's event stream last grew
  logAgeMs: number | null // since Codex's own log of the thread changed: it grows while Codex thinks in silence
  plan: DuetPlanStep[]
  commands: number
  score: DuetScore
}

declare module 'claude-code' {
  interface PluginState {
    // Compatibility reads only: carry live UI choices from pre-0.13.0 hot reloads.
    'codex-duet': {
      prefs: DuetPrefs
      focus: string
      choices: Record<string, DuetChoice>
      expanded: Record<string, boolean>
    }
    'agent-duet': {
      sessions: DuetSessions | null
      demo: DuetEscalation | null // pane only, never a runner task
      view: DuetView | null
      list: DuetView[] // this Claude session's tasks in play, newest change first
      focus: string // the task picked in the pane's list
      hiddenFailures: Record<string, string> // failed build session id → updatedAt of the hidden attempt
      seenEnd: string // '<session>:<round>' of the end the person has seen above the prompt
      prefs: DuetPrefs
      choices: Record<string, DuetChoice> // unscoped picks imported from older pane versions
      escalations: Record<string, DuetEscalation> // by runner session, retired on phase or round change
      // Folds: '<session>:<issue>', '<session>:closed', '<session>:details', '<session>:checks'
      // (all warning rows), '<session>:probes' (reviewer evidence) and 'settings'. Absent is the default.
      expanded: Record<string, boolean>
      diag: DuetDiag
    }
  }
}
