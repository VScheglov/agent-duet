import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { createInterface } from 'node:readline';

const modes = ['read-only', 'workspace-write', 'danger-full-access'];
const profiles = new Map([[':read-only', 'read-only'], [':workspace', 'workspace-write'], [':danger-full-access', 'danger-full-access']]);

function sandbox(config, cwd, timeout) {
  const { sandbox_mode: mode, default_permissions: profile } = config;
  if (profile != null) return { mode: mode == null ? profiles.get(profile) ?? null : null, source: 'profile' };
  if (mode != null) return { mode: modes.includes(mode) ? mode : null, source: 'config' };
  const trust = dir => config.projects?.[dir]?.trust_level;
  let source = trust(cwd);
  if (!source && config.projects && timeout > 0) {
    // The first entry is the main checkout even when cwd is in a linked worktree.
    const end = Date.now() + timeout;
    for (const sep of ['\0', '\n']) {
      const remaining = end - Date.now();
      if (remaining <= 0) break;
      const result = spawnSync('git', ['worktree', 'list', '--porcelain', ...(sep === '\0' ? ['-z'] : [])],
        { cwd, timeout: remaining, encoding: 'utf8' });
      if (result.status !== 0) continue; // Git before 2.36 has no -z.
      const [main, type] = result.stdout.split(sep);
      if (!main.startsWith('worktree ')) break;
      try {
        const root = fs.realpathSync(main.slice(9));
        if (type !== 'bare' || fs.lstatSync(path.join(root, '.git'), { throwIfNoEntry: false })?.isDirectory()) source = trust(root);
        else {
          const parent = path.dirname(root);
          const link = path.join(parent, '.git');
          if (root === link && fs.lstatSync(root).isDirectory()) source = trust(parent);
          else if (fs.lstatSync(link).isFile()) {
            const target = /^gitdir: (.+)/.exec(fs.readFileSync(link, 'utf8'))?.[1];
            if (target && fs.realpathSync(path.resolve(parent, target)) === root) source = trust(parent);
          }
        }
      } catch {}
      break;
    }
  }
  return ['trusted', 'untrusted'].includes(source)
    ? { mode: 'workspace-write', source } : { mode: 'read-only', source: 'none' };
}

// Reading config.toml misses a project's .codex/config.toml, a profile and managed settings.
// Name only the defaults that Codex takes from one of those.
function otherDefaults(config, origins) {
  const values = {};
  for (const [key, field] of [['model', 'model'], ['effort', 'model_reasoning_effort']]) {
    const layer = origins?.[field]?.name;
    if (typeof config[field] !== 'string' || !layer?.type || (layer.type === 'user' && !layer.profile)) continue;
    values[key] = { value: config[field], source: { user: 'config.toml', project: '.codex/config.toml' }[layer.type] ?? 'Codex' };
  }
  return Object.keys(values).length ? { defaults: values } : {};
}

function signIn(config, auth) {
  if (!auth.requiresOpenaiAuth || process.env.CODEX_API_KEY) return 'other';
  if ((!config.model_provider || config.model_provider === 'openai') &&
    (config.openai_base_url || config.model_providers?.openai?.base_url || process.env.OPENAI_BASE_URL)) return 'other';
  return auth.account === null ? 'missing' : 'ok';
}

