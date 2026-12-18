import { it, expect, vi } from 'vitest';
import { registerFitnessBleWatchRuntime } from './ble-watch-runtime.mjs';

const T = Date.parse('2026-12-18T06:05:00Z');

function rig({ equipment = [{ id: 'ball', type: 'punching_ball', ble: '00:11:22:00:00:01' }], logger } = {}) {
  let clock = T;
  let tick = null;
  const handlers = {};
  const timer = { unref: vi.fn() };
  const unsubscribe = vi.fn();
  const timers = {
    setInterval: vi.fn((fn) => { tick = fn; return timer; }),
    clearInterval: vi.fn(),
  };
  const eventBus = { subscribe: vi.fn((topic, fn) => { handlers[topic] = fn; return unsubscribe; }) };
  const log = logger || { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
  const configService = { getHouseholdAppConfig: vi.fn(() => ({ equipment })) };
  const rootLogger = { child: vi.fn(() => log) };
  return {
    deps: { configService, rootLogger, eventBus, timers, now: () => clock },
    log, timer, timers, unsubscribe, configService,
    send: (msg) => handlers.fitness?.(msg, 'fitness'),
    advance: (ms) => { clock += ms; },
    tick: () => tick(),
  };
}

const status = (devices) => ({ topic: 'fitness', source: 'fitness', type: 'ble_device_status', at: '2020-01-01T00:00:00Z', configSource: 'app-config', configPending: false, devices });

it('logs a warning when a configured ball is missing from the bridge reports for a minute', async () => {
  const r = rig();
  const runtime = await registerFitnessBleWatchRuntime(r.deps);
  expect(r.timer.unref).toHaveBeenCalled();
  r.send(status([]));
  expect(r.configService.getHouseholdAppConfig).toHaveBeenCalledWith(null, 'fitness');
  r.advance(60_000);
  r.send(status([]));
  r.tick();
  expect(r.log.warn).toHaveBeenCalledWith('fitness.ble.device_unwatched', expect.objectContaining({ equipmentId: 'ball', state: 'missing', forMs: 60_000 }));
  runtime.stop();
  expect(r.timers.clearInterval).toHaveBeenCalledWith(r.timer);
  expect(r.unsubscribe).toHaveBeenCalled();
});

it('only counts status frames from the bridge itself', async () => {
  const r = rig();
  await registerFitnessBleWatchRuntime(r.deps);
  r.send({ ...status([]), source: 'fitness-simulator' });
  r.send({ topic: 'fitness', source: 'fitness', type: 'ant', data: {} });
  r.advance(500_000);
  r.tick();
  expect(r.log.warn).not.toHaveBeenCalled();
});

it('a throwing config read or logger does not stop the next check', async () => {
  const warn = vi.fn(() => { throw new Error('log sink down'); });
  const r = rig({ logger: { warn, info: vi.fn(), error: vi.fn(() => { throw new Error('still down'); }) } });
  await registerFitnessBleWatchRuntime(r.deps);
  r.send(status([{ equipmentId: 'ball', state: 'connected' }]));
  r.configService.getHouseholdAppConfig.mockImplementation(() => { throw new Error('config gone'); });
  r.advance(90_000);
  expect(() => r.tick()).not.toThrow();
  expect(warn).toHaveBeenCalledWith('fitness.ble.bridge_silent', { silentMs: 90_000 });
  r.send(status([{ equipmentId: 'ball', state: 'connected' }]));
  expect(() => r.tick()).not.toThrow();
});

it('a bridge frame arriving on a real socket bus reaches the watch through client ingress', async () => {
  const { WebSocketEventBus } = await import('../../../../../__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs');
  const { EventBusClientIngressAdapter } = await import('../../../../../__backend/src/1_adapters/eventbus/EventBusClientIngressAdapter.mjs');
  const { ClientIngressService } = await import('../../../../../__backend/src/3_applications/eventbus/ClientIngressService.mjs');
  const quiet = { debug() {}, info() {}, warn() {}, error() {} };
  const eventBus = new WebSocketEventBus({ logger: quiet });
  eventBus._testSetServerAttached();
  const publications = new EventBusClientIngressAdapter({ eventBus });
  publications.attach(new ClientIngressService({ publications, logger: quiet }));

  const r = rig();
  await registerFitnessBleWatchRuntime({ ...r.deps, eventBus });
  eventBus._testHandleIncomingMessage('bridge', status([]));
  r.advance(60_000);
  eventBus._testHandleIncomingMessage('bridge', status([]));
  r.tick();
  expect(r.log.warn).toHaveBeenCalledWith('fitness.ble.device_unwatched', expect.objectContaining({ equipmentId: 'ball', state: 'missing' }));
});
