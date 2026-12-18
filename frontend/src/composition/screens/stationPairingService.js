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
    // The public household and credential identifiers precede the version and secret in a dlsc1 claim.
    // They locate the recovery challenge. Only the server authenticates the claim and scopes it to this screen.
    const fields = claim.trim().split('~');
    const [prefix, householdId, credentialId] = fields;
    if (fields.length !== 5 || prefix !== 'dlsc1' || householdId !== storage.householdId
        || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(credentialId)) throw new Error('Invalid station claim');

    let stored = await storage.getCandidate();
    if (stored?.credentialId) {
      // Retrying after a lost response must first try the persisted key, including when the claim is already spent.
      try {
        await storage.activateCandidate(await establishSession(api, stored));
        if (stored.credentialId === credentialId) return { credentialId };
        stored = null;
      } catch (error) {
        if (error.status !== 401) throw error;
      }
    }
    if (!stored || stored.credentialId !== credentialId) {
      await storage.putCandidate({ ...await createStationKey(), screenId, credentialId });
      stored = await storage.getCandidate();
    }
    if (!stored?.privateKey || stored.privateKey.extractable || !stored.publicKey
        || stored.credentialId !== credentialId || stored.screenId !== screenId) {
      await storage.deleteCandidate();
      throw new Error('Browser key storage is unavailable');
    }
    const publicKey = await exportStationPublicKey(stored.publicKey);
    try {
      const enrolled = await api(path('redeem'), { claim: claim.trim(), publicKey, screenId }, 'POST');
      if (enrolled?.credentialId !== credentialId || enrolled.householdId !== householdId || enrolled.id !== screenId) {
        throw new Error('Enrollment scope mismatch');
      }
      await storage.activateCandidate(await establishSession(api, stored));
      return { credentialId };
    } catch (error) {
      // Transport or storage failure can follow a committed redemption. Keep its recovery key.
      if (error.status === 401) await storage.deleteCandidate();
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
