import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { appOf, createWarningMode, watchRoutes } from './accessWarningMode.mjs';

const settle = () => new Promise(resolve => setImmediate(resolve));
const row = { operation: 'GET /api/v1/things', surfaceId: 'http.things' };

function request(layer, statusCode = 200) {
  const req = { method: 'GET', params: { id: 'one' }, get: () => undefined };
  const res = Object.assign(new EventEmitter(), { statusCode });
  layer.handle(req, res, () => {});
  req.params = {};
  res.emit('close');
  return settle();
}

it('runs the route first, unchanged, and judges it once the answer is out', async () => {
  const order = [];
  const original = () => order.push('handled');
  const layer = { handle: original };
  const warnings = { record: vi.fn() };
  const judge = vi.fn(async ({ params }) => { order.push('judged ' + params.id); return { effect: 'refuse', route: row.operation }; });
  const stop = watchRoutes({ routes: new Map([[layer, [row]]]), judge, warnings });
  await request(layer);
  expect(order).toEqual(['handled', 'judged one']);
  expect(warnings.record).toHaveBeenCalledWith({ effect: 'refuse', route: row.operation, app: null });
  // Refused today already, so there is nothing to warn about.
  await request(layer, 403);
  expect(judge).toHaveBeenCalledTimes(1);
  stop();
  expect(layer.handle).toBe(original);
});

it('a judge that breaks is reported once and never reaches the request', async () => {
  const layer = { handle: vi.fn() };
  const warnings = { record: vi.fn() };
  const logger = { error: vi.fn() };
  watchRoutes({ routes: new Map([[layer, [row]]]), warnings, logger, judge: () => { throw new Error('broken'); } });
  await request(layer);
  await request(layer);
  expect(layer.handle.mock === undefined).toBe(true);
  expect(logger.error).toHaveBeenCalledTimes(1);
  expect(warnings.record.mock.calls).toEqual([[{ effect: 'failed' }], [{ effect: 'failed' }]]);
});

it('a switch that cannot be read, or a judge that cannot be built, leaves the house running', () => {
  const logger = { error: vi.fn(), info: vi.fn() };
  const ticks = [];
  let read = () => { throw new Error('unreadable'); };
  const mode = createWarningMode({ logger, clock: Date.now, dataService: { system: { readStrictEntry: () => read() } },
    configService: { getDefaultHouseholdId() { throw new Error('no household'); } },
    releasePinned: true, advise: () => {}, signedIn: () => null, setTimer: fn => { ticks.push(fn); return {}; }, clearTimer() {} });
  expect(mode.active()).toBe(false);
  ticks[0]();
  expect(logger.error).toHaveBeenCalledTimes(1);
  read = () => ({ found: true, value: { enabled: false, warn: true } });
  ticks[0]();
  expect(logger.error).toHaveBeenLastCalledWith('iam.warning.unavailable', { error: 'no household' });
  // Full enforcement already refuses, so it wins over a leftover warning flag.
  read = () => ({ found: true, value: { enabled: true, warn: true } });
  ticks[0]();
  expect(mode.active()).toBe(false);
  expect(logger.error).toHaveBeenCalledTimes(2);
});

it('names the page that asked, or the kind of program when there is no page', () => {
  const from = headers => appOf({ get: name => headers[name] });
  expect(from({ Referer: 'https://station.test/fitness/menu', 'User-Agent': 'Mozilla/5.0' })).toBe('fitness');
  expect(from({ 'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 14)' })).toBe('program:android');
  expect(from({ 'User-Agent': 'mpv 0.37' })).toBe('program:player');
  expect(from({ 'User-Agent': 'curl/8.5.0' })).toBe('program:script');
  expect(from({ 'User-Agent': 'Mozilla/5.0 (X11)' })).toBe('browser');
  expect(from({})).toBeNull();
});
