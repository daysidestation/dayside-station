/**
 * The access mode: one name, `off | warn | enforce`, for states the installation
 * already has. It adds no behaviour and no field.
 *
 *   warnings off, no pinned release           -> off
 *   warnings on, no pinned release            -> warn
 *   pinned release with scoped sessions       -> enforce
 *
 * `enabled` in the switch record is not part of the mode. It guards Admin, Finance,
 * the sessions list and invitations in a house without scoped sign-in, in every
 * mode, and setting the mode never changes it. `live` has its own command.
 * __docs/reference/iam/access-mode.md
 */
import { isDeepStrictEqual } from 'node:util';

/** Where `enforce` is turned on. Nothing here does it. */
export const ACTIVATION_PROCEDURE = '__docs/runbooks/identity-access-rollout.md';

const failure = (code, message) => Object.assign(new Error(message), { code });

/** The installation has left today's checks: a release is pinned and every household signs in scoped. */
export function releasePinned({ iam, ids }) {
  return iam?.release_revision !== undefined && ids.length > 0
    && ids.every(id => iam.households?.[id]?.sessions === 'scoped');
}

/** `record` is the parsed switch record, or null where there is none. */
export function readMode({ record, pinned }) {
  if (pinned) return 'enforce';
  return record?.warn === true ? 'warn' : 'off';
}

/** The live-connection switch as its own command reports it. Only a clear `false` opens them. */
export const liveSetting = record => (record?.live === false ? 'off' : 'on');

/**
 * What the activation procedure still needs before the access rules decide requests.
 * `release.verified`: the pinned release matches the running build.
 */
export function enforceReadiness({ record, release, households }) {
  const missing = [];
  if (release?.revision === undefined) missing.push('No release is pinned (auth.iam.release_revision).');
  for (const { id, sessions } of households) {
    if (sessions !== 'scoped') missing.push(`Household ${id} does not use scoped sessions (auth.iam.households.${id}.sessions).`);
  }
  if (!households.length) missing.push('No household is configured.');
  if (release?.revision !== undefined && release.verified !== true) missing.push('The pinned release is not verified for the running build.');
  if (record?.enabled !== true) missing.push('The access policy switch is off (iam-rollout.mjs on).');
  return { ready: missing.length === 0, missing };
}

/**
 * Switches between `off` and `warn` by writing the warning flag and nothing else.
 * `store` reads and replaces the switch record: `{ read() => record | null, write(record) }`.
 * A house without a record runs as if it said `enabled: false`, so a first record says so.
 */
export function setMode(command, store, { pinned = false } = {}) {
  if (command === 'enforce') {
    throw failure('enforce_needs_activation', `Enforce is turned on by the activation procedure: ${ACTIVATION_PROCEDURE}`);
  }
  if (command !== 'off' && command !== 'warn') throw failure('invalid_mode', 'Expected mode off or mode warn');
  if (pinned) throw failure('enforce_active', `The mode is enforce. It is left by the procedure in ${ACTIVATION_PROCEDURE}`);
  const saved = store.read() ?? {};
  const { enabled = false } = saved;
  if (typeof enabled !== 'boolean') throw new Error('Invalid IAM switch');
  const next = { ...saved, enabled, warn: command === 'warn' };
  store.write(next);
  if (!isDeepStrictEqual(store.read(), next)) throw failure('changed_concurrently', 'Switch changed concurrently');
  return command;
}
