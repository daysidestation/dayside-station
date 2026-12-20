import { generateKeyPairSync, sign } from 'node:crypto';
import { EventBusBiometricGateway } from '../../../../__app_modules/wellness/fitness/server/adapters/EventBusBiometricGateway.mjs';
import { it, expect, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { GateExceptions } from '../../../../__capabilities/state-gates/server/application/GateExceptions.mjs';
import { BiometricArcadeGameAuthorization } from '../../../../__app_modules/games/arcade/server/adapters/BiometricArcadeGameAuthorization.mjs';

it('Issue temporary exceptions', async () => {
  let time = 1;
  const info = vi.fn();
  const exceptions = new GateExceptions({ now: () => time, logger: { info },
    authorizeIssuer: ({ issuer, gateHouseholdId }, issue) => issuer === gateHouseholdId ? issue() : null });
  const catalog = new ActionCatalog([{ id: 'play', scope: 'system', callerKinds: ['anonymous'],
    surfaces: ['room'], proof: ['open'], checks: ['state', 'content'] }]);
  let player = 'child';
  let content = () => ({ effect: 'allow', reason: 'suitable' });
  const state = exceptions.evaluator(() => ({ dependentId: player, hostId: 'host',
    closedGates: ['home', 'host'].map(gateHouseholdId => ({ gateHouseholdId, gateId: 'hours' })) }));
  const service = new AccessService({ audit: () => 'fixture-receipt', catalog, clock: () => time, domains: { state, content: { check: () => content() } },
    policies: { read: () => ({ revision: 1, grants: [] }) } });
  const write = vi.fn();
  const run = async operationId => {
    const before = write.mock.calls.length;
    await service.runAuthorized({ ctx: { actor: { kind: 'anonymous', id: 'guest' }, surface: 'room' },
      action: 'play', operationId, resource: { type: 'game', id: 'game', householdId: null } }, write)
      .catch(error => expect(error.accessDecision.effect).toBe('deny'));
    return write.mock.calls.length - before;
  };
  const grant = (gateHouseholdId, issuer = gateHouseholdId) => exceptions.issueException({
    gateHouseholdId, issuer, dependentId: 'child', hostId: 'host', action: 'play', gateId: 'hours',
    expiresAt: time + 10, reason: 'holiday', operationId: 'pending' });
  await expect(grant('host', 'home')).rejects.toThrow();
  await grant('home');
  const missing = await run('pending');
  await grant('host');
  time = 11;
  const expired = await run('pending');
  await grant('home');
  const host = await grant('host');
  player = 'other';
  const wrong = await run('pending');
  player = 'child';
  expect(await run('different')).toBe(0);
  content = () => ({ effect: 'deny', reason: 'unsuitable' });
  expect(await run('pending')).toBe(0);
  content = () => {
    exceptions.revoke(host, 'host');
    return { effect: 'allow', reason: 'suitable' };
  };
  expect(await run('pending')).toBe(0);
  await grant('host');
  const approved = await run('pending');
  expect([expired, wrong, missing, approved]).toEqual([0, 0, 0, 1]);
  expect(await run('pending')).toBe(0);
  expect(info.mock.calls.map(([event]) => event)).toEqual(expect.arrayContaining(
    ['issue', 'use', 'expire', 'revoke'].map(name => 'state-gates.exception.' + name)));
});

it('checks a fresh signed reader result and the enrolled candidate before issuing', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const wrongKey = generateKeyPairSync('ed25519').privateKey;
  let deliver;
  let reply;
  const bus = { onClientMessage: handler => { deliver = handler; }, broadcast: (_, request) => {
    deliver('socket', { topic: 'fitness.unlock.result', requestId: request.requestId, ...reply(request) });
  } };
  const gateway = new EventBusBiometricGateway({ eventBus: bus });
  const reader = new BiometricArcadeGameAuthorization({ biometricGateway: gateway,
    readerFor: () => ({ publicKey, candidates: [{ uuid: 'enrolled', username: 'adult' }] }) });
  const issue = vi.fn(input => input);
  const input = { dependentId: 'child', operationId: 'pending', candidates: ['untrusted'] };
  const run = () => reader.approveException(input, issue);
  const signed = (request, key = privateKey, uuid = 'enrolled') => ({
    matched: true, userId: 'adult', uuid,
    signature: sign(null, Buffer.from(JSON.stringify(['arcade.exception.v1', request.challenge,
      request.requestId, request.candidateUuids, uuid, 'adult'])), key).toString('base64'),
  });
  reply = () => ({ matched: true, userId: 'adult' });
  expect(await run()).toBeNull();
  reply = request => signed(request, wrongKey);
  expect(await run()).toBeNull();
  reply = request => signed(request, privateKey, 'unknown');
  expect(await run()).toBeNull();
  let saved;
  reply = request => (saved = signed(request));
  expect(await run()).toMatchObject({ dependentId: 'child', issuer: 'adult' });
  reply = () => ({ ...saved });
  expect(await run()).toBeNull();
  expect(issue).toHaveBeenCalledTimes(1);
});

