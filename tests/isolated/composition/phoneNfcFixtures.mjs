import { generateKeyPairSync, sign } from 'node:crypto';
import { YamlTriggerConfigRepository } from '../../../__capabilities/device-dispatch/server/adapters/YamlTriggerConfigRepository.mjs';
import { DeviceKey } from '../../../__capabilities/device-trust/server/domain/DeviceKey.mjs';
import { buildProofStatement, decisionDigest } from '../../../__capabilities/device-trust/server/domain/ProofStatement.mjs';

export const NOW = Date.parse('2026-12-16T18:00:00Z');
const SECRET = 'phone-location-secret';

const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const spki = (p) => p.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
export const bioKey = new DeviceKey({
  deviceId: 'phone', keyId: 'bio-1', purpose: 'biometric', publicKeySpki: spki(pair), status: 'active',
  attestation: { securityLevel: 'StrongBox', verifiedBoot: 'Verified', packageName: 'p', signerDigest: 'd', userAuth: 'biometric-per-use' },
  enrolledAt: '2026-12-08T17:00:00.000Z', confirmedAt: '2026-12-08T17:01:00.000Z', confirmedBy: 'user_1',
});

// The invented household behind the documented NFC reply examples.
export function sampleNfcHousehold() {
  const used = { eventId: 'sample-event', reader: 'desk', kind: 'unmapped', outcome: 'previewed', atMs: 1767000000000 };
  return {
    userService: { getHouseholdRoster: () => [{ id: 'sample-person', name: 'Alex Example' }] },
    triggerConfig: { nfc: { locations: { desk: { learner_action: 'agenda' } } } },
    nfcUsage: { usageFor: () => ({ lastUsedAtMs: used.atMs, lastReader: used.reader, events: [{ ...used }] }) },
    targetAllowed: () => true,
    ambienceOptions: async () => [{ id: 'sample-room', label: 'Sample room',
      levels: [{ id: 'ambient', themes: [{ id: 'sample-theme', label: 'Sample theme' }] }] }],
    describeContent: async () => ({ title: 'Sample song', credit: 'Sample artist', thumb: '/api/v1/static/img/sample-song' }),
  };
}

export function build({ admin = { nfc_admin: true }, files } = {}) {
  const disk = {
    'triggers/sources': {
      phone: { modality: 'nfc', target: 'livingroom-tv', action: 'play', auth_token: SECRET },
      livingroom: { modality: 'nfc', target: 'livingroom-tv', action: 'play' },
    },
    'triggers/responses': {}, 'triggers/endpoints': {}, 'triggers/nfc.observed': {},
    'triggers/bindings/nfc/books': { '04aa': { note: 'Dumbo', plex: 620669 } },
    'triggers/bindings/nfc/stickers': { '04bb': { note: 'Front door', action: 'scene', scene: 'lock-up' } },
    'triggers/bindings/nfc/unsorted': { '04cc': { scanned_at: '2026-12-15 09:00:00' } },
    ...(files ?? {}),
  };
  const dirFiles = Object.keys(disk).filter((k) => k.startsWith('triggers/bindings/nfc/')).map((k) => `${k.split('/').pop()}.yml`);
  const observed = [];
  const repo = new YamlTriggerConfigRepository({
    saveFile: (p, d) => { disk[p] = JSON.parse(JSON.stringify(d)); },
    observedStore: { has: id => observed.some(([uid]) => id === uid), uids: () => observed.map(([uid]) => uid), record: async (uid, at) => { observed.push([uid, at]); } },
  });
  const registry = repo.loadRegistry({
    loadFile: (p) => disk[p],
    listDir: (p) => (p === 'triggers/bindings/nfc' ? dirFiles : []),
  });
  return { repo, registry, disk, observed };
}

export function signedAdminProof(subject, challenge, { context = 'nfc:admin', now = NOW } = {}) {
  const signedAt = new Date(now).toISOString();
  const text = buildProofStatement({ deviceId: 'phone', keyId: 'bio-1', context, subject, digest: decisionDigest(null), nonce: challenge.nonce, signedAt });
  return { keyId: 'bio-1', nonceId: challenge.id, signedAt, signature: sign('sha256', Buffer.from(text, 'utf8'), { key: pair.privateKey, dsaEncoding: 'der' }).toString('base64url') };
}