// Never persist app-server output, including diagnostics. The merged config can contain credentials.
export async function codexSetup(bin, cwd) {
  const deadline = Date.now() + 10_000;
  try { cwd = fs.realpathSync(cwd); } catch { return null; }
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, ['app-server', '-c', 'features.plugins=false'], {
        cwd, detached: true, stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch { return resolve(null); }
    let version, config, origins, auth, answer, done, grace;
    const input = createInterface({ input: child.stdout });
    const send = obj => child.stdin.write(JSON.stringify(obj) + '\n');
    const timer = setTimeout(() => finish(answer ?? null), deadline - Date.now());
    const interrupt = () => finish(null, new Error('cancelled while checking Codex settings. No model was called.'));
    function finish(value, error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(grace);
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      }
      input.close();
      child.stdin.destroy();
      child.stdout.destroy();
      if (error) reject(error);
      else resolve(value);
    }
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    const closed = () => finish(answer ?? null);
    child.once('error', closed);
    child.stdin.on('error', closed);
    input.on('error', closed);
    child.once('close', closed);
    input.on('line', line => {
      if (done || answer) return;
      let response;
      try { response = JSON.parse(line); } catch { return; }
      try {
        const { id, result, error } = response ?? {};
        if (id == null) return;
        if (error || !result) return finish(null);
        if (!version) {
          version = /^agent-duet\/(\d+\.\d+\.\d+)(?:[-+][\w.-]+)? \(/.exec(result.userAgent)?.[1];
          if (id !== 1 || !version) return finish(null);
          send({ method: 'initialized' });
          send({ id: 2, method: 'config/read', params: { includeLayers: false, cwd } });
          send({ id: 3, method: 'account/read', params: { refreshToken: false } });
          return;
        }
        if (id === 2 && result.config && typeof result.config === 'object' && !Array.isArray(result.config)) ({ config, origins } = result);
        else if (id === 3 && typeof result.requiresOpenaiAuth === 'boolean' &&
          (result.account === null || typeof result.account?.type === 'string')) auth = result;
        else return finish(null);
        if (!config || !auth) return;
        answer = { version, ...sandbox(config, cwd, deadline - Date.now()), signIn: signIn(config, auth), ...otherDefaults(config, origins) };
        config = origins = auth = undefined;
        grace = setTimeout(closed, 100);
        child.stdin.end();
      } catch { finish(null); }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agent-duet', version: '0' } } });
  });
}

export function needsUpdate(setup) {
  return setup?.source === 'none' && /^0\./.test(setup.version) && Number(setup.version.split('.')[1]) < 169;
}

export const profileAdvice = 'default_permissions in config.toml sets read-only access, and --sandbox cannot override it. To allow writes, set it to ":workspace".';

export function buildAccess(setup, explicit, inherit = true, { open, repair } = {}) {
  const profile = setup?.source === 'profile';
  const readOnly = setup?.mode === 'read-only' && setup.source !== 'none';
  if (explicit || (inherit && (readOnly || (repair && profile && !setup.mode)))) {
    const reason = explicit === '--sandbox read-only' ? '--sandbox read-only was passed'
      : (explicit ?? (setup.source === 'profile' ? 'default_permissions' : 'sandbox_mode') + ' in config.toml') + ' is read-only';
    const advice = explicit === '--sandbox read-only' ? 'Ask them, then leave out --sandbox.'
      : !explicit && profile ? 'Ask them to set it to ":workspace". --sandbox cannot override a permission profile.'
        : open ? 'Ask them to change sandbox_mode in config.toml, then run the same command again.'
          : 'Ask them before passing --sandbox workspace-write.';
    return { error: `A build needs write access, but ${reason}. Read-only was the owner's choice. ${advice}` };
  }
  if (!setup || ['profile', 'config'].includes(setup.source)) return {};
  if (needsUpdate(setup)) {
    return { error: `Codex ${setup.version} may save a trust decision for this project. Update Codex to 0.169.0 or later before building.` };
  }
  return { write: inherit };
}

export const codexWarning = line => /^\s*(?:warning:|\d*\s*\|)|codex exec --trust/i.test(line);

export function stderrCause(text) {
  const lines = text.split(/[\r\n]/).map(s => s.trim()).filter(s => s && !codexWarning(s));
  let i = lines.findLastIndex(s => /^error\b/i.test(s));
  if (i < 0) i = lines.findLastIndex(s => !/^(?:warn:|\[?\d{4}-\d\d-\d\d[ T])/i.test(s));
  if (i < 0) return;
  const line = lines[i] + (lines[i].endsWith(':') && lines[i + 1] ? ' ' + lines[i + 1] : '');
  return line.replace(/^error[: ]+/i, '').replaceAll('`', '').slice(0, 300);
}

export function codexFailure(message, signIn) {
  if (/not logged in|401 unauthorized|access token could not be refreshed/i.test(message)) {
    return signIn === 'other' || process.env.CODEX_API_KEY ? 'key' : 'signed-out';
  }
  if (/you['’]ve hit your usage limit|out of credits|spend cap|quota exceeded/i.test(message)) return 'usage-limit';
}
