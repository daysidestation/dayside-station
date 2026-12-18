import { createStationKey, exportStationPublicKey, signStation } from './stationKey.js';
import { screenConfigPath } from './screenConfigPrefetch.js';

const path = suffix => `api/v1/device/station/${suffix}`;
const renewalInterval = 4 * 60_000; // The server issues a five-minute session.
const refused = error => [401, 403].includes(error?.status);

// A redirect must never forward the claim or proof to another origin.
export async function stationApi(route, body, method = 'GET') {
  const response = await fetch('/' + route, {
    method, mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw Object.assign(new Error('Station request refused'), { status: response.status });
  return response.status === 204 ? null : response.json();
}

async function establishSession(api, storage, record) {
  const started = Date.now();
  const challenge = await api(path('challenge'), { credentialId: record.credentialId }, 'POST');
  if (!challenge?.challenge) throw new Error('Challenge refused');
  const signature = await signStation(record.privateKey, challenge.challenge);
  await api(path('browser-session'), { challenge: challenge.challenge, signature }, 'POST');
  await storage.put({ ...record, renewAfter: started + renewalInterval });
}

function underLock(webLocks, screenId, run) {
  return webLocks?.request ? webLocks.request(`dayside-station:${screenId}`, run) : run();
}

export async function pairStation({ claim, screenId, api = stationApi, storage, webLocks = globalThis.navigator?.locks }) {
  if (!claim?.trim() || !screenId || !storage) throw new TypeError('Pairing inputs are incomplete');
  return underLock(webLocks, screenId, async () => {
    const key = await createStationKey();
    await storage.put({ ...key, screenId });
    const stored = await storage.get(screenId);
    if (!stored?.privateKey || stored.privateKey.extractable || !stored.publicKey) {
      await storage.delete(screenId);
      throw new Error('Browser key storage is unavailable');
    }
    try {
      const publicKey = await exportStationPublicKey(stored.publicKey);
      const enrolled = await api(path('redeem'), { claim: claim.trim(), publicKey }, 'POST');
      if (!enrolled?.credentialId || (enrolled.householdId && enrolled.householdId !== storage.householdId)
          || (enrolled.id && enrolled.id !== screenId)) throw new Error('Enrollment scope mismatch');
      const record = { ...stored, credentialId: enrolled.credentialId };
      await storage.put(record);
      await establishSession(api, storage, record);
      return { credentialId: enrolled.credentialId };
    } catch (error) {
      if (refused(error)) await storage.delete(screenId);
      throw error;
    }
  });
}

export async function refreshStation({ screenId, api = stationApi, storage, webLocks = globalThis.navigator?.locks }) {
  return underLock(webLocks, screenId, async () => {
    const stored = await storage.get(screenId);
    if (!stored?.credentialId || !stored?.privateKey || stored.privateKey.extractable) return false;
    try {
      // The shared timestamp only schedules renewal. Only the server can say the cookie is current.
      try {
        await api(screenConfigPath(screenId));
        if (Date.now() < stored.renewAfter) return true;
      } catch (error) {
        if (error.status !== 401) throw error;
      }
      await establishSession(api, storage, stored);
      return true;
    } catch (error) {
      if (refused(error)) await storage.delete(screenId);
      return false;
    }
  });
}
