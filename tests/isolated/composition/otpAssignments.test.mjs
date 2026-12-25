import { expect, it, onTestFinished } from 'vitest';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ConfigService } from '#system/config/ConfigService.mjs';
import { SecretsHandler } from '#system/secrets/SecretsHandler.mjs';
import { YamlSecretsProvider } from '#adapters/secrets/YamlSecretsProvider.mjs';
import { InfisicalOverlaySecretsProvider } from '#adapters/secrets/InfisicalOverlaySecretsProvider.mjs';
import { createPhoneOtpEnrollment, householdOtpLoaders } from '#composition/modules/stateGates.mjs';
import { createDeviceTrustModule } from '../../../__capabilities/device-trust/server/public.mjs';
import { MemoryKeyStore } from '../../../__capabilities/device-trust/server/application/usecases/fixtures/testPorts.mjs';
import { ApproverUnlocks } from '../../../__capabilities/state-gates/server/application/usecases/ApproverUnlocks.mjs';
import { base32Bytes, totpCode, TotpApproverCodeVerifier } from '../../../__capabilities/state-gates/server/adapters/parent-code/TotpApproverCodeVerifier.mjs';
import { NOW, bioKey, signedAdminProof } from './phoneNfcFixtures.mjs';

const user = id => ({ type: 'user', id });
const role = id => ({ type: 'role', id });
const step = Math.floor(NOW / 30000);
const card = { id: randomUUID(), kind: 'card', enabled: true, enrollmentStep: step - 3, secret: 'A'.repeat(32) };
const shared = { ...card, id: 'shared', owner: role('coach'), secret: 'B'.repeat(32) };
const app = { ...shared, kind: 'app', id: 'app', secret: 'C'.repeat(32) };
const legacy = { secret: 'D'.repeat(32) };
const code = item => totpCode(base32Bytes(item.secret), step);
const op = 'assign';
const context = 'otp:assign';

async function setup(mappings = null) {
  const root = mkdtempSync(join(tmpdir(), 'card-assignment-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const profiles = Object.fromEntries(['user_1', 'p1', 'p2', 'kid', 'disabled', 'foreign'].map(id =>
    [id, { household_id: id === 'foreign' ? 'other' : 'home', active: id !== 'disabled' }]));
  const household = { users: Object.keys(profiles), devices: { devices: {
    phone: { owner: 'user_1', otp_admin: true, content_control: { provider: 'phone-inbox' } },
  } } };
  const make = async () => {
    const inner = new YamlSecretsProvider(root);
    const provider = mappings ? new InfisicalOverlaySecretsProvider({
      inner, mappings, householdId: 'home', client: { getSecretValue: async () => '{"version":1,"cards":[]}' },
    }) : inner;
    await provider.initialize();
    return new ConfigService({ users: profiles, households: { home: household } }, new SecretsHandler(provider));
  };
  const config = await make();
  config.setUserAuth('otp', { credentials: [card] }, 'p1');
  config.setHouseholdAuth('otp', { credentials: [shared, app, { kind: 'card', owner: role('coach'), enabled: true, id: 'manual', secret: 'F'.repeat(32) }] }, 'home');
  config.setHouseholdAuth('dayside-android', { placeholders: { tablet_totp_secret: legacy.secret } }, 'home');
  config.setHouseholdAuth('otp-policy', { requiredRole: 'coach', roles: { coach: { profileRoles: ['coach'] } } }, 'home');
  const keys = new MemoryKeyStore([bioKey]);
  const deviceProofs = createDeviceTrustModule({ ownerOf: () => 'user_1', checkDeviceToken: () => true,
    now: () => NOW, adapters: { keys }, logger: { info() {}, warn() {} } });
  const service = createPhoneOtpEnrollment({ configService: config, householdId: 'home', deviceProofs, now: () => NOW,
    getProfile: id => profiles[id] });
  const send = (body, partition = 'bound') => service.handle({ deviceId: 'phone', body,
    authorize: (_, run) => run({ partition }) });
  const list = () => send({ op: 'assignments' });
  const select = async id => (await list()).body.cards.find(item => item.id === id);
  async function signed(id, owners) {
    const { revision } = await select(id);
    const body = { op, requestId: randomUUID(), cardId: id, owners, revision };
    const challenge = await send(body);
    const digest = createHash('sha256').update(JSON.stringify([id, revision, owners.map(o => [o.type, o.id])])).digest('base64url');
    const subject = 'assign:' + body.requestId + ':' + digest;
    expect(challenge).toMatchObject({ status: 428, body: { context, subject } });
    return { ...body, proof: signedAdminProof(subject, challenge.body.challenge, { context }) };
  }
  const verify = async (item, source = config) => new TotpApproverCodeVerifier(householdOtpLoaders(source))
    .verify('home', code(item), [step], 'parent');
  const gate = (members = ['p1', 'p2', 'user_1']) => {
    const logs = [];
    const gates = new ApproverUnlocks({ now: () => NOW, observe: async () => {},
      logger: { info: (event, fields) => logs.push({ event, fields }) },
      directory: { memberIds: () => household.users },
      resolveCodePolicy: () => ({ requiredRole: 'coach', legacyRole: 'parent', members: new Set(members) }),
      verifier: new TotpApproverCodeVerifier(householdOtpLoaders(config)) });
    return { logs, unlock: subjectId => gates.verify('home', { deviceId: 'piano', areas: ['curfew'], subjectId, code: code(card) }) };
  };
  return { config, profiles, make, root, gate, verify, keys, send, list, select, signed };
}

