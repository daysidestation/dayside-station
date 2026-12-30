// The one reading of a 401 and a 403 in the Library. A refused read or command did not fail:
// asked again it gets the same answer, until somebody signs in or is given the right to it.

/** 'signed-out', 'not-permitted', or null for anything else: an error, or a plain `{ status }`. */
export const refusalOf = (error) => ({ 401: 'signed-out', 403: 'not-permitted' })[error?.status] ?? null;

/** What a device's own reads say of this viewer (`activityAccess`, fleet/FleetProvider.jsx). */
export function deviceRefusal(access, deviceId) {
  if (access?.state === 'signed-out') return 'signed-out';
  return access?.denied?.has(deviceId) ? 'not-permitted' : null;
}

const saying = (verb) => (refusal, what) => ({ 'signed-out': `Sign in to ${verb} ${what}`, 'not-permitted': `This account can’t ${verb} ${what}` })[refusal] ?? null;

/** `what` as it stands after "to see". Null without a refusal. */
export const cannotSee = saying('see');
export const cannotUse = saying('use');
export const cannotChange = saying('change');
