import { createStationKey, exportStationPublicKey, signStation } from './stationKey.js';

const path = suffix => `api/v1/device/station/${suffix}`;
const renewalInterval = 4 * 60_000; // The server issues a five-minute session.

// A redirect must never forward the claim or proof to another origin.
export async function stationApi(route, body, method = 'GET') {
  const response = await fetch('/' + route, {
    method, mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw Object.assign(new Error('Station request refused'), { status: response.status });
  return response.status === 204 ? null : response.json();
}

async function establishSession(api, record) {
  const started = Date.now();
  const challenge = await api(path('challenge'), { credentialId: record.credentialId }, 'POST');
  if (!challenge?.challenge) throw new Error('Challenge refused');
  const signature = await signStation(record.privateKey, challenge.challenge);
  await api(path('browser-session'), { challenge: challenge.challenge, signature }, 'POST');
  return { ...record, renewAfter: started + renewalInterval };
}

function underLock(webLocks, screenId, run) {
  if (!webLocks?.request) {
    throw Object.assign(new Error('Pairing requires browser Web Locks.'), { code: 'LOCKS_UNAVAILABLE' });
  }
  return webLocks.request(`dayside-station:${screenId}`, run);
}

export async function pairStation({ claim, screenId, api = stationApi, storage, webLocks = globalThis.navigator?.locks }) {
  if (!claim?.trim() || !screenId || !storage) throw new TypeError('Pairing inputs are incomplete');
  return underLock(webLocks, screenId, async () => {
    const key = await createStationKey();
    await storage.putCandidate({ ...key, screenId });
    let redeemed = false;
    try {
      const stored = await storage.getCandidate();
      if (!stored?.privateKey || stored.privateKey.extractable || !stored.publicKey) throw new Error('Browser key storage is unavailable');
      const publicKey = await exportStationPublicKey(stored.publicKey);
      const enrolled = await api(path('redeem'), { claim: claim.trim(), publicKey }, 'POST');
      if (!enrolled?.credentialId || enrolled.householdId !== storage.householdId || enrolled.id !== screenId) {
        throw new Error('Enrollment scope mismatch');
      }
      const record = { ...stored, credentialId: enrolled.credentialId };
      await storage.putCandidate(record);
      redeemed = true;
      await storage.activateCandidate(await establishSession(api, record));
      return { credentialId: enrolled.credentialId };
    } catch (error) {
      // Recover a redeemed candidate on restart if the exchange was interrupted.
      if (!redeemed || error.status === 401) await storage.deleteCandidate();
      throw error;
    }
  });
}

export async function refreshStation({ screenId, api = stationApi, storage, webLocks = globalThis.navigator?.locks, onCredentialRefused }) {
  return underLock(webLocks, screenId, async () => {
    const candidate = await storage.getCandidate();
    if (candidate?.credentialId) {
      try {
        await storage.activateCandidate(await establishSession(api, candidate));
        return true;
      } catch (error) {
        if (error.status === 401) await storage.deleteCandidate();
      }
    }
    const stored = await storage.get();
    if (!stored?.credentialId || !stored.privateKey || stored.privateKey.extractable) return false;
    try {
      await api(path('browser-status'), { credentialId: stored.credentialId, screenId }, 'POST');
      if (Date.now() < stored.renewAfter) return true;
    } catch (error) {
      if (error.status !== 401) return false;
    }
    try {
      await storage.put(await establishSession(api, stored));
      return true;
    } catch (error) {
      // Only rejection of this key's proof retires it. A missing cookie can be renewed.
      if (error.status === 401) {
        await storage.delete();
        onCredentialRefused?.();
      }
      return false;
    }
  });
}
