// Verification is information for the owner, separate from the stop policy.
import fs from 'node:fs';
import { createInterface } from 'node:readline';

export function verificationClaims(raw, issues) {
  // Older replies have only a free-text tests claim, or no verification fields at all.
  if (!Object.hasOwn(raw, 'checks')) return {};
  const checks = [];
  const gaps = [];
  if (Array.isArray(raw.checks)) {
    for (const check of raw.checks) {
      if (check && typeof check.command === 'string' && check.command.trim()
        && ['passed', 'failed', 'skipped'].includes(check.outcome) && typeof check.note === 'string') {
        const claimed = { command: check.command, outcome: check.outcome, note: check.note.trim() };
        if (issues?.has(check.issue) && (check.outcome === 'passed' || (check.outcome === 'failed' && claimed.note))) {
          claimed.issue = check.issue;
        }
        checks.push(claimed);
      }
    }
    const dropped = raw.checks.length - checks.length;
    if (dropped) gaps.push(`(${dropped} malformed check${dropped === 1 ? '' : 's'} dropped)`);
  } else gaps.push('(malformed checks ignored: expected an array)');
  if (Array.isArray(raw.gaps)) {
    gaps.push(...raw.gaps.filter((gap) => typeof gap === 'string').map((gap) => gap.trim()).filter(Boolean));
    const dropped = raw.gaps.filter((gap) => typeof gap !== 'string').length;
    if (dropped) gaps.push(`(${dropped} malformed gap${dropped === 1 ? '' : 's'} dropped)`);
  } else if (raw.gaps !== undefined) {
    gaps.push('(malformed gaps ignored: expected an array)');
  }
  return { checks, gaps };
}

