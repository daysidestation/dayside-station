import { expect, it, vi } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';

const operation = { channel: 'http', surfaceId: 'status', operation: 'POST /ping' };
const input = { operation, resourceId: 'ping', checks: [] };
function fixture(domains, authenticate = () => ({ actor: { kind: 'anonymous', id: 'guest' }, surface: 'room' })) {
  const catalog = new ActionCatalog([{ id: 'ping', scope: 'system', callerKinds: ['anonymous'],
    surfaces: ['room'], proof: ['open'], checks: ['state', 'content'] }]);
  catalog.registerSurface({ ...operation, action: 'ping', owner: 'status', kind: 'command', effectTarget: 'status.send' });
  const accessService = new AccessService({ audit: () => 'fixture-receipt', catalog, domains, clock: () => 10,
    policies: { read: () => ({ revision: 1, grants: [] }) } });
  return createAuthorization({ catalog, accessService, authenticate,
    loaders: { 'status.send': id => ({ type: 'status', id, householdId: null }) } });
}
const verdict = (effect, validUntil) => ({ check: () => ({ effect, reason: 'policy', validUntil }) });
const allow = verdict('allow');

it('Coordinate server decisions', async () => {
  const write = vi.fn(() => 42);
  const run = domains => fixture(domains).runAuthorized(input, write);
  const missing = await run({ state: allow });
  const challenge = await run({ state: verdict('challenge'), content: allow });
  const denied = await run({ state: verdict('challenge'), content: verdict('deny') });
  expect([missing.effect, challenge.effect, denied.effect, write.mock.calls.length]).toEqual(['unavailable', 'challenge', 'deny', 0]);
  expect((await run({ state: allow, content: { check() { throw Error(); } } })).effect).toBe('unavailable');
  expect((await run({ state: verdict('allow', 10), content: allow })).effect).toBe('deny');
  const auth = fixture({ state: allow, content: allow });
  expect((await auth.runAuthorized({ ...input, operation: { ...operation, operation: 'GET /ping' } }, write)).effect).toBe('deny');
  expect(await auth.runAuthorized(input, write)).toMatchObject({ effect: 'allow', result: 42 });
  expect(write).toHaveBeenCalledTimes(1);
});
it('checks the session after asynchronous policy evaluation', async () => {
  const authenticate = vi.fn().mockReturnValueOnce({ actor: { kind: 'anonymous', id: 'guest' }, surface: 'room' });
  const write = vi.fn();
  expect((await fixture({ state: allow, content: allow }, authenticate).runAuthorized(input, write)).effect).toBe('deny');
  expect(write).not.toHaveBeenCalled();
});

it('rejects an invalid actor before querying independent evaluators', async () => {
  const check = vi.fn();
  const write = vi.fn();
  const auth = fixture({ state: { check }, content: allow }, () => ({ actor: { kind: 'device', id: 'screen' }, surface: 'room' }));
  expect((await auth.runAuthorized(input, write)).effect).toBe('deny');
  expect(check).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it('holds malformed decisions and never retries a failed effect', async () => {
  const write = vi.fn(() => { throw Error('write failed'); });
  const invalid = fixture({ state: { check: () => ({ effect: 'allow' }) }, content: allow });
  expect((await invalid.runAuthorized(input, write)).effect).toBe('unavailable');
  const auth = fixture({ state: allow, content: allow });
  await expect(auth.runAuthorized(input, write)).rejects.toThrow('write failed');
  expect(write).toHaveBeenCalledTimes(1);
});
