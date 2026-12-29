import { expect, it, vi } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

it.each(['power', 'volume', 'prepare', 'warm', 'cold', 'fallback'])('rechecks presentation authority after %s', async phase => {
  let allowed = true;
  const writes = [];
  const step = (name, result = {}) => {
    writes.push(name);
    if (phase === name) allowed = false;
    return { ok: true, ...result };
  };
  const runtime = testApplicationRuntime();
  runtime.scheduler.wait = async () => {};
  const device = {
    defaultVolume: 10, hasCapability: key => ['deviceControl', 'volume'].includes(key),
    powerOn: async () => step('power', { verified: true }),
    setVolume: async () => step('volume'),
    prepareForContent: async () => step('prepare', { coldRestart: ['cold', 'fallback'].includes(phase) }),
    loadContent: async () => step('fallback', { ok: false, error: 'retry' }),
  };
  const screenGateway = {
    publishProgress() {}, screenSubscriberCount: () => 1, buildCommand: command => command,
    publishScreenCommand: () => step('warm'), awaitCommandAck: async () => ({ ok: false, error: 'retry' }),
  };
  const service = new WakeAndLoadService({ ...runtime, deviceService: { get: () => device },
    contentRequiresCamera: () => false, screenGateway, logger: {},
    prewarmService: { prewarm: async () => { if (phase === 'cold') allowed = false; return { status: 'skipped' }; } },
  });
  const result = await service.execute('hall', { play: 'files:lesson' }, {
    isCancelled: () => false, authorizeDispatch: async () => allowed, deferredRetry: false,
  });
  expect(result).toMatchObject({ ok: false, cancelled: true });
  const expected = ['power', 'volume', 'prepare'];
  if (phase === 'warm' || phase === 'fallback') expected.push(phase);
  expect(writes).toEqual(phase === 'cold' ? expected : expected.slice(0, expected.indexOf(phase) + 1));
});

it('rejects a generation cancelled during a grant check before power is sent', async () => {
  let cancelled = false;
  const powerOn = vi.fn(async () => ({ ok: false }));
  const service = new WakeAndLoadService({ ...testApplicationRuntime(), contentRequiresCamera: () => false, logger: {},
    deviceService: { get: () => ({ hasCapability: () => true, powerOn }) } });
  const result = await service.execute('hall', { open: 'lesson' }, {
    authorizeDispatch: async () => { cancelled = true; return true; }, isCancelled: () => cancelled,
  });
  expect(result.cancelled).toBe(true);
  expect(powerOn).not.toHaveBeenCalled();
});
