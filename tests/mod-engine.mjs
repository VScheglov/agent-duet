// A stand-in engine for hooks/register.tsx: the real module, transpiled, runs its hooks as written; only $ is
// faked. $.fs reads the real disk, so the sessions a test makes with scripts/difftwice.mjs are what the mod sees.
// The idea comes from plan-progress (github.com/zycck/claude-mods, tests/engine.mjs).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

globalThis.h = (type, props, ...children) => {
  const flat = children.flat(Infinity);
  if (typeof type === 'function') return type({ ...props, children: flat });
  if (typeof type !== 'string') throw new Error('element is not on this surface');
  return { type, props: props ?? {}, children: flat };
};

export const BELOW = { type: 'Below', props: {}, children: [] }; // what other mods drew: must survive ours

// esbuild (the one tsx carries will do) or TypeScript; neither type-checks, both strip types and JSX.
function transpiler() {
  const require = createRequire(import.meta.url);
  const esbuilds = [process.env.ESBUILD, 'esbuild'];
  try {
    esbuilds.push(path.join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'tsx', 'node_modules', 'esbuild'));
  } catch {}
  for (const name of esbuilds.filter(Boolean)) {
    try {
      const esbuild = require(name);
      return (code) => esbuild.transformSync(code, { loader: 'tsx', jsxFactory: 'h', format: 'esm', target: 'es2022' }).code;
    } catch {}
  }
  for (const name of [process.env.TYPESCRIPT, 'typescript'].filter(Boolean)) {
    try {
      const ts = require(name);
      const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'h' };
      return (code) => ts.transpileModule(code, { compilerOptions }).outputText;
    } catch {}
  }
  throw new Error('the mod tests need esbuild or typescript: install tsx (npm i -g tsx) or point ESBUILD/TYPESCRIPT at the package');
}

