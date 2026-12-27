// Stable group leader even for launchers that exec another binary. The
// runner sends the launch message only after saving our identity. A closed
// IPC channel before then leaves no writer. Keep the leader through TERM
// while the delegate is still working, so recovery can verify the group.
import { spawn } from 'node:child_process';

const waitForDelegate = () => {};
process.on('SIGTERM', waitForDelegate);
process.once('message', ({ bin, args, runnerPid, graceMs }) => {
  const delegate = spawn(bin, args, { stdio: 'inherit' });
  delegate.once('spawn', () => { if (process.connected) process.disconnect(); });
  delegate.once('error', (err) => {
    if (process.connected) process.send({ spawnError: `cannot run ${bin}: ${err.message}. Run difftwice.mjs doctor.` },
      () => { if (process.connected) process.disconnect(); });
    process.exitCode = 127;
  });
  delegate.once('exit', (code, signal) => {
    // The runner verified we lead this group before sending the launch
    // message. If reparented (possibly to a subreaper), take over cleanup.
    // Keep our identity and TERM handler until the group dies with us.
    if (process.ppid !== runnerPid) {
      process.kill(-process.pid, 'SIGTERM');
      setTimeout(() => process.kill(-process.pid, 'SIGKILL'), graceMs);
    } else if (signal) {
      process.off('SIGTERM', waitForDelegate);
      process.kill(process.pid, signal);
    } else process.exitCode = code;
  });
});
