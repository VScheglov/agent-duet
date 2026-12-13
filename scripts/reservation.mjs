import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Publish intent before scanning. If two critical sections overlapped, the
// later publisher would necessarily see the earlier one's still-live marker.
// Both contenders may back off. Unique names mean a stale marker can never
// refer to a replacement. A crash needs no recovery lock to break a lock.
// Only reclaimers need exclusion: normal release unlinks its own live pid,
// and publication is a single link of a complete, legacy-readable pid file.
export function reserve(file, alive, held = alive) {
  const dir = path.dirname(file);
  const prefix = `.${path.basename(file)}.claim-`;
  const name = `${prefix}${process.pid}-${randomUUID()}`;
  const marker = path.join(dir, name);
  fs.writeFileSync(marker, String(process.pid), { flag: 'wx' });
  try {
    for (const other of fs.readdirSync(dir)) {
      if (other === name || !other.startsWith(prefix)) continue;
      const pid = Number(other.slice(prefix.length).split('-')[0]);
      if (!pid || alive(pid)) return null;
      fs.rmSync(path.join(dir, other), { force: true });
    }
    try {
      fs.linkSync(marker, file);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const pid = Number(fs.readFileSync(file, 'utf8'));
      // A paused legacy writer can own an empty file for arbitrarily
      // long. Require evidence that the holder is gone. Re-read after the probe
      // in case a legacy process released and exited during the lookup.
      if (!Number.isSafeInteger(pid) || pid <= 0 || held(pid)) return null;
      if (Number(fs.readFileSync(file, 'utf8')) !== pid) return null;
      fs.unlinkSync(file);
      fs.linkSync(marker, file);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      fs.rmSync(file, { force: true });
    };
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EEXIST') return null;
    throw err;
  } finally {
    fs.rmSync(marker, { force: true });
  }
}
