import { writeFileExclusive } from '#system/utils/FileIO.mjs';

export function stopForReset() {
  // Supervisor requires both this one-use signal and the exact exit status.
  writeFileExclusive('/tmp/demo-reset-' + process.pid, '', { mode: 0o600 });
  process.exit(86);
}
