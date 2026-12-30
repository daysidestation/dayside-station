import { TriggerDispatchService } from '../../../../__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs';
import express from 'express';
import request from 'supertest';
import { createAdminDeviceRemoteRouter } from '../../../../__backend/src/4_api/v1/routers/admin/device-remote.mjs';
import { it, expect, vi } from 'vitest';
import { createVerifiedDispatch, installedDispatch } from '../../../../__backend/src/5_composition/access/verifiedDispatch.mjs';
import { FitnessWebhookService } from '../../../../__app_modules/wellness/fitness/server/application/services/FitnessWebhookService.mjs';

it('advertises only service credentials for the provider callback and keeps device triggers', () => {
  const registerAction = vi.fn();
  installedDispatch({ runtime: { catalog: { registerAction }, accessService: { runAuthorized: vi.fn() } }, householdId: 'home' });
  expect(registerAction).toHaveBeenCalledWith(expect.objectContaining({
    id: 'fitness.webhook', callerKinds: ['service'], proof: ['service'],
  }));
  expect(registerAction).toHaveBeenCalledWith(expect.objectContaining({
    id: 'trigger.fire', callerKinds: ['device', 'service'], proof: ['device', 'service'],
  }));
});

it('Constrain callbacks and device dispatch', async () => {
  const registration = { enabled: true, provider: 'test', ownerId: '42', subscriptionId: '7' };
  const dispatchVerified = createVerifiedDispatch({
    householdId: 'home', enrollment: () => registration,
    runAuthorized: async ({ revalidate }, effect) => (await revalidate()) && effect(),
  });
  const sender = { verifyWorkload: async (_, target) => target.id === 'other' ? null :
    { householdId: 'home', id: 'bridge', kind: 'service', credentialId: 'one', version: 1 } };
  const actuator = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true });
  const request = { sender, operation: 'trigger.fire', target: { type: 'reader', id: 'desk', householdId: 'home' }, eventId: 'tap' };
  for (const patch of [{ id: 'other' }, { householdId: 'away' }]) {
    expect(await dispatchVerified({ ...request, target: { ...request.target, ...patch } }, actuator)).toMatchObject({ ok: false });
  }
  await expect(dispatchVerified(request, actuator)).rejects.toThrow('offline');
  await Promise.all([dispatchVerified(request, actuator), dispatchVerified(request, actuator)]);
  expect(actuator).toHaveBeenCalledTimes(2);
  const device = { verifyWorkload: async () => ({ householdId: 'home', id: 'bridge', kind: 'device', credentialId: 'one', version: 1 }) };
  await dispatchVerified({ ...request, sender: device, eventId: 'device-tap' }, actuator);
  expect(actuator).toHaveBeenCalledTimes(3);
  const handleEvent = vi.fn();
  const service = new FitnessWebhookService({ householdId: 'home', logger: {}, enrichmentService: { handleEvent },
    providerWebhookAdapters: { test: { identify: () => 'event', parseEvent: x => x, shouldEnrich: () => true } } });
  const payload = { ownerId: '42', subscriptionId: '7', objectId: '1', objectType: 'activity', aspectType: 'create', eventTime: 1 };
  const send = (patch, source = sender) => service.event({ payload: { ...payload, ...patch }, sender: { ...source, dispatchVerified } });
  await send({}, device);
  expect(handleEvent).not.toHaveBeenCalled();
  await send({ ownerId: '43' });
  registration.enabled = false;
  await send({});
  const foreignWrites = handleEvent.mock.calls.length;
  registration.enabled = true;
  await send({});
  const validEffects = handleEvent.mock.calls.length;
  await send({});
  const duplicateEffects = handleEvent.mock.calls.length - validEffects;
  expect([duplicateEffects, foreignWrites, validEffects]).toEqual([0, 0, 1]);
});

it('checks the remote household and current administrator before accessing the device', async () => {
  const app = express();
  const getStatus = vi.fn(async () => ({ ok: true }));
  const runtime = {
    catalog: { registerAction: vi.fn() },
    accessService: { runAuthorized: async ({ action, revalidate }, effect) => {
      expect(action).toBe('admin.enter');
      if (!revalidate()) throw Object.assign(new Error(), { accessDecision: {} });
      return effect();
    } },
    routes: { isCurrent: () => true }, sessionStore: { resolve: ({ sid }) => sid === 'live' },
  };
  app.use((req, res, next) => {
    req.verifyWorkload = vi.fn();
    req.householdId = req.get('home');
    req.authIdentity = { householdId: req.householdId, actor: { kind: 'account', id: 'adult' },
      session: { id: req.get('sid') } };
    next();
  });
  app.use(installedDispatch({ runtime, householdId: 'home' }));
  app.use('/:deviceId', createAdminDeviceRemoteRouter({ service: { getStatus } }));
  await request(app).get('/tablet/status').set({ home: 'away', sid: 'live' }).expect(404);
  await request(app).get('/tablet/status').set({ home: 'home', sid: 'expired' }).expect(403);
  await request(app).get('/tablet/status').set({ home: 'home', sid: 'live' }).expect(200);
  expect(getStatus).toHaveBeenCalledTimes(1);
});

it('retries the same scan after a retryable result and remembers success across restarts', async () => {
  const print = vi.fn().mockResolvedValueOnce({ retryable: true }).mockResolvedValue({ printed: true });
  const files = new Map();
  const household = {
    readStrictEntry: path => ({ found: files.has(path), value: files.get(path) }),
    writeAtomic: (path, value) => files.set(path, structuredClone(value)),
  };
  const boot = () => {
    const dispatchVerified = createVerifiedDispatch({ householdId: 'home', household,
      runAuthorized: (_, effect) => effect() });
    const service = new TriggerDispatchService({
      config: { nfc: {
        locations: { study: { target: 'portal', learner_action: 'print-agenda' } },
        tags: { '04f00000000006': { global: { school_learner: 'student' }, overrides: {} } },
      } },
      learnerActions: new Map([['print-agenda', print]]), logger: {},
      createDispatchId: () => 'test', scheduler: { after() {} },
    });
    const sender = { dispatchVerified, verifyWorkload: async () => ({
      householdId: 'home', id: 'bridge', kind: 'service', credentialId: 'one', version: 1,
    }) };
    return () => service.dispatchVerified({ sender, operation: 'trigger.fire', eventId: 'tap',
      target: { householdId: 'home', type: 'reader', id: 'study' } },
    () => service.handleTrigger('study', 'nfc', '04f00000000006', { scanId: 'tap' }));
  };
  const send = boot();
  expect((await send()).dispatch).toMatchObject({ retryable: true });
  expect((await send()).dispatch).toMatchObject({ printed: true });
  expect(await boot()()).toMatchObject({ ok: true, duplicate: true });
  expect(print).toHaveBeenCalledTimes(2);
});
