import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// One compatibility boundary for every runner setting, including the agy adapter. The plugin was
// called codex-duet until 0.13.0 and agent-duet until 0.25.0. The newest name that is set wins,
// even with an empty value: that clears a default saved under an older name.
const PREFIXES = ['DIFFTWICE', 'AGENT_DUET', 'CODEX_DUET'];
export const settingName = (suffix) => PREFIXES.map((prefix) => `${prefix}_${suffix}`).find((name) => process.env[name] != null);
export const twiceEnv = (suffix) => process.env[settingName(suffix)];

const isDirectory = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() === true;

// Sessions saved under an older name stay where they are. Their worktrees, Git's metadata and their
// snapshots hold absolute paths, and an older version may still be running next to this one.
export function stateRoot() {
  const explicit = twiceEnv('HOME');
  if (explicit) return explicit;
  const base = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  const [current, ...older] = ['difftwice', 'agent-duet', 'codex-duet'].map((name) => path.join(base, name));
  return isDirectory(current) ? current : older.find(isDirectory) ?? current;
}

// A session id is the start second plus four random hex digits, so two sessions started
// within one second can draw the same one. Creating the directory is the claim: a taken
// name gets another draw, and no session ever shares or replaces another's directory.
export function claimSessionDir(root, stamp, draw = () => crypto.randomBytes(2).toString('hex')) {
  for (let attempt = 0; attempt < 16; attempt++) {
    const id = `${stamp.slice(0, 8)}-${stamp.slice(8)}-${draw()}`;
    const dir = path.join(root, id);
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
      return { id, dir };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error(`no free session id for ${stamp} in ${root}; start again`);
}
