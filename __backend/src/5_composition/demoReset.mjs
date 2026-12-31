import { randomUUID } from 'node:crypto';
import { stopForReset } from '#adapters/demo/stopForReset.mjs';

/** A restart rotates the confirmation challenge, including after a fresh claim. */
export function createDemoReset({ env = process.env, stop = stopForReset, checkAuthority } = {}) {
  if (env.DAYSIDE_DEMO_RESET !== 'true' || env.DAYSIDE_RESET_ARMED !== 'true') return null;
  const challenge = randomUUID();
  let pending = false;
  return {
    challenge, checkAuthority,
    request(body, response) {
      if (pending || body?.challenge !== challenge || body?.confirmation !== 'RESET DEMO') return false;
      pending = true;
      response.once('finish', stop);
      response.once('close', () => { if (!response.writableFinished) pending = false; });
      return true;
    },
  };
}
