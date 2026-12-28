// @vitest-environment node
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { DataServiceAuthSessionStore } from '#adapters/auth/DataServiceAuthSessionStore.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { createDeviceOwnerCheck, createPairings } from '#apps/auth/ownedDevice.mjs';
import { sharedScreenGrants } from '#apps/auth/sharedScreen.mjs';

const ctx = { householdId: 'home', actor: { kind: 'account', id: 'pat' } };
let now, devices, lost, registry, other, ownerOf, sessions, saved;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-owned-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  now = 1_800_000_000_000;
  saved = null;
  lost = new Set();
  devices = { laptop: { type: 'browser', owner: 'pat' }, tv: { type: 'shield-tv', owner: 'pat' }, wall: { type: 'browser' }, phone: { type: 'phone', owner: 'pat' } };
  const dataService = { household: { resolvePath: (path, household) => join(root, household, path) },
    system: { readStrictEntry: () => (saved ? { found: true, value: saved } : { found: false }), writeAtomic: (_path, value) => { saved = structuredClone(value); return true; } } };
  const repository = () => new YamlServiceCredentialStore({ dataService, householdIds: () => ['home'] });
  const secrets = new NodeServiceCredentialSecrets();
  const make = () => new ServiceCredentialRegistry({ repository: repository(), secrets, now: () => now, runManagementAuthorized: (_request, effect) => effect() });
  // The pairing command runs in a process of its own and shares only the files.
  [registry, other] = [make(), make()];
  const pairings = createPairings({ repository: repository(), secrets });
  ownerOf = createDeviceOwnerCheck({ device: id => devices[id], householdId: () => 'home', isLost: id => lost.has(id), pairings,
    tokenAccepted: (id, token) => id === 'phone' && token === 'phone-token', verifyStation: (...args) => registry.verifyStation(...args) });
  sessions = new DataServiceAuthSessionStore({ dataService, logger: {}, clock: () => now, deviceLost: id => lost.has(id),
    deviceOwner: id => devices[id]?.owner ?? null, pairingHolds: pairings.holds });
});

async function pair(id) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { credentialId } = await other.enrollStation({ ctx, householdId: 'home', id, grants: sharedScreenGrants(id, [{ id: 'media', act: true }]),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') });
  const { challenge } = await registry.stationChallenge({ householdId: 'home', credentialId });
  const { credential } = await registry.stationSession({ householdId: 'home', challenge, signature: sign('sha256', Buffer.from(challenge), privateKey).toString('base64') });
  return { credentialId, token: credential };
}
const signIn = async (deviceId, token) => {
  const held = await ownerOf({ deviceId, token, householdId: 'home' });
  return held && sessions.create({ username: held.owner, deviceId, pairing: held.pairing }).id;
};

it('signs a paired computer in as the person it belongs to', async () => {
  const { token } = await pair('laptop');
  expect(await ownerOf({ deviceId: 'laptop', token, householdId: 'home' })).toMatchObject({ owner: 'pat' });
  expect(sessions.isActive(await signIn('laptop', token))).toBe(true);
  expect(await ownerOf({ deviceId: 'laptop', token, householdId: 'elsewhere' })).toBeNull();
  expect(await ownerOf({ deviceId: 'phone', token: 'phone-token' })).toEqual({ owner: 'pat', pairing: null });
});

it('signs nobody in on a shared screen, whatever its row says, nor under another name', async () => {
  const [tv, wall, laptop] = [await pair('tv'), await pair('wall'), await pair('laptop')];
  for (const [deviceId, token] of [['tv', tv.token], ['wall', wall.token], ['laptop', tv.token], ['laptop', wall.token],
    ['tv', laptop.token], ['phone', laptop.token], ['nobody', laptop.token], ['laptop', 'dss1~made-up'], ['laptop', 'phone-token']]) {
    expect([deviceId, await ownerOf({ deviceId, token, householdId: 'home' })]).toEqual([deviceId, null]);
  }
  now += 301_000;
  expect(await ownerOf({ deviceId: 'laptop', token: laptop.token, householdId: 'home' })).toBeNull();
});

it.each([
  ['the pairing is removed', async ({ credentialId }) => { await other.revoke({ ctx, householdId: 'home', credentialId, expectedVersion: 1 }); }],
  ['another installation takes its place', async () => { await pair('laptop'); }],
  ['it is marked lost', async () => { lost.add('laptop'); }],
  ['its owner is taken away', async () => { delete devices.laptop.owner; }],
  ['somebody else owns it', async () => { devices.laptop.owner = 'sam'; }],
])('ends the person\'s sessions when %s', async (_name, change) => {
  const paired = await pair('laptop');
  const [mine, elsewhere] = [await signIn('laptop', paired.token), sessions.create({ username: 'pat' }).id];
  await change(paired);
  expect([mine, elsewhere].map(id => sessions.isActive(id))).toEqual([false, true]);
});

it('keeps them when an administrator changes what the screen may show', async () => {
  const { token } = await pair('laptop'), mine = await signIn('laptop', token);
  await other.changeStation({ ctx, householdId: 'home', id: 'laptop', expectedVersion: 1, grants: sharedScreenGrants('laptop', [{ id: 'home', act: false }]) });
  expect(sessions.isActive(mine)).toBe(true);
});
