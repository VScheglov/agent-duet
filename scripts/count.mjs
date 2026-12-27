#!/usr/bin/env node
// Counts Claude's "fixed" answers in your finished Codex reviews and how many of them the reviewer sent back.
//   node scripts/count.mjs [date]     with a date, for example 2026-12-25, later reviews are left out
import fs from 'node:fs';
import path from 'node:path';
import { stateRoot } from './config.mjs';

const until = process.argv[2] ?? '9999';
const root = stateRoot();
let reviews = 0, fixed = 0, sentBack = 0;
for (const id of fs.existsSync(root) ? fs.readdirSync(root) : []) {
  const file = path.join(root, id, 'state.json');
  if (!fs.existsSync(file)) continue;
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  // No builds, no audits and no trial runs in temporary folders.
  if (!['code', 'file', 'plan'].includes(s.kind) || s.phase !== 'done') continue;
  if ((s.engine ?? 'codex') !== 'codex' || /^(\/private)?\/(tmp|var)\//.test(s.cwd ?? '')) continue;
  if (s.rounds.at(-1).finishedAt >= until) continue;
  reviews++;
  for (const { history = [] } of Object.values(s.issues ?? {})) history.forEach((answer, i) => {
    if (answer.by !== 'claude' || answer.action !== 'fixed') return;
    const next = history.slice(i + 1).find((e) => e.by !== 'claude' && e.by !== 'owner');
    if (!next) return;
    fixed++;
    if (next.status === 'open') sentBack++;
  });
}
console.log(`reviews: ${reviews} · fixes: ${fixed} · sent back: ${sentBack}`);
