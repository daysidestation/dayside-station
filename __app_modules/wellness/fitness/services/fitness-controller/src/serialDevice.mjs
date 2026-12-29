import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

export const SERIAL_DEVICE = process.env.SERIAL_DEVICE || '/dev/ttyUSB0';
const BY_ID = '/dev/serial/by-id';

/**
 * The port to write TV commands to. A /dev/ttyUSB number or a by-path name can
 * be gone once the adapter is in another USB port. If it is, and exactly one
 * adapter is plugged in, that is the one. With two there is no telling.
 */
export function serialDevice(configured = SERIAL_DEVICE, { exists = existsSync, list = readdirSync } = {}) {
  if (exists(configured)) return configured;
  try {
    const found = list(BY_ID);
    if (found.length === 1) return join(BY_ID, found[0]);
  } catch { /* no serial adapter at all */ }
  return configured;
}

/** The same port as the kernel names it, which is what the collector compares. */
export function serialNode(real = realpathSync) {
  const path = serialDevice();
  try { return real(path); } catch { return path; }
}