it.each([null, {}])('assigns both verified sources with real signatures, preserving seeds and app credentials (overlay %j)', async mappings => {
  const { root, make, list, send, signed, verify, select, gate } = await setup(mappings);
  const raw = () => ['users/p1/auth/otp.yml', 'household-home/auth/otp.yml'].map(path => readFileSync(join(root, path), 'utf8'));
  const before = raw();
  const result = await list();
  expect(result.status).toBe(200);
  expect(result.body.owners).toEqual([user('user_1'), user('p1'), user('p2'), user('kid'), role('coach')]);
  expect(result.body.cards).toEqual([shared, card].map(item => ({
    id: item.id, owners: [item.owner ?? user('p1')], revision: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
  })));
  const owners = [user('p1'), user('p2')];
  const proof = await signed(card.id, owners);
  expect((await send(proof, 'rotated')).status).toBe(403);
  expect((await send({ ...proof, owners: [role('coach')] })).status).toBe(403);
  expect(await send(proof)).toEqual({ status: 200, body: { ok: true } });
  expect((await send(proof)).status).toBeGreaterThanOrEqual(400);
  expect((await select(card.id)).owners).toEqual(owners);
  const { unlock, logs } = gate();
  expect((await unlock('user_1')).ok).toBe(false);
  expect((await unlock('p1')).ok).toBe(true);
  expect((await unlock('p2')).reason).toBe('used');
  expect(logs.find(row => row.event.endsWith('.opened')).fields).not.toHaveProperty('actorId');
  expect((await gate(['p1']).unlock('p1')).ok).toBe(false);
  expect((await send(await signed(shared.id, [user('kid')]))).status).toBe(200);
  expect((await send(await signed(card.id, [role('coach')]))).status).toBe(200);
  const loaded = await make();
  expect((await verify(shared, loaded)).owner).toEqual(user('kid'));
  expect((await verify(card, loaded)).owner).toEqual(role('coach'));
  expect((await verify(app, loaded)).owner).toEqual(role('coach'));
  expect((await verify(legacy, loaded)).owner).toEqual(role('parent'));
  expect(JSON.stringify(raw()) === JSON.stringify(before)).toBe(true);
  const metadata = readFileSync(join(root, 'household-home/auth/otp-assignments.yml'), 'utf8');
  for (const item of [card, shared, app, legacy]) {
    expect(metadata.includes(item.secret) || JSON.stringify(result.body).includes(item.secret)).toBe(false);
  }
  if (mappings) expect((await send({ op: 'options' })).status).toBe(503);
});

it('prevents shared child plus adult authorization, rejects foreign, inactive, duplicate or mixed assignments', async () => {
  const { send, select, signed, gate, profiles } = await setup();
  const { revision } = await select(card.id);
  for (const owners of [[], [role('parent')], [user('foreign')], [user('disabled')], [user('p1'), user('p1')],
    [user('p1'), role('coach')], [role('coach'), role('coach')]]) {
    expect((await send({ op, requestId: randomUUID(), owners, revision, cardId: card.id })).status).toBeGreaterThanOrEqual(400);
  }
  const signedChange = await signed(card.id, [user('p1'), user('kid')]);
  expect((await send(signedChange)).status).toBe(200);
  for (const subject of ['p1', 'kid', 'user_1']) expect((await gate().unlock(subject)).ok).toBe(false);
  const change = await signed(card.id, [user('p2')]);
  profiles.p2.household_id = 'other';
  expect((await send(change)).status).toBeGreaterThanOrEqual(400);
});

it('conflicts on stale revisions, rotated seeds and reused ids in another source', async () => {
  const { config, send, select, signed, verify } = await setup();
  const stale = await signed(card.id, [user('p1')]);
  expect((await send(await signed(card.id, [role('coach')]))).status).toBe(200);
  expect((await send(stale)).status).toBe(409);
  const old = await signed(card.id, [user('p2')]);
  const rotated = { ...card, secret: 'G'.repeat(32) };
  config.setUserAuth('otp', { credentials: [rotated] }, 'p1');
  expect((await send(old)).status).toBe(409);
  expect(await verify(rotated)).toBeNull();
  expect((await select(card.id)).owners).toEqual([]);
  config.setUserAuth('otp', { credentials: [] }, 'p1');
  config.setUserAuth('otp', { credentials: [card] }, 'p2');
  expect(await verify(card)).toBeNull();
  config.setUserAuth('otp', { credentials: [rotated] }, 'p1');
  expect((await send({ op: 'assignments' })).status).toBe(503);
});

it('refuses mapped overlay metadata and revocation before commit', async () => {
  const mapped = await setup({ 'otp-assignments': { secret: 'mock' } });
  expect((await mapped.list()).status).toBe(503);
  const { send, signed, keys } = await setup();
  const request = await signed(card.id, [role('coach')]);
  await keys.saveAll([bioKey.revoke({ by: 'user_1', at: new Date(NOW).toISOString() })]);
  expect((await send(request)).status).toBe(403);
});

it('keeps app verification available when malformed assignment metadata blocks cards', async () => {
  const { config, verify, list } = await setup();
  config.setHouseholdAuth('otp-assignments', { version: 1, cards: [{}] }, 'home');
  expect((await list()).status).toBe(503);
  expect(await verify(card)).toBeNull();
  expect((await verify(app)).owner).toEqual(role('coach'));
});

it('requires a new proof after a bad signature and never accepts a tag UID', async () => {
  const { send, signed, select } = await setup();
  const request = await signed(card.id, [user('p2')]);
  expect((await send({ ...request, uid: '000000' })).status).toBe(400);
  expect((await send({ ...request, proof: { ...request.proof, signature: 'A'.repeat(96) } })).status).toBe(403);
  expect((await send(request)).status).toBe(403);
  expect((await select(card.id)).owners).toEqual([user('p1')]);
});