// Decode one literal shell word. Expansions, operators and extra arguments are not a literal payload.
function literalWord(word) {
  if (!word) return null;
  let quote = '';
  let decoded = '';
  for (let i = 0; i < word.length; i += 1) {
    const c = word[i];
    if (c === '\\' && quote !== "'") {
      const next = word[i + 1];
      if (next === undefined) return null;
      if (!quote || '\\"$`\n'.includes(next)) {
        if (next !== '\n') decoded += next;
        i += 1;
      } else decoded += c;
    } else if (c === quote) quote = '';
    else if (!quote && (c === "'" || c === '"')) quote = c;
    else if (quote !== "'" && (c === '$' || c === '`')) return null;
    else if (!quote && /[ \t\n]/.test(c)) return /^[ \t\n]*$/.test(word.slice(i)) ? decoded : null;
    else if (!quote && /[;&|<>(){}*?\[\]~#]/.test(c)) return null;
    else decoded += c;
  }
  return quote ? null : decoded;
}

// The harness serializes a shell, its options and one script argument into the command event.
function wrappedScript(command) {
  const match = /^[ \t\n]*(?:\/(?:[\w.+-]+\/)*)?(?:sh|bash|zsh|dash|ksh|mksh)[ \t]+(?:-c|-lc|-cl|(?:-l|--login)[ \t]+-c)[ \t]+([\s\S]+)$/.exec(command);
  return match && literalWord(match[1]);
}

const ASSIGNMENT = /^[A-Za-z_]\w*=/;

// A known setting can precede a check without itself failing. Keep nounset
// distinct: even the check's own argument expansion may stop the shell.
function shellSetting(words) {
  let i = 0;
  while (ASSIGNMENT.test(words[i])) i++;
  let name = literalWord(words[i++]);
  while (name === 'builtin' || name === 'command') {
    if (literalWord(words[i]) === '--') i++;
    name = literalWord(words[i++]);
  }
  if (name === 'trap') return 'masked';
  if (name === 'emulate') return 'unknown';
  if (!['set', 'setopt', 'unsetopt'].includes(name)) return null;
  // Look past unfamiliar flags too: noexec can skip the check and still exit 0.
  for (let j = i; j < words.length; j++) {
    let option = literalWord(words[j]);
    if (name === 'set') {
      if (!/^[-+][a-zA-Z]+$/.test(option)) break;
      if (/^-[a-zA-Z]*n/.test(option)) return 'masked';
      if (!option.endsWith('o')) continue;
      const enable = option.startsWith('-');
      option = literalWord(words[++j]);
      if (!enable) continue;
    }
    if (option?.replaceAll('_', '').toLowerCase() === (name === 'unsetopt' ? 'exec' : 'noexec')) return 'masked';
  }
  let errexit = false;
  let nounset = false;
  while (i < words.length) {
    let option = literalWord(words[i++]);
    if (name !== 'unsetopt') {
      if (/^\+[eux]+$/.test(option)) continue;
      if (/^-(?:[eux]+o?|o)$/.test(option)) {
        errexit ||= option.includes('e');
        nounset ||= option.includes('u');
        if (!option.endsWith('o')) continue;
        option = literalWord(words[i++]); // -o errexit or a cluster such as -euo pipefail
      } else if (name === 'set') return 'unknown';
    }
    if (/^(?:pipe_?fail|x_?trace)$/i.test(option)) continue;
    if (name === 'unsetopt') return 'unknown';
    if (/^err_?exit$/i.test(option)) errexit = true;
    else if (/^no_?unset$/i.test(option)) nounset = true;
    else return 'unknown';
  }
  return nounset ? 'nounset' : errexit ? 'errexit' : 'safe';
}

// A remaining inline shell, eval or shell control flow can supply an exit which hides the check.
// A shell running a named script is an ordinary check, like a Python or Node script.
function hidesExit(words, inlineInput) {
  let i = 0;
  while (i < words.length) {
    const word = words[i++];
    if (ASSIGNMENT.test(word)) continue;
    const literal = literalWord(word);
    if (ASSIGNMENT.test(literal)) continue; // env accepts quoted NAME=value arguments too
    const name = literal?.split('/').at(-1);
    if (!name) {
      // In pytest>logs/results the literal program name ends before the redirect.
      const program = /^([\w./+-]+)&?>/.exec(word)?.[1];
      return !program || !isTest(program);
    }
    if (['env', 'command', 'builtin', 'time', 'nohup'].includes(name)) {
      // GNU env accepts options after NAME=value too (env A=1 -S '…'): look past the assignments.
      while (i < words.length) {
        const option = literalWord(words[i]);
        if (ASSIGNMENT.test(option) || (name === 'env' && ASSIGNMENT.test(words[i]))) { i++; continue; }
        if (option === '--') { i++; break; }
        if (!option?.startsWith('-')) break;
        // Only skip environment changes. In particular, -S can supply a whole new command.
        if (name !== 'env') return true;
        if (option === '-i' || option === '--ignore-environment' || /^--unset=[A-Za-z_]\w*$/.test(option)) i++;
        else if (option === '-u' && /^[A-Za-z_]\w*$/.test(literalWord(words[i + 1]) ?? '')) i += 2;
        else return true;
      }
      continue;
    }
    if (['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish'].includes(name)) {
      // Plain -e/-u/-x and their +e/+u/+x opposites only; any other option (+o, -o, -c …) may run inline input.
      while (/^[-+][eux]+$/.test(words[i])) i++;
      if (words[i] === '--') i++;
      const script = literalWord(words[i]);
      return inlineInput || !script || /^[-+]/.test(script);
    }
    return ['eval', '.', 'source', 'exec', 'exit', 'return', '!', 'if', 'while', 'until', 'for', 'case'].includes(name);
  }
  return true;
}

// Split only top-level shell operators, not quoted arguments or substitutions. Unsupported
// syntax keeps an exact-match key, but cannot prove a verification's outcome. A here-document
// body (`python3 - <<'PY' … PY`) stays verbatim in its segment, so only the same script
// matches, and its lines are never read as shell.
function commandParts(command) {
  let script;
  while ((script = wrappedScript(command)) !== null) command = script;
  const segments = [];
  const operators = [];
  const opaque = () => ({ key: JSON.stringify(command), segments: [], operators: [], unsupported: true });
  let quote = '';
  let depth = 0;
  let words = [];
  let wordStart = 0;
  let simple = true;
  let inlineInput = false;
  let expansion = false;
  let unsupported = false;
  let heredocs = []; // here-documents opened on the current line; their bodies follow its newline
  const endWord = (end) => {
    if (wordStart < end) words.push(command.slice(wordStart, end));
  };
  const addSegment = (end, body = '') => {
    endWord(end);
    if (!words.length) return false;
    const setting = shellSetting(words);
    if (setting === 'masked' || hidesExit(words, inlineInput)) unsupported = true;
    segments.push({ command: words.join(' ') + body, simple, expansion, setting });
    words = [];
    simple = true;
    inlineInput = false;
    expansion = false;
    return true;
  };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (c === '\\' && quote !== "'") { i += 1; continue; }
    if (quote !== "'" && c === '$') expansion = true;
    if (quote !== "'" && c === '`') return opaque();
    if (quote !== "'" && command.startsWith('$(', i)) {
      // A leading assignment may use a simple substitution, e.g. ESBUILD="$(npm root -g)/esbuild".
      // Keep its spelling intact. More complex or nested scripts need a shell parser to interpret.
      const sub = /^\$\([\w./+-]+(?:[ \t]+[\w./+-]+)*\)/.exec(command.slice(i));
      if (!sub || !ASSIGNMENT.test(command.slice(wordStart, i)) || !words.every((w) => ASSIGNMENT.test(w))) return opaque();
      i += sub[0].length - 1;
      continue;
    }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if ((c === '#' && (i === 0 || /\s/.test(command[i - 1]))) || command.startsWith("$'", i)) return opaque();
    if (command.startsWith('<<<', i)) { simple = false; inlineInput = true; i += 2; continue; }
    if (command.startsWith('<<', i)) {
      const doc = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|(\\?)([^\s;&|<>()'"`]+))/.exec(command.slice(i));
      if (!doc || depth) return opaque();
      heredocs.push({ delimiter: doc[2] ?? doc[3] ?? doc[5], tabs: doc[1] === '-', quoted: doc[5] === undefined || doc[4] === '\\' });
      simple = false;
      inlineInput = true;
      i += doc[0].length - 1;
      continue;
    }
    if (c === '\n' && heredocs.length && !depth) {
      // The bodies come in the order they were opened, each up to a line holding only its delimiter.
      let pos = i + 1;
      for (const doc of heredocs) {
        for (;;) {
          if (pos > command.length) return opaque();
          const end = command.indexOf('\n', pos);
          const line = command.slice(pos, end === -1 ? command.length : end);
          pos = end === -1 ? command.length + 1 : end + 1;
          if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.delimiter) break;
          if (end === -1) return opaque(); // the delimiter never comes
          // an unquoted body still runs $(…) and `…` in the outer shell, out of the exit's sight
          if (!doc.quoted && /\$\(|`/.test(line)) unsupported = true;
        }
      }
      addSegment(i, command.slice(i, pos - 1));
      heredocs = [];
      // the newline after the last delimiter separates commands like any other
      if (command.slice(pos).trim()) operators.push('\n');
      wordStart = pos;
      i = pos - 1;
      continue;
    }
    if (c === '(' || c === '{') { depth += 1; simple = false; unsupported = true; continue; }
    if (c === ')' || c === '}') { if (!depth) return opaque(); depth -= 1; continue; }
    if (depth) continue;
    // Normalize only shell separators. Quoted and escaped spaces, tabs and newlines belong to the argument.
    if (c === ' ' || c === '\t') {
      endWord(i);
      wordStart = i + 1;
      continue;
    }
    const op = ['&&', '||'].find((value) => command.startsWith(value, i))
      ?? ([';', '|', '\n'].includes(c) ? c : null);
    if (op) {
      const added = addSegment(i);
      if (added || op !== '\n') operators.push(op);
      i += op.length - 1;
      wordStart = i + 1;
    } else if ('<>&'.includes(c)) {
      simple = false; // redirects/backgrounding are not extra arguments
      // Descriptor duplication (2>&1) and &> redirects preserve the program's
      // exit. A background list's exit can instead come from another command.
      if (c === '&' && !['<', '>'].includes(command[i - 1]) && command[i + 1] !== '>') unsupported = true;
    }
  }
  if (quote || depth || heredocs.length) return opaque();
  if (!addSegment(command.length) && operators.at(-1) === '\n') operators.pop();
  return { key: JSON.stringify([segments.map((s) => s.command), operators]), segments, operators, unsupported };
}

// An event reports the whole shell command's exit, not each segment's. Only use it
// for a segment when that segment's outcome follows from the operators and exit.
function segmentExitKnown(event, index) {
  const { segments, operators, exit_code } = event;
  if (event.unsupported || exit_code === null || operators.length !== segments.length - 1) return false;
  // Backgrounding, grouping and redirects are not represented by the operator
  // list alone, so do not infer a component's outcome from those compound events.
  if (segments.some((part) => !part.simple)) return false;
  if (!operators.every((op) => ['&&', ';', '\n'].includes(op))) return false;
  // A successful AND chain proves every component passed. A failing one does
  // not identify the failed component, or show whether later components ran.
  if (exit_code === 0 && operators.every((op) => op === '&&')) return true;
  if (index !== segments.length - 1) return false;
  // The last command in a sequence supplies its exit. With an AND before it,
  // only success proves it actually ran; failure may have stopped the chain.
  if (exit_code === 0) return true;
  if (operators.includes('&&')) return false;
  const settings = segments.slice(0, index).map(part => part.setting);
  if (settings.includes('unknown')) return false;
  if (settings.includes('nounset') && segments.some(part => part.expansion)) return false;
  // With errexit or nounset, an intervening command could have ended the sequence.
  return settings.every(Boolean) || !(settings.includes('errexit') || settings.includes('nounset'));
}

function wholeExitKnown({ segments, operators, unsupported, exit_code }) {
  if (unsupported || exit_code === null || operators.length !== segments.length - 1) return false;
  // In a sequence, a final success can hide an earlier failure.
  return operators.every((op) => op === '&&' || (exit_code !== 0 && (op === ';' || op === '\n')));
}

async function completedCommands(file) {
  const commands = [];
  const lines = createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      const item = event?.item;
      if (event?.type !== 'item.completed' || item?.type !== 'command_execution'
        || typeof item.command !== 'string' || !item.command.trim()) continue;
      const command = wrappedScript(item.command) ?? item.command;
      commands.push({
        index: commands.length,
        command,
        loggedCommand: item.command,
        cwd: item.cwd ?? item.workdir,
        ...commandParts(command),
        exit_code: Number.isInteger(item.exit_code) ? item.exit_code : null,
        status: typeof item.status === 'string' ? item.status : null,
      });
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return commands;
}

// Known test runners, by the program's own name once settings and launchers are off the front.
const LAUNCHERS = /^(?:(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"'])*|env|time|command|timeout\s+\S+|npx|bunx|(?:pnpm|yarn)\s+(?:exec|dlx)|(?:poetry|uv)\s+run|bundle\s+exec)\s+)+/;
const TEST_RUNNERS = new RegExp('^(?:' + [
  String.raw`node\s+(?:--\S+\s+)*--test`, String.raw`node\s+(?:\S*\/)?tests?\/\S+\.[mc]?js`, String.raw`node\s+\S+\.test\.[mc]?js`,
  String.raw`(?:npm|pnpm|yarn|bun|composer)\s+(?:run\s+)?test`, String.raw`(?:python[\d.]*\s+(?:-\w+\s+)*-m\s+)?(?:pytest|unittest)`,
  String.raw`(?:go|cargo|dotnet|swift|deno|mix|make|rake|rails)\s+test`, String.raw`cargo\s+nextest`, String.raw`(?:mvnw?|gradlew?)\s+(?:\S+\s+)*(?:\S*:)?test`,
  'jest', 'vitest', 'mocha', String.raw`playwright\s+test`, 'phpunit', 'rspec', 'tox', 'ctest', String.raw`claude\s+plugin\s+test`,
].join('|') + ')(?![\\w-])');
const isTest = (command) => TEST_RUNNERS.test(command.replace(LAUNCHERS, '').replace(/^[^\s<>]*\//, ''));
export const runsTests = (command) => commandParts(command).segments.some((part) => isTest(part.command));

// One test under two spellings: a redirection does not change what runs, and `npm run test` is `npm test`.
// `bun test` is Bun's own runner, not the script. Consume quoted text and escapes first so a literal argument
// like "a > b" stays intact.
const TEST_SPELLING = /("(?:\\.|[^"\\])*"|'[^']*'|\\.)|(?:\s+\d+|\s*&?)>>?\s*(?:&\d+|"(?:\\.|[^"\\])*"|'[^']*'|[^\s"'<>|;&]+)|\b(npm|pnpm|yarn)\s+run\s+test(?![\w:-])/g;
export const testName = (command) => command.replace(TEST_SPELLING, (_, literal, runner) => literal ?? (runner ? runner + ' test' : ''));

// What one command runs that matters here: known tests and whatever the delegate lists as skipped. Each carries the
// directories entered before it, because the same command in another directory is another check.
const entersDirectory = ({ command }) => /^(?:cd|pushd)\s/.test(command);
const runsIn = ({ segments }, skipped) => segments.flatMap((segment, i) => {
  const test = isTest(segment.command);
  if (!test && !skipped?.size) return [];
  const command = [...segments.slice(0, i).filter(entersDirectory), segment].map((part) => part.command).join(' && ');
  const name = testName(command);
  return test || skipped.has(name) ? [{ i, command, name, test }] : [];
});
// `cd ui; npm test` and `cd ui && npm test` are the same check.
const wholeName = ({ segments, operators }) => {
  const plain = segments.slice(0, -1).every(entersDirectory) && !operators.some((op) => op.startsWith('|'));
  return testName(segments.map(({ command }, i) => command + (operators[i] ? plain ? ' && ' : ` ${operators[i]} ` : '')).join(''));
};

// Runs whose last clear exit was nonzero. An unclear later run neither raises nor clears a failure. A clear exit
// belongs to the test itself. For a skipped check the exit of its whole command is enough: a failed
// `cd ui && npm test` did run, even if the log cannot say which part failed.
function failedRuns(events, skipped) {
  const last = new Map();
  for (const event of events) {
    const { command, segments, cwd, exit_code } = event;
    if ([126, 127].includes(exit_code)) continue;
    const key = (name) => JSON.stringify([name, cwd]);
    const runs = runsIn(event, skipped).filter(({ i }) => segments.length === 1 ? wholeExitKnown(event) : segmentExitKnown(event, i));
    const whole = skipped.size && wholeExitKnown(event) ? wholeName(event) : null;
    if (exit_code === 0) {
      for (const name of [...runs.map((run) => run.name), whole]) last.delete(key(name));
    } else {
      for (const run of runs) last.set(key(run.name), { ...run, event });
      if (!runs.length && skipped.has(whole) && !last.has(key(whole))) last.set(key(whole), { command, name: whole, event });
    }
  }
  return [...last.values()];
}

export const unknownVerification = () => ({ label: 'unknown', checks: [], gaps: [] });

export async function confirmVerification(reply, file) {
  if (!Array.isArray(reply.checks)) return unknownVerification();
  const commands = await completedCommands(file);
  const checks = reply.checks.map((check) => ({ ...check, confirmation: check.outcome === 'skipped' ? 'skipped' : 'unconfirmed' }));
  const listed = checks.map((check) => {
    const claim = commandParts(check.command);
    return { check, claim, whole: wholeName(claim), names: runsIn(claim).map((run) => run.name) };
  });
  const claims = listed.filter(({ check }) => check.outcome !== 'skipped').reverse();
  const used = new Set();
  const before = new Map();
  function record(check, event, known) {
    used.add(event);
    const { index, command, loggedCommand, cwd, exit_code, status } = event;
    check.event = { index, command, exit_code, status };
    if (loggedCommand !== command) check.event.loggedCommand = loggedCommand;
    if (typeof cwd === 'string' && cwd) check.event.cwd = cwd;
    if (known) check.confirmation = (exit_code === 0) === (check.outcome === 'passed') ? 'confirmed' : 'contradicted';
  }
  // Reserve whole commands first, including compound commands. Separate calls share no shell context.
  // For reruns, the last listed check gets the latest matching run, regardless of the claimed outcome.
  const exact = Map.groupBy(commands, (event) => event.key);
  const failures = failedRuns(commands, new Set(listed.filter(({ check }) => check.outcome === 'skipped').map(({ whole }) => whole)));
  const claimed = new Set(claims.map(({ claim }) => claim.key));
  for (const { check, claim } of claims) {
    const runs = exact.get(claim.key);
    const latest = runs?.at(-1);
    if (!latest) continue;
    // Leave an earlier pass for its own claim if the test later failed under a different redirect.
    // An exact claim for that later run always takes precedence.
    let later;
    if (check.outcome === 'failed' && latest.exit_code === 0 && latest.segments.length === 1 && wholeExitKnown(latest)) {
      const name = testName(latest.segments[0].command);
      later = failures.find(run => run.test && run.name === name && run.event.index > latest.index && run.event.cwd === latest.cwd
        && run.event.segments.length === 1 && !claimed.has(run.event.key) && !used.has(run.event));
    }
    const event = later?.event ?? runs.pop();
    before.set(claim.key, event.index);
    record(check, event, !claim.unsupported && wholeExitKnown(event));
  }
  for (const { check, claim } of claims) {
    if (check.event || claim.unsupported || claim.segments.length !== 1 || claim.operators.length) continue;
    const limit = before.get(claim.key) ?? commands.length;
    const matches = (part) => part.command === claim.segments[0].command;
    const event = commands.findLast((e) => e.index < limit && !used.has(e) && e.segments.some(matches));
    if (!event) continue;
    // An ambiguous later attempt cannot resurrect an older success for this claim.
    before.set(claim.key, event.index);
    if (event.segments.some((part, i) => matches(part) && segmentExitKnown(event, i))) record(check, event, true);
  }
  // Every failure reaches the result. A failed test under another redirection is still the test the reply calls failed.
  // One listed as skipped gets its exit. Unless a check already counts as this failure, it is listed on its own:
  // an unconfirmed claim, another directory or a gap cannot speak for it.
  const unreported = [];
  for (const { event, command, name, test } of failures) {
    if (used.has(event)) continue;
    const { index, cwd, exit_code } = event;
    const same = listed.filter(({ check, whole, names }) => check.outcome === 'skipped' ? whole === name || names.includes(name)
      : test && check.outcome === 'failed' && names.includes(name));
    // A separate test run cannot prove a pipeline or a claim that also runs other commands.
    const failed = same.find(({ check, claim }) => check.outcome === 'failed' && !check.event
      && wholeExitKnown({ ...claim, exit_code }) && claim.segments.slice(0, -1).every(entersDirectory));
    const skipped = same.find(({ check }) => check.outcome === 'skipped' && !check.exit_code);
    const counted = failedChecks(checks);
    if (failed) record(failed.check, event, true);
    else if (same.some(({ check, run = check.event }) => counted.includes(check) && (run?.cwd || '') === (cwd || ''))) continue;
    else if (skipped) {
      skipped.run = event;
      skipped.check.exit_code = exit_code;
    } else unreported.push({ index, command, ...(typeof cwd === 'string' && cwd ? { cwd } : {}), exit_code });
  }
  const gaps = reply.gaps ?? [];
  const confirmed = checks.filter((c) => c.confirmation === 'confirmed').length;
  const label = !confirmed ? 'static-analysis-only'
    : confirmed === checks.length && !gaps.length ? 'executed' : 'partial';
  return { label, checks, gaps, ...(unreported.length ? { unreported } : {}) };
}

const showCommand = (command) => /[\r\n]/.test(command) ? JSON.stringify(command) : command;

// Snapshot copies can still be used for control runs in later rounds. Normalize only fresh names,
// in both the command and its working directory. Keep the original text to display and rerun.
const SNAPSHOT_COPY = /(?<=^|\/)(?:difftwice|duet)-review\.[A-Za-z0-9]{8}(?=[/\s'";&|]|$)/g; // duet-review before 0.25.0
const DOCUMENT_COPY = /(\/\d{8}-\d{6}-[0-9a-f]{4}\/snapshots\/)r(\d+)(?:-retry-\w+)?(?=[/\s'";&|]|$)/g;

function snapshotKey(event, { n, snapshot }, earlier, copies) {
  const saved = snapshot?.docs?.[0]?.snap;
  let old = false, oldCopy = false, current = false;
  function normalize(text) {
    if (!text) return text;
    text = text.replaceAll('/duet-review.XXXXXXXX', '/difftwice-review.XXXXXXXX');
    // NUL cannot occur in a shell argument or path, so these keys cannot collide with literal names.
    let key = text.replace(SNAPSHOT_COPY, copy => {
      if (copy.endsWith('.XXXXXXXX')) return copy; // the mktemp template
      if (earlier.copies.has(copy)) {
        old = oldCopy = true;
        return copy;
      }
      copies.add(copy);
      return 'review.\0';
    }).replace(DOCUMENT_COPY, (copy, dir, round) => {
      if (saved && !saved.includes(dir)) return copy;
      if (round === String(n) && (!saved || saved.includes(copy + '/'))) return dir + 'r\0';
      old = true;
      return copy;
    });
    if (snapshot?.tree) key = key.replaceAll(snapshot.tree, '\0tree');
    current ||= key !== text;
    old ||= earlier.trees.some(tree => text.includes(tree));
    return key;
  }
  const command = normalize(event.command);
  const cwd = normalize(event.cwd);
  // A command run in an old snapshot copy cannot demonstrate or clear an issue. An older document or tree can also
  // be the baseline for the working files, which no name shows, so the caller decides about those.
  const parts = commandParts(event.command);
  const oldPath = text => (text?.match(SNAPSHOT_COPY) ?? []).some(copy => earlier.copies.has(copy));
  const inside = oldCopy && (oldPath(event.cwd) || parts.segments.some(part =>
    oldPath(/^cd\s+(?:--\s+)?(?:'[^']*'|"[^"]*"|\S+)/.exec(part.command)?.[0])));
  if (inside || !Number.isInteger(event.exit_code) || [126, 127].includes(event.exit_code)) return null;
  return { key: JSON.stringify([commandParts(command).key, cwd]), raw: JSON.stringify([parts.key, event.cwd]), old: old && !current };
}

function roundRuns(round, earlier) {
  const copies = new Set();
  const runs = new Map();
  for (const check of round.verification?.checks ?? []) {
    const { event } = check;
    if (!event?.command) continue;
    const { key, raw, old } = snapshotKey(event, round, earlier, copies) ?? {};
    if (!key) continue;
    // The last run supplies the exit, but several issues can share the command with different notes.
    // Older receipts without log indices fall back to the order of the claims.
    const last = runs.get(raw) ?? { key, links: new Map(), old };
    if (check.issue && !(event.index < last.links.get(check.issue)?.event.index)) last.links.set(check.issue, check);
    if (!(event.index < last.event?.index)) last.event = event;
    runs.set(raw, last);
  }
  for (const copy of copies) earlier.copies.add(copy);
  if (round.snapshot?.tree) earlier.trees.push(round.snapshot.tree);
  return runs;
}

// An open issue supplies the commands for the next prompt. Only the closing round
// can show what happened after the final fix, even if an earlier run passed.
export function issueRecheck(rounds, { id, closedRound }) {
  const earlier = { copies: new Set(), trees: [] };
  let round, evidence, other, weak;
  for (const r of rounds) {
    if (closedRound != null && r.n > closedRound) break;
    const runs = roundRuns(r, earlier);
    if (r.n !== closedRound) {
      const failures = [...runs].filter(([, { event, links }]) => event.exit_code && links.get(id)?.event.exit_code
        && ['confirmed', 'contradicted'].includes(links.get(id).confirmation));
      const current = failures.filter(([, { old }]) => !old);
      // A failure that names only an older version shows the issue as long as nothing else does. It may compare that
      // version with the working files, or be a stray run on the old one: it never replaces better evidence.
      const shown = current.length ? current : evidence && !weak ? [] : failures;
      if (shown.length) {
        round = r.n;
        weak = !current.length;
        evidence = new Map(shown.map(([, { key, event, links }]) =>
          [key, { command: event.command, exit: event.exit_code, note: links.get(id).note, again: null }]));
      }
      continue;
    }
    if (!evidence) return null;
    // The same whole command has a logged exit even when a sequence's final
    // success cannot confirm that all its individual steps passed.
    for (const { key, event, links, old } of [...runs.values()].sort((a, b) => (a.event.index ?? 0) - (b.event.index ?? 0))) {
      const check = evidence.get(key);
      const link = links.get(id);
      if (check) check.again = { round: r.n, exit: event.exit_code };
      else if (!old && link?.confirmation === 'confirmed' && link.event.exit_code === 0 && event.exit_code === 0) {
        other = { round: r.n, command: event.command, note: link.note };
      }
    }
  }
  if (!evidence) return null;
  const checks = [...evidence.values()];
  const repeated = checks.filter(c => c.again);
  let state;
  if (repeated.some(c => c.again.exit !== 0)) state = 'failed';
  else if (repeated.length === checks.length) state = 'passed';
  else if (repeated.length) state = 'partial';
  else state = other ? 'other' : 'none';
  return { state, round, checks, ...(state === 'other' ? { other } : {}) };
}

// Whole and segment claims can be allocated out of order. As in paneVerification,
// use the log index, or the order of identical claims for older receipts.
function runKey({ command: claim, event }) {
  if (!event) return '';
  const command = event.loggedCommand ?? event.command;
  if (typeof command !== 'string' || !command.trim()) return '';
  return JSON.stringify([command, event.cwd, event.index === undefined ? claim : null]);
}

function failedCheck({ outcome, confirmation, exit_code }) {
  return (outcome === 'failed' && confirmation === 'confirmed')
    || (outcome === 'passed' && confirmation === 'contradicted')
    || (outcome === 'skipped' && !!exit_code);
}

// Failures that no later pass of the same command has cleared.
export function failedChecks(checks) {
  const lastPass = new Map();
  checks.forEach((check, index) => {
    if (check.confirmation !== 'confirmed' || check.outcome !== 'passed') return;
    const key = runKey(check);
    if (key) lastPass.set(key, Math.max(lastPass.get(key) ?? -1, check.event.index ?? index));
  });
  return checks.filter((check, index) => failedCheck(check)
    && (lastPass.get(runKey(check)) ?? -1) <= (check.event?.index ?? index));
}

export function failedChecksSummary({ checks, unreported = [] }) {
  const failed = failedChecks(checks);
  const names = failed.map((c) => showCommand(c.command) + (c.outcome === 'failed' ? '' : ` (reported as ${c.outcome})`));
  for (const { command } of unreported) names.push(`${showCommand(command)} (not reported)`);
  return names.length ? `${names.length} check${names.length === 1 ? '' : 's'} failed: ${names.join(', ')}` : '';
}

export function verificationSummary(receipt) {
  return [receipt.label, failedChecksSummary(receipt)].filter(Boolean).join(' · ');
}

export function verificationLines(receipt, heading = 'Verification', legacyTests = '') {
  receipt ??= unknownVerification();
  const { label, checks, gaps } = receipt;
  const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim();
  const lines = [`${heading}: ${verificationSummary(receipt)}`, ''];
  for (const { command, exit_code } of receipt.unreported ?? []) {
    lines.push(`- not reported [exit ${exit_code}]: ${showCommand(command)}`);
  }
  if (label === 'unknown') {
    lines.push(legacyTests ? `- Legacy Tests claim (unconfirmed): ${oneLine(legacyTests)}` : '- Checks not reported.');
  } else if (!checks.length) lines.push('- No verification checks reported.');
  for (const check of checks) {
    const evidence = (check.event ? [check.event] : check.events ?? []).map((event) =>
      `; ${check.events ? `${showCommand(event.command)}: ` : ''}exit ${event.exit_code ?? 'unknown'}${event.status ? `; ${event.status}` : ''}`).join('');
    const confirmation = check.outcome === 'skipped' ? check.exit_code ? ` [exit ${check.exit_code}]` : '' : ` [${check.confirmation}${evidence}]`;
    const link = check.issue ? ` (${check.issue})` : '';
    lines.push(`- ${check.outcome}${confirmation}${link}: ${showCommand(check.command)}${check.note ? ` — ${oneLine(check.note)}` : ''}`);
    if (check.event?.command) lines.push(`  Matched command: ${showCommand(check.event.command)}`);
  }
  lines.push(...gaps.map((gap) => `- Gap: ${oneLine(gap)}`));
  return lines;
}
