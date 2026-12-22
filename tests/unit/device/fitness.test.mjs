import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { createFitnessSimulationService } from '../../../__app_modules/wellness/fitness/server/composition/fitnessApi.mjs';
import { expect, it, vi } from 'vitest';
import { BLE_TYPES } from '../../../__app_modules/wellness/fitness/portable/contracts/bleTypes.mjs';
import { BLE_WATCHED_TYPES } from '../../../__app_modules/wellness/fitness/server/application/BleDeviceWatch.mjs';

it('keeps fitness producer and watcher in sync', () => {
  expect([...BLE_TYPES].sort()).toEqual(['heart_rate', 'jumprope', 'punching_ball']);
  expect(Object.isFrozen(BLE_TYPES)).toBe(true);
  expect([...BLE_WATCHED_TYPES].sort()).toEqual([...BLE_TYPES].sort());
});

it('launches the controller CLI with the configured device limits and duration', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const received = new Set();
  server.on('connection', socket => {
    socket.on('message', message => received.add(JSON.parse(message).deviceId));
  });
  vi.stubEnv('DAYSIDE_HOST', '127.0.0.1');
  vi.stubEnv('DAYSIDE_PORT', String(server.address().port));
  const service = createFitnessSimulationService({
    fitnessConfig: { devices: { heart_rate: { 11: 'a', 12: 'b' }, cadence: { 21: 'a', 22: 'b', 23: 'c' } } },
    logger: {},
  });
  try {
    expect(service.start({ duration: 3, users: 1, rpm: 2 }).started).toBe(true);
    await vi.waitFor(() => expect(service.status().running).toBe(false), { timeout: 7000 });
    expect(received).toEqual(new Set([11, 21, 22]));
  } finally {
    vi.unstubAllEnvs();
    service.stop();
    for (const socket of server.clients) socket.terminate();
    server.close();
  }
}, 10000);
