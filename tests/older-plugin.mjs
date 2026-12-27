// agent-duet 0.24.1 as a test needs it: the same runner under its old file name, in a folder of its own.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function olderPlugin(dir) {
  for (const name of ['scripts', 'prompts', 'schemas']) fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
  const runner = path.join(dir, 'scripts', 'difftwice.mjs'), older = path.join(dir, 'scripts', 'duet.mjs');
  fs.writeFileSync(older, fs.readFileSync(runner, 'utf8').replaceAll('difftwice.mjs', 'duet.mjs'));
  fs.rmSync(runner);
  return older;
}
