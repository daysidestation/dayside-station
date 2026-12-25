import { it, expect, onTestFinished, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import fs, { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SecretsHandler } from '#system/secrets/SecretsHandler.mjs';
import { ConfigService } from '#system/config/ConfigService.mjs';
import { EncryptedYamlSecretsProvider } from '#adapters/secrets/EncryptedYamlSecretsProvider.mjs';
import { YamlSecretsProvider } from '#adapters/secrets/YamlSecretsProvider.mjs';
import { createPhoneOtpEnrollment, householdOtpLoaders } from '#composition/modules/stateGates.mjs';
import { createDeviceTrustModule } from '../../../__capabilities/device-trust/server/public.mjs';
import { MemoryKeyStore } from '../../../__capabilities/device-trust/server/application/usecases/fixtures/testPorts.mjs';
import { ApproverUnlocks } from '../../../__capabilities/state-gates/server/application/usecases/ApproverUnlocks.mjs';
import { base32Bytes, totpCode, TotpApproverCodeVerifier } from '../../../__capabilities/state-gates/server/adapters/parent-code/TotpApproverCodeVerifier.mjs';
import { NOW, bioKey, signedAdminProof } from './phoneNfcFixtures.mjs';

const owner = { type: 'role', id: 'coach' };
const policy = { requiredRole: 'coach', roles: { coach: { profileRoles: ['coach'] } } };
const context = 'otp:enroll';
const device = { otp_admin: true, owner: 'user_1', content_control: { provider: 'phone-inbox' } };
const original = { credentials: [{ id: 'existing', enabled: false, kind: 'app', owner }], other: 'preserve' };
const cardCode = (issued, now = NOW) => totpCode(base32Bytes(issued.secret), Math.floor(now / 30000));

function setup(realConfig) {
  let now = NOW;
  const entries = { otp: structuredClone(original), 'otp-policy': policy };
  const logs = [];
  const logger = { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) };
  const keys = new MemoryKeyStore([bioKey]);
  const deviceProofs = createDeviceTrustModule({ ownerOf: () => device.owner, checkDeviceToken: () => true,
    now: () => now, adapters: { keys }, logger });
  const configService = realConfig ?? {
    getHouseholdDevices: () => ({ devices: { phone: device } }),
    getHouseholdUsers: () => ['user_1', 'child', 'inactive', 'foreign'],
    getHouseholdAuth: service => entries[service] ?? null,
    canCommitHouseholdAuth: () => true,
    commitHouseholdAuth: (service, expected, next) => {
      if (JSON.stringify(expected) !== JSON.stringify(entries[service])) return false;
      entries[service] = next;
      return true;
    },
  };
  const service = createPhoneOtpEnrollment({ configService, householdId: 'home', deviceProofs, now: () => now,
    getProfile: id => ({ active: id !== 'inactive', householdId: id === 'foreign' ? 'other' : 'home' }) });
  const send = (body, partition = 'bound') => service.handle({ deviceId: 'phone', body,
    authorize: (_, run) => run({ partition }) });
  async function issue() {
    const body = { op: 'issue', requestId: randomUUID(), owner };
    const challenge = await send(body);
    expect(challenge).toMatchObject({ status: 428, body: { context, subject: 'issue:role:coach:' + body.requestId } });
    const proof = signedAdminProof(challenge.body.subject, challenge.body.challenge, { context, now });
    const signed = { ...body, proof };
    const result = await send(signed);
    expect(result.status).toBe(200);
    return { ...result.body, signed };
  }
  return { send, issue, configService, entries, logs, keys, advance: ms => { now += ms; } };
}

it('offers only active roster users and policy roles, rejects implicit, forged and weak authority', async () => {
  const { send, keys, configService } = setup();
  expect((await send({ op: 'options' })).body.owners).toEqual([
    { type: 'user', id: 'user_1' }, { type: 'user', id: 'child' }, owner,
  ]);
  for (const invalid of [undefined, { type: 'user', id: 'foreign' }, { type: 'role', id: 'parent' }]) {
    expect((await send({ op: 'issue', owner: invalid, requestId: randomUUID() })).status).toBeGreaterThanOrEqual(400);
  }
  configService.getHouseholdDevices = () => ({ devices: { phone: { ...device, nfc_admin: true, otp_admin: false } } });
  expect((await send({ op: 'options' })).status).toBe(403);
  configService.getHouseholdDevices = () => ({ devices: { phone: device } });
  await keys.saveAll([bioKey.revoke({ by: device.owner, at: new Date(NOW).toISOString() })]);
  expect((await send({ op: 'issue', owner, requestId: randomUUID() })).status).toBe(403);
});

