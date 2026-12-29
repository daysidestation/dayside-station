import { describe, expect, it, vi } from 'vitest';
import { PrintFitnessReceipt } from '../../../../__app_modules/wellness/fitness/server/application/usecases/PrintFitnessReceipt.mjs';
import { createFitnessReceiptRuntime } from '../../../../__app_modules/wellness/fitness/server/composition/receipt-runtime.mjs';

const workout = () => ({
  session: { id: 's1', start: '2026-11-01 12:00:00', end: '2026-11-01 12:00:15', duration_seconds: 15 },
  timezone: 'America/Los_Angeles',
  participants: { rider: { display_name: 'Rider' } },
  timeline: { interval_seconds: 5, tick_count: 3, series: { 'rider:hr': [100, 120, 140], 'rider:zone': ['c', 'a', 'w'] } },
});

/** The real load and drawing path over one stored workout. Every session service call is recorded by name. */
async function harness({ resolve = () => ({}), print = async () => true, fail = null } = {}) {
  const stored = workout();
  const used = [];
  const sessionService = new Proxy({}, { get: (_target, name) => async () => {
    used.push(name);
    return { toJSON: () => { if (fail) throw fail; return stored; } };
  } });
  const { createFitnessReceiptCanvas } = await createFitnessReceiptRuntime({
    fitnessServices: { sessionService }, householdId: 'house', userService: { resolveDisplayName: slug => slug },
    configService: { getPath: () => null }, mediaBasePath: '/nonexistent', rootLogger: { warn: vi.fn() },
  });
  const useCase = new PrintFitnessReceipt({
    printerRegistry: { resolve }, createReceiptCanvas: createFitnessReceiptCanvas, imagePrintGateway: { print },
  });
  return { stored, used, run: () => useCase.execute({ sessionId: 's1', location: 'garage' }) };
}

describe('IF10.5: a receipt that fails leaves the workout as it was', () => {
  it.each([
    ['no printer', { resolve: () => { throw new Error('no printer'); } }, { kind: 'printer_not_found', error: 'no printer' }, []],
    ['a refused job', { print: async () => ({ dispatched: false, verified: false }) }, { kind: 'printed', success: false }, ['getSession']],
    ['an unverified job', { print: async () => ({ dispatched: true, verified: false }) }, { kind: 'printed', success: false }, ['getSession']],
    ['a good print', {}, { kind: 'printed', success: true }, ['getSession']],
  ])('%s', async (_name, options, expected, calls) => {
    const { stored, used, run } = await harness(options);
    await expect(run()).resolves.toEqual(expected);
    expect(stored).toEqual(workout());
    // Reading is the only thing it may ask of the session service, and with no printer it does not even read.
    expect(used).toEqual(calls);
  });

  it.each([
    ['a printer that throws', { print: async () => { throw new Error('offline'); } }, 'offline'],
    ['a receipt that cannot be drawn', { fail: new Error('font missing') }, 'font missing'],
  ])('%s', async (_name, options, message) => {
    const { stored, used, run } = await harness(options);
    await expect(run()).rejects.toThrow(message);
    expect(stored).toEqual(workout());
    expect(used).toEqual(['getSession']);
  });
});
