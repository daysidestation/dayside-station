import { getUser } from '@/lib/auth.js';
import { inPhoneApp } from '@/lib/daysideKiosk.js';
import { getDeviceId } from '@/lib/deviceIdentity.js';
import { thisPage } from '../fleet/thisPage.js';

// The one reading of a 401 and a 403 in the Library. A refused read or command did not fail:
// asked again it gets the same answer, until somebody signs in or is given the right to it.

/** 'signed-out', 'not-permitted', or null for anything else: an error, or a plain `{ status }`. */
export const refusalOf = (error) => ({ 401: 'signed-out', 403: 'not-permitted' })[error?.status] ?? null;

/** A household screen proves itself and has nobody to sign in: it goes on asking by the clock, a person's page does not. */
export const isStation = () => getDeviceId().startsWith('fleet:');

/**
 * When a read that goes by the clock is asked again (`useVisibleRefresh`). Refused is not down: a person's page rests
 * until somebody comes back to it, and an answer starts the clock again. A household screen has nobody to come back.
 */
export const clockFor = (error, intervalMs) => (refusalOf(error) !== null && !isStation()
  ? { intervalMs: 0, refreshOnFocus: true } : { intervalMs });

/** What a device's own reads say of this viewer (`activityAccess`, fleet/FleetProvider.jsx). */
export function deviceRefusal(access, deviceId) {
  if (access?.state === 'signed-out') return 'signed-out';
  return access?.denied?.has(deviceId) ? 'not-permitted' : null;
}

/** Who was refused: the account, or this page itself where nobody is signed in. */
const who = () => (getUser() ? 'This account' : thisPage().name);

// The phone app signs its owner in by itself (@/lib/phoneSignIn.js): nobody is told to.
const signedOut = (verb, what) => (inPhoneApp() ? `Couldn’t ${verb === 'see' ? 'load' : verb} ${what}` : `Sign in to ${verb} ${what}`);

const saying = (verb) => (refusal, what) => ({ 'signed-out': signedOut(verb, what), 'not-permitted': `${who()} can’t ${verb} ${what}` })[refusal] ?? null;

/** `what` as it stands after "to see". Null without a refusal. */
export const cannotSee = saying('see');
export const cannotUse = saying('use');
export const cannotChange = saying('change');