it('requires a live IAM grant and a guardian of the named dependent', async () => {
  const { createGateIssuerAuthorizer } = await import('#composition/modules/stateGates.mjs');
  const catalog = new ActionCatalog();
  const membership = { accountId: 'account', personId: 'adult', ageClass: 'adult', householdId: 'home',
    active: true, revision: 1, roles: ['guardian.child'] };
  const grants = [];
  const accessService = new AccessService({ catalog, clock: () => 10, memberships: { forAccount: () => membership },
    policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } });
  const authorizeIssuer = createGateIssuerAuthorizer({ catalog, accessService,
    sessionStore: { resolve: () => ({ credentialRevision: 1 }) }, tokenOptions: { credentialRevision: () => 1 } });
  const exceptions = new GateExceptions({ now: () => 10, authorizeIssuer, logger: {} });
  const request = { issuer: 'adult', dependentId: 'child', hostId: 'home', gateId: 'hours',
    action: 'play', expiresAt: 20, reason: 'holiday', ctx: { householdId: 'home',
      actor: { kind: 'account', id: 'account' }, surface: 'browser', evidence: [{ kind: 'session', ref: 'sid', expiresAt: 30 }] } };
  await expect(exceptions.issueException(request)).rejects.toThrow();
  grants.push({ action: 'state-gates.exception.issue', scope: 'household', effect: 'allow',
    grantee: { kind: 'person', id: 'adult' } });
  await expect(exceptions.issueException({ ...request, dependentId: 'other' })).rejects.toThrow();
  await expect(exceptions.issueException(request)).resolves.toEqual(expect.any(String));
  exceptions.dispose();
});

it('keeps personal meal tracking operational without State Gates or a device', async () => {
  const catalog = new ActionCatalog([{ id: 'meal.track', scope: 'person', relationship: 'subject',
    callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }]);
  const person = { accountId: 'account', personId: 'adult', ageClass: 'adult', householdId: 'home',
    active: true, revision: 1, roles: ['member'] };
  const service = new AccessService({ catalog, clock: () => 1,
    memberships: { forAccount: () => person, member: () => person },
    policies: { read: () => ({ revision: 1, grants: [{ action: 'meal.track', scope: 'self',
      effect: 'allow', grantee: { kind: 'person', id: 'adult' } }] }) } });
  const write = vi.fn();
  await service.runAuthorized({ action: 'meal.track',
    ctx: { householdId: 'home', actor: { kind: 'account', id: 'account' }, surface: 'browser',
      evidence: [{ kind: 'session', ref: 'sid', expiresAt: 5 }] },
    resource: { type: 'meal', id: 'lunch', ownerId: 'adult', householdId: 'home' } }, write);
  expect(write).toHaveBeenCalledOnce();
});
