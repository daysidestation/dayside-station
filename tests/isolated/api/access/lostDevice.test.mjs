import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createDeviceTokenCheck } from '#composition/modules/phoneInbox.mjs';
import { attachAndroidPushBusListener } from '#adapters/notification/AndroidPushBusListener.mjs';
import { InboxTokenPushDeviceAuth } from '#adapters/notification/InboxTokenPushDeviceAuth.mjs';
import { InMemoryPushDeviceRegistry } from '#adapters/notification/InMemoryPushDeviceRegistry.mjs';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

it('tells only the right token that its device is lost, a renewed token included', () => {
  let lost = true, held = 'right';
  const check = createDeviceTokenCheck({ tokenFor: (_id, { fresh } = {}) => (fresh ? 'renewed' : held), isLost: id => lost && id === 'phone', now: () => 0 });
  expect(check('phone', 'wrong')).toBe('wrong_token');
  expect(check('phone', '')).toBe('no_token');
  expect(check('phone', 'right')).toBe('device_lost');
  expect(check('tablet', 'renewed')).toBe(true);
  lost = false;
  expect(check('phone', 'right')).toBe(true);
  held = '';
  expect(check('phone', 'right')).not.toBe(true);
});

it('answers the web sign-in of a lost phone with device_lost, and a stranger with the usual refusal', async () => {
  const app = express();
  app.use(createAuthRouter({ authService: {}, jwtSecret: 'sample-signing-key', jwtConfig: {}, logger, authPublicContext: {},
    deviceOwner: () => null, deviceLost: ({ token }) => token === 'right' }));
  const ask = token => request(app).post('/device-session')
    .set({ 'X-Dayside-Device': 'fleet:phone', 'X-Forwarded-Proto': 'https', Authorization: `Bearer ${token}` });
  expect((await ask('right').expect(403)).body).toEqual({ code: 'device_lost' });
  expect((await ask('wrong').expect(401)).body).toEqual({ code: 'unauthenticated' });
});

it('drops the push connection of a phone marked lost while it was connected', async () => {
  let lost = false, hello;
  const registry = new InMemoryPushDeviceRegistry(), sendToClient = vi.fn();
  attachAndroidPushBusListener({ registry, logger, clock: { now: () => new Date(0) },
    eventBus: { sendToClient, onClientMessage: handler => { hello = handler; }, onClientDisconnection() {} },
    deviceAuth: new InboxTokenPushDeviceAuth({ checkToken: () => (lost ? 'device_lost' : true), ownerOf: () => 'pat', logger }) });
  const message = { type: 'push.hello', username: 'pat', deviceId: 'phone', token: 'right' };
  await hello('c-1', message);
  expect(registry.devicesFor('pat')).toHaveLength(1);
  lost = true;
  await hello('c-1', message);
  expect(registry.devicesFor('pat')).toEqual([]);
  expect(sendToClient).toHaveBeenCalledWith('c-1', { type: 'push.refused', code: 'device_lost' });
});
