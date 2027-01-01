import { isRecord } from '#system/utils/canonicalJson.mjs';

function copyForUpdate(profile) {
  if (!isRecord(profile)) throw new Error('Expected a profile mapping');
  const identities = profile.identities ?? {};
  if (!isRecord(identities)) throw new Error('Invalid profile identities');
  const fingerprints = identities.fingerprints ?? [];
  if (!Array.isArray(fingerprints) || !fingerprints.every(isRecord))
    throw new Error('Invalid profile fingerprints');
  return { ...profile, identities: { ...identities, fingerprints: [...fingerprints] } };
}

/**
 * Append a fingerprint under identities.fingerprints, preserving other
 * identities (e.g. the admin flag). Returns a new object; does not mutate.
 * @param {object} profile
 * @param {{id: string, finger: string, enrolled: string}} entry
 * @returns {object}
 */
export function addFingerprintEntry(profile, entry) {
  const next = copyForUpdate(profile);
  next.identities.fingerprints.push({ id: entry.id, finger: entry.finger, enrolled: entry.enrolled });
  return next;
}

/**
 * Remove the fingerprint whose id === uuid. Returns a new object; does not mutate.
 * @param {object} profile
 * @param {string} uuid
 * @returns {object}
 */
export function removeFingerprintEntry(profile, uuid) {
  const next = copyForUpdate(profile);
  next.identities.fingerprints = next.identities.fingerprints.filter((fp) => fp.id !== uuid);
  return next;
}

/**
 * Application-layer writer: read the user's profile via the injected persistence
 * datastore, mutate identities.fingerprints with the pure helpers above, write it
 * back, then refresh the cached profile so the change is visible without an app
 * restart. The datastore and cache refresher are
 * injected — this orchestrator holds no filesystem code, keeping dependencies
 * pointing inward per the DDD layering reference.
 *
 * @param {object} deps
 * @param {{readProfile:(u:string)=>object|null, writeProfile:(u:string, p:object)=>void}} deps.datastore
 * @param {{refresh:(u:string)=>any}} deps.profileCache
 */
export function createFingerprintProfileWriter({ datastore, profileCache }) {
  async function addFingerprint(username, entry) {
    const profile = datastore.readProfile(username);
    datastore.writeProfile(username, addFingerprintEntry(profile === null ? {} : profile, entry));
    profileCache.refresh(username);
  }

  async function removeFingerprint(username, uuid) {
    const profile = datastore.readProfile(username);
    datastore.writeProfile(username, removeFingerprintEntry(profile === null ? {} : profile, uuid));
    profileCache.refresh(username);
  }

  // Check fresh storage before asking the reader to change its templates.
  // Re-read on commit so a scan cannot erase intervening profile updates.
  function checkProfile(username) {
    copyForUpdate(datastore.readProfile(username));
  }

  return { addFingerprint, removeFingerprint, checkProfile };
}