// Writes the module's static import graph and a stub of the engine's library into dir. Imports are found
// after transpilation, so type-only imports need no runtime files. Both transpilers use the same path.
export function compile(source, dir) {
  const transpile = transpiler();
  const compiled = new Map();
  const visit = (file) => {
    file = path.resolve(file);
    if (compiled.has(file)) return compiled.get(file);
    const output = path.join(dir, compiled.size ? `module-${compiled.size}.mjs` : 'register.mjs');
    compiled.set(file, output);
    const js = transpile(fs.readFileSync(file, 'utf8')).replace(
      /(\bfrom\s*|\bimport\s*)(['"])([^'"\n]+)\2/g,
      (match, prefix, quote, specifier) => {
        if (specifier === 'claude-code') return `${prefix}${quote}./claude-code.mjs${quote}`;
        if (!specifier.startsWith('.')) return match;
        const dependency = visit(path.resolve(path.dirname(file), specifier));
        return `${prefix}${quote}./${path.basename(dependency)}${quote}`;
      },
    );
    fs.writeFileSync(output, js);
    return output;
  };
  fs.writeFileSync(path.join(dir, 'claude-code.mjs'), [
    'export const atom = (ref, initial) => ({ ref, initial });',
    'export const read = async ($, a) => $.__get(a.ref ? a : { ref: a });',
    'export const update = async ($, a, fn) => $.__update(a, fn);',
  ].join('\n'));
  return visit(source);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

function entry(dir, d) {
  const full = path.join(dir, d.name);
  const kind = d.isSymbolicLink() ? 'other' : d.isDirectory() ? 'dir' : d.isFile() ? 'file' : 'other';
  const st = kind === 'file' ? fs.statSync(full) : null;
  // as the engine spells it: size and time for a regular file only, 0 for a directory
  return { name: d.name, kind, size: st?.size ?? 0, mtimeMs: st?.mtimeMs ?? 0, isLink: d.isSymbolicLink() };
}

// root: where the plugin is installed, as $.plugin.root tells the module; the test's checkout by default
export async function boot(file, { env, cwd, options = {}, settings = {}, initialState = new Map(), store = new Map(), stopChildren = [], onProcess, beforeWrite, beforeList, beforeRead, beforeId, beforeStart, duringStart, taken = [], hasProgress = true, rejectRich = false, defaultsResult = { exitCode: 1, stdout: '', stderr: '' }, sessionId = 'claude-me', hasPanes = true, scroll, root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') }) {
  // Preference migration reads plugin-scoped JSON too; never consult the owner's store in a test.
  env = { CLAUDE_CONFIG_DIR: path.join(path.dirname(file), 'claude-config'), ...env };
  // a fresh module instance per boot, so its module-level state starts empty, as after a reload
  const mod = await import(`${pathToFileURL(file).href}?n=${Math.random()}`);
  const hooks = [];
  mod.register((event, a, b) => {
    const hook = b ? { event, matcher: a, fn: b } : { event, matcher: null, fn: a };
    hooks.push(hook);
    return { catch: (handler) => { hook.catch = handler; } };
  }, options);

  const atoms = initialState;
  const stored = store;
  const timers = [];
  // sounds: an afplay'd file by its name, an engine-played clip by its asset path
  const seen = { commands: [], toasts: [], sounds: [], statuses: [], opened: [], openArgs: [], closed: [], paneCalls: [], suggested: [], submitted: [], procs: [], reads: [], writes: [] };
  // The engine's record of open panes: one per id, and opening an id it holds only retitles it.
  const held = new Set();
  let openResult = { isPlaced: true };
  // files the test decides exist or not, whatever the disk says (the Claude app's sounds)
  const fakeFiles = new Map();
  // resolve hands out callable constructors. An old host can lack Progress or throw at construction.
  const richProps = (props) => props.borderStyle || props.backgroundColor || props.size;
  const elements = Object.fromEntries(['Box', 'Button', 'Text', 'Markdown', 'Code', ...(hasProgress ? ['Progress'] : [])]
    .map((type) => [type, ({ children = [], ...props }) => {
      if (rejectRich === true && richProps(props)) throw new Error('unsupported rich prop');
      return { type, props, children };
    }]));
  let afplayExit = 0;
  let sessionCwd = cwd;
  const $ = {
    __get(a) {
      const key = `${a.ref.plugin}:${a.ref.key}`;
      return atoms.has(key) ? atoms.get(key) : a.initial;
    },
    __update(a, fn) {
      const value = fn(this.__get(a));
      atoms.set(`${a.ref.plugin}:${a.ref.key}`, value);
      return value;
    },
    plugin: { name: 'difftwice', root },
    env: { get: async (name) => env[name] },
    settings: { read: async ({ key } = {}) => key ? settings[key] : settings },
    // the id the runner records as a review's owner, from the CLAUDE_CODE_SESSION_ID of its Bash call
    session: { cwd: async () => sessionCwd, id: async () => {
      const current = sessionId;
      if (beforeId) await beforeId();
      return current;
    } },
    clock: {
      now: async () => Date.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      every: (ms, fn) => {
        const t = { ms, fn, isOn: true };
        timers.push(t);
        return () => { t.isOn = false; };
      },
    },
    fs: {
      list: async (dir) => {
        if (beforeList) await beforeList(dir);
        return fs.readdirSync(dir, { withFileTypes: true }).map((d) => entry(dir, d));
      },
      stat: async (p, options) => {
        if (fakeFiles.has(p)) {
          if (!fakeFiles.get(p)) throw new Error(`ENOENT: no such file or directory, stat '${p}'`);
          return { kind: 'file', size: 1, mtimeMs: 1, isLink: false };
        }
        const st = fs.statSync(p);
        return { kind: st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other', size: st.size, mtimeMs: st.mtimeMs, isLink: fs.lstatSync(p).isSymbolicLink(), ...(options?.resolve ? { realPath: fs.realpathSync(p) } : {}) };
      },
      read: async (p) => {
        seen.reads.push(p);
        if (beforeRead) await beforeRead(p);
        if (fs.statSync(p).size > 4_194_304) throw new Error(`${p}: over 4 MiB`); // as the engine refuses
        return fs.readFileSync(p, 'utf8');
      },
      write: async (p, text) => {
        seen.writes.push(p);
        if (beforeWrite) await beforeWrite(p);
        fs.writeFileSync(p, text);
      },
    },
    // Stop can signal only children owned by its integration test. afplay plays nothing.
    process: {
      run: async (argv, options) => {
        seen.procs.push(argv.join(' '));
        const result = onProcess?.(argv, options);
        if (result) return result;
        if (argv[0] === 'mkdir') {
          const root = env.DIFFTWICE_HOME;
          if (argv.length !== 4 || argv[1] !== '-p' || argv[2] !== '--'
            || !root || ![root, path.join(root, '.pane-languages')].includes(argv[3])
            || !path.resolve(argv[3]).startsWith(path.dirname(file) + path.sep)) {
            throw new Error('unexpected state directory creation');
          }
          fs.mkdirSync(argv[3], { recursive: true });
          return { exitCode: 0, stdout: '', stderr: '' };
        }
        if (argv[0] === 'node') {
          if (argv[1] !== `${root}/scripts/difftwice.mjs` || !['discard', 'stop'].includes(argv[2]) || argv[3] !== '--session'
            || argv.length !== 5 || !env.DIFFTWICE_HOME || options?.env?.DIFFTWICE_HOME !== env.DIFFTWICE_HOME) {
            throw new Error('unexpected runner call from the mod');
          }
          const r = spawnSync(process.execPath, argv.slice(1), { cwd: sessionCwd, encoding: 'utf8', env: { ...env, ...options.env } });
          if (r.error) throw r.error;
          return { exitCode: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
        }
        if (argv[0] === 'ps') {
          if (argv.at(-1) === '42424242') return {
            exitCode: 0, stdout: `Mon Jan  1 00:00:00 2024 node ${root}/scripts/difftwice.mjs start`, stderr: '',
          };
          const r = spawnSync('ps', argv.slice(1), { encoding: 'utf8', env: { ...process.env, ...options?.env } });
          return { exitCode: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
        }
        if (argv[0] === 'kill' && argv[1] === '-TERM') {
          const child = stopChildren.find((c) => c.pid === Number(argv[2]) && c.exitCode === null && c.signalCode === null);
          return { exitCode: child?.kill('SIGTERM') ? 0 : 1, stdout: '', stderr: '' };
        }
        if (argv[0] === 'defaults') {
          if (defaultsResult instanceof Error) throw defaultsResult;
          return defaultsResult;
        }
        if (['tail', 'head', 'grep'].includes(argv[0])) { // how the mod reads a stream past $.fs.read's 4 MiB: for real
          const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
          return { exitCode: r.status ?? 1, stdout: r.stdout.slice(0, 4_194_304), stderr: r.stderr };
        }
        if (argv[0] === 'afplay') {
          if (afplayExit === 0) seen.sounds.push(path.basename(argv[1]));
          return { exitCode: afplayExit, stdout: '', stderr: afplayExit ? 'afplay: cannot play' : '' };
        }
        let isAlive = false;
        if (argv[0] === 'kill') {
          try {
            process.kill(Number(argv.at(-1)), 0);
            isAlive = true;
          } catch {}
        }
        return { exitCode: argv[0] !== 'kill' || isAlive ? 0 : 1, stdout: '', stderr: '' };
      },
    },
    store: { get: async (key) => stored.get(key), set: async (key, value) => void stored.set(key, value) },
    command: {
      // taken: names that a skill or another mod holds already. The real host refuses them.
      register: async ({ name }) => {
        if (taken.includes(name)) throw new Error(`$.command.register: "/${name}" refused`);
        seen.commands.push(name);
        return duringStart?.(api);
      },
    },
    audio: { play: async (clip) => void seen.sounds.push(clip.asset) },
    prompt: {
      suggest: async ({ text }) => void seen.suggested.push(text),
      submit: async ({ text }) => {
        seen.submitted.push(text);
        return { text };
      },
    },
    ui: {
      resolve: () => elements,
      ...(scroll ? { scroll } : {}),
      toast: (text) => void seen.toasts.push(text),
      status: (text) => void seen.statuses.push(text),
      open: async (pane) => {
        seen.opened.push(pane.id);
        seen.openArgs.push(pane);
        seen.paneCalls.push(held.has(pane.id) ? 'retitle' : 'open');
        held.add(pane.id);
        return openResult;
      },
      close: async (pane) => {
        seen.closed.push(pane.id);
        seen.paneCalls.push('close');
        held.delete(pane.id);
      },
      ...(hasPanes ? { panes: async () => [...held].map((id) => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })) } : {}),
    },
  };

  const matches = (matcher, e) => !matcher || Object.entries(matcher).every(([k, v]) => e[k] === v);
  const dispatch = (event, e, core) => {
    const chain = hooks.filter((x) => x.event === event && matches(x.matcher, e));
    const validate = (result) => {
      if (rejectRich === 'validation' && event === 'ui.render' && nodes(result).some((n) => richProps(n.props))) {
        throw new Error('surface refused a rich prop in the returned tree');
      }
      return result;
    };
    const run = async (i, ev) => {
      const hook = chain[i];
      if (!hook) return core(ev);
      const next = (input) => run(i + 1, input);
      try {
        return validate(await hook.fn($, ev, next));
      } catch (error) {
        if (!hook.catch) throw error;
        return validate(await hook.catch($, ev, next));
      }
    };
    return run(0, e);
  };
  let uses = 0;

  const api = {
    ...seen,
    stored,
    atoms,
    // The host resets every atom without starting the module again. Managed
    // installations may suppress the classic event too.
    reset: async (id, source) => {
      sessionId = id;
      atoms.clear();
      if (source) await dispatch('classic.SessionStart', { hook_event_name: 'SessionStart', source }, () => ({}));
    },
    turnStart: (event, core = () => ({})) => dispatch('turn.start', event, core),
    turnComplete: (event, core = () => ({})) => dispatch('turn.complete', event, core),
    settle,
    setCwd: (dir) => { sessionCwd = dir; },
    setFile: (file, isThere) => { fakeFiles.set(file, isThere); },
    setAfplayExit: (code) => { afplayExit = code; },
    // what the next $.ui.open resolves to: a pane that waits undrawn answers { isPlaced: false, reason }
    setOpenResult: (result) => { openResult = result; },
    // the person closes the pane by hand
    dropPane: (id) => { held.delete(id); },
    // one period of every live timer, awaited, then whatever it set off without waiting (a sound)
    tick: async () => {
      for (const t of [...timers]) if (t.isOn) await t.fn();
      await settle();
    },
    bash: (command, extra = {}, core = () => ({ result: 'core reached' })) =>
      dispatch('tool.call', { tool: 'Bash', command, tool_use_id: `u${++uses}`, ...extra }, core),
    // resolves with the prompt as the engine would send it on, context included
    prompt: (text, kind = 'composer', extra = {}) =>
      dispatch('prompt.submit', { text, origin: { kind }, wait: false, ...extra }, (e) => e),
    stop: (fields = {}) =>
      dispatch('classic.Stop', {
        hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Готово.', background_tasks: [], session_crons: [], ...fields,
      }, () => ({})),
    // Beneath the mod, Claude Code runs whoever holds a taken name.
    command: (name, args = '') => dispatch('command.run', { command: name, args },
      () => taken.includes(name) ? { text: `another /${name} ran: ${args}` } : {}),
    render: (component, { surface = 'desktop', isFullscreen = false, bodyColumns = 120, bodyRows, placement = 'dock' } = {}) =>
      dispatch('ui.render', {
        component,
        surface,
        requestId: component === 'Pane' ? 'difftwice' : undefined,
        viewport: { columns: 120, rows: 40, isFullscreen },
        props: component === 'SessionMode' ? { modes: [] } : { bodyColumns, hasSurvey: false,
          ...(component === 'Pane' ? { placement, scroll: bodyRows == null ? undefined : { offset: 0, bodyRows } } : {}) },
      }, () => BELOW),
    // presses the Button with this key in a drawn tree
    press: async (tree, key) => {
      const button = nodes(tree).find((n) => n.type === 'Button' && n.props.key === key);
      if (!button) throw new Error(`no button ${key}`);
      await button.props.onPress();
      await settle();
    },
    // The host gives the digit to the matching button while the pane has focus.
    hotkey: async (tree, hotkey) => {
      const buttons = nodes(tree).filter((n) => n.type === 'Button' && n.props.hotkey === hotkey);
      if (buttons.length !== 1) throw new Error(`expected one button with hotkey ${hotkey}, found ${buttons.length}`);
      await buttons[0].props.onPress();
      await settle();
    },
  };
  if (beforeStart) await beforeStart(api);
  await dispatch('session.start', {}, () => ({}));
  await settle(); // the first read that session.start fires without waiting
  return api;
}

export function nodes(tree) {
  const out = [];
  const walk = (n) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object') return;
    out.push(n);
    n.children.forEach(walk);
  };
  walk(tree);
  return out;
}

// The readable labels, independent of how each surface paints them.
export function lines(tree) {
  if (Array.isArray(tree)) return tree.flatMap(lines);
  if (tree == null || typeof tree === 'boolean') return [];
  if (typeof tree !== 'object') return [String(tree)];
  if (tree.type === 'Button') {
    const label = tree.children.length ? lines(tree.children).join('') : tree.props.label;
    return [`[${label}]`];
  }
  if (tree.type === 'Markdown') return [tree.props.text];
  if (tree.type === 'Progress') return [tree.props.label, tree.props.valueText].filter(Boolean);
  if (tree.type === 'Code') return [tree.props.source];
  if (tree.type === 'Text') return [lines(tree.children).join('')];
  return lines(tree.children);
}