it('binds a challenge to the signed subject, device and grant partition', async () => {
  const { send, configService } = setup();
  const start = { op: 'issue', owner, requestId: randomUUID() };
  const { body } = await send(start);
  const proof = signedAdminProof(body.subject, body.challenge, { context });
  const signed = { ...start, proof };
  expect((await send({ ...signed, owner: { type: 'user', id: 'child' } })).status).toBe(403);
  expect((await send(signed, 'rotated')).status).toBe(403);
  expect((await send({ ...start, proof: signedAdminProof(body.subject, body.challenge) })).status).toBe(403);
  expect((await send(signed)).status).toBe(403);
  configService.canCommitHouseholdAuth = () => false;
  expect((await send({ ...start, requestId: randomUUID() })).status).toBe(503);
});

it('requires a fresh key and invalidates the previous enrollment when starting over', async () => {
  const { send, issue } = setup();
  const first = await issue();
  const second = await issue();
  expect(first.secret === second.secret).toBe(false);
  expect((await send({ op: 'confirm', enrollmentId: first.enrollmentId, code: cardCode(first) })).status).toBe(410);
  expect((await send({ op: 'cancel', enrollmentId: second.enrollmentId })).status).toBe(200);
});

it.each([{ confirmedBy: null }, { confirmedBy: 'other' }, { userAuth: 'none' }, { status: 'pending' }])(
  'refuses a key without strong owner confirmation (%j)', async change => {
    const { send, keys } = setup();
    keys.list = async () => [{ summary: () => ({ ...bioKey.summary(), ...change }) }];
    expect((await send({ op: 'issue', owner, requestId: randomUUID() })).status).toBe(403);
  },
);

it('issues once, activates once, and persists the spent step across gate restarts', async () => {
  const { send, issue, entries, configService, logs } = setup();
  const issued = await issue();
  expect(issued.secret).toMatch(/^[A-Z2-7]{32}$/);
  expect(issued).toMatchObject({ algorithm: 'SHA1', digits: 6, period: 30, expiresAt: new Date(NOW + 180000).toISOString() });
  expect(entries.otp).toEqual(original);
  expect((await send(issued.signed)).status).toBeGreaterThanOrEqual(400);
  const code = cardCode(issued);
  const confirm = { op: 'confirm', enrollmentId: issued.enrollmentId, code };
  expect((await send(confirm, 'other')).status).toBe(403);
  expect((await send({ ...confirm, owner: { type: 'user', id: 'child' } })).status).toBe(400);
  const answers = await Promise.all([send(confirm), send(confirm)]);
  expect(answers.map(x => x.status)).toEqual([200, 410]);
  expect(answers[0].body).toEqual({ ok: true });
  expect(entries.otp.credentials).toHaveLength(2);
  expect(entries.otp.credentials[0]).toEqual(original.credentials[0]);
  expect(entries.otp.other).toBe('preserve');
  expect(entries.otp.credentials[1]).toMatchObject({ owner, kind: 'card', enabled: true });
  expect(JSON.stringify(logs).includes(issued.secret)).toBe(false);
  let now = NOW;
  const gate = new ApproverUnlocks({ now: () => now, observe: async () => {},
    directory: { memberIds: () => ['child'] },
    resolveCodePolicy: () => ({ requiredRole: 'coach', legacyRole: 'parent', members: new Set() }),
    verifier: new TotpApproverCodeVerifier(householdOtpLoaders(configService)) });
  const verify = value => gate.verify('home', { subjectId: 'child', deviceId: 'piano', areas: ['curfew'], code: value });
  expect((await verify(code)).ok).toBe(false);
  now += 30000;
  expect((await verify(cardCode(issued, now))).ok).toBe(true);
});

