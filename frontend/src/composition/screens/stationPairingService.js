import { createStationKey, exportStationPublicKey, signStation } from './stationKey.js';

const path = suffix => `api/v1/device/station/${suffix}`;

export async function pairStation({ claim, screenId, api, storage, webLocks = globalThis.navigator?.locks }) {
  if (typeof claim !== 'string' || !claim.trim() || typeof screenId !== 'string' || !screenId
      || typeof api !== 'function' || !storage) throw new TypeError('Pairing inputs are incomplete');
  const key = await createStationKey();
  const record = { screenId, householdId: storage.householdId ?? null, privateKey: key.privateKey,
    publicKey: key.publicKey };
  await storage.put(record);
  const stored = await storage.get(screenId);
  if (!stored?.privateKey || stored.privateKey.extractable || !stored.publicKey) {
    await storage.delete(screenId);
    throw new Error('Browser key storage is unavailable');
  }
  const run = async () => {
    try {
      const publicKey = await exportStationPublicKey(stored.publicKey);
      const enrolled = await api(path('redeem'), { claim: claim.trim(), publicKey }, 'POST');
      if (!enrolled?.credentialId) throw new Error('Enrollment refused');
      await storage.put({ ...stored, householdId: enrolled.householdId ?? storage.householdId ?? null,
        credentialId: enrolled.credentialId });
      const challenge = await api(path('challenge'), { credentialId: enrolled.credentialId }, 'POST');
      if (!challenge?.challenge) throw new Error('Challenge refused');
      const signature = await signStation(stored.privateKey, challenge.challenge);
      await api(path('browser-session'), { challenge: challenge.challenge, signature }, 'POST');
      return { credentialId: enrolled.credentialId };
    } catch (error) {
      if ([401, 403].includes(error?.status)) await storage.delete(screenId);
      throw error;
    }
  };
  return webLocks?.request ? webLocks.request(`dayside-station:${screenId}`, run) : run();
}

export async function refreshStation({ screenId, api, storage, webLocks = globalThis.navigator?.locks }) {
  const run = async () => {
    const stored = await storage.get(screenId);
    if (!stored?.credentialId || !stored?.privateKey || stored.privateKey.extractable) {
      await storage.delete(screenId);
      return false;
    }
    try {
      const challenge = await api(path('challenge'), { credentialId: stored.credentialId }, 'POST');
      if (!challenge?.challenge) throw new Error('Challenge refused');
      const signature = await signStation(stored.privateKey, challenge.challenge);
      await api(path('browser-session'), { challenge: challenge.challenge, signature }, 'POST');
      return true;
    } catch (error) {
      if ([401, 403].includes(error?.status)) await storage.delete(screenId);
      return false;
    }
  };
  return webLocks?.request ? webLocks.request(`dayside-station:${screenId}`, run) : run();
}