it.each(['expiry', 'cancel', 'attempts', 'write', 'policy', 'capacity', 'revocation'])('destroys pending material on %s', async scenario => {
  const { send, issue, entries, advance, configService, keys } = setup();
  const issued = await issue();
  const enrollmentId = issued.enrollmentId;
  const confirm = { op: 'confirm', enrollmentId, code: cardCode(issued) };
  if (scenario === 'expiry') advance(180000);
  if (scenario === 'cancel') expect((await send({ op: 'cancel', enrollmentId })).body).toEqual({ ok: true });
  if (scenario === 'attempts') {
    const codes = [-1, 0, 1].map(n => cardCode(issued, NOW + n * 30000));
    const wrong = ['000000', '000001', '000002', '000003'].find(value => !codes.includes(value));
    for (const attemptsRemaining of [2, 1, 0]) {
      expect(await send({ ...confirm, code: wrong })).toMatchObject({ status: 422, body: { attemptsRemaining } });
    }
  }
  if (scenario === 'write') configService.commitHouseholdAuth = () => { throw new Error(issued.secret); };
  if (scenario === 'policy') entries['otp-policy'] = null;
  if (scenario === 'capacity') entries.otp.credentials = Array.from({ length: 32 }, (_, i) => ({ ...original.credentials[0], id: 'x' + i }));
  if (scenario === 'revocation') await keys.saveAll([bioKey.revoke({ by: device.owner, at: new Date(NOW).toISOString() })]);
  const result = await send(confirm);
  expect(result.status).toBeGreaterThanOrEqual(400);
  expect(JSON.stringify(result).includes(issued.secret)).toBe(false);
  expect(JSON.stringify(entries).includes(issued.secret)).toBe(false);
  expect((await send(confirm)).status).toBe(410);
});

function disposableProvider(encrypted) {
  const root = mkdtempSync(join(tmpdir(), 'otp-enroll-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const env = { K: randomBytes(32).toString('base64') };
  const make = async () => {
    const provider = encrypted ? new EncryptedYamlSecretsProvider(root, { keyConfig: { source: 'env', var: 'K' }, env })
      : new YamlSecretsProvider(root);
    await provider.initialize();
    return new ConfigService({ households: { home: {
      devices: { devices: { phone: device } }, users: ['user_1'],
    } } }, new SecretsHandler(provider));
  };
  return { root, make };
}

it.each([false, true])('commits through a disposable provider and refuses stale writers (encrypted=%s)', async encrypted => {
  const { root, make } = disposableProvider(encrypted);
  const writer = await make();
  const stale = await make();
  expect(writer.canCommitHouseholdAuth()).toBe(true);
  expect(writer.commitHouseholdAuth('otp', null, original, 'default')).toBe(true);
  expect(statSync(join(root, 'household/auth/otp.yml')).mode & 0o777).toBe(0o600);
  expect(stale.commitHouseholdAuth('otp', null, { credentials: [] }, 'default')).toBe(false);
  expect((await make()).getHouseholdAuth('otp', 'default')).toEqual(original);
  expect(new ConfigService({}, new SecretsHandler({ setHouseholdAuth() {} })).canCommitHouseholdAuth()).toBe(false);
});

it.each([
  [false, false], [false, true], [true, false], [true, true],
])('reconciles a failed sync with a fresh provider (encrypted=%s, after rename=%s)', async (encrypted, afterRename) => {
  const { make } = disposableProvider(encrypted);
  const config = await make();
  config.setHouseholdAuth('otp', original, 'home');
  config.setHouseholdAuth('otp-policy', policy, 'home');
  const { issue, send } = setup(config);
  const issued = await issue();
  const confirm = { op: 'confirm', enrollmentId: issued.enrollmentId, code: cardCode(issued) };
  const sync = fs.fsyncSync;
  const stub = vi.spyOn(fs, 'fsyncSync').mockImplementation(fd => {
    if (fs.fstatSync(fd).isDirectory() === afterRename) throw new Error('synthetic sync failure');
    return sync(fd);
  });
  let result;
  try { result = await send(confirm); } finally { stub.mockRestore(); }
  expect(result).toEqual(afterRename
    ? { status: 500, body: { ok: false, code: 'COMMIT_UNCERTAIN' } }
    : { status: 503, body: { ok: false, code: 'UNAVAILABLE' } });
  expect((await send(confirm)).status).toBe(410);
  const step = Math.floor(NOW / 30000);
  for (const service of [config, await make()]) {
    const credentials = service.getHouseholdAuth('otp', 'home').credentials;
    expect(credentials.length).toBe(afterRename ? 2 : 1);
    expect(credentials[0]).toEqual(original.credentials[0]);
    const verifier = new TotpApproverCodeVerifier(householdOtpLoaders(service));
    expect(await verifier.verify('home', confirm.code, [step], 'parent')).toBeNull();
    const next = await verifier.verify('home', cardCode(issued, NOW + 30000), [step + 1], 'parent');
    expect(Boolean(next)).toBe(afterRename);
  }
});
