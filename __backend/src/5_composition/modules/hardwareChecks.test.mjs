import { expect, it } from 'vitest';
import { createHardwareChecks } from './hardwareChecks.mjs';

it('takes proof from device messages, log events and what Station publishes', () => {
  let client, published, logs;
  const kept = {};
  const files = { 'hardware/checks': { checks: [
    { id: 'mat', name: 'Mat', do: 'Step', seen: { source: 'mat-relay', event: 'pressed' } },
    { id: 'key', name: 'Key', do: 'Press', seen: { log: 'page.opened', 'context.deviceId': 'den-tv' } },
    { id: 'speaker', name: 'Speaker', do: 'Play', seen: { topic: 'device-state:speaker-red', 'snapshot.state': 'playing' } },
  ] } };
  const service = createHardwareChecks({
    eventBus: { onClientMessage: (cb) => { client = cb; }, subscribePattern: (_test, cb) => { published = cb; } },
    logDispatcher: { addTransport: (transport) => { logs = transport; } },
    dataService: { household: { read: (path) => files[path] ?? kept[path], write: (path, value) => { kept[path] = value; } } },
  });
  service.start();
  client('c', { source: 'mat-relay', event: 'pressed' });
  logs.send({ event: 'page.opened', data: {}, context: { deviceId: 'den-tv' } });
  published({ snapshot: { state: 'playing' } }, 'device-state:speaker-red');
  expect(service.view().checks.map((check) => check.state)).toEqual(['passed', 'passed', 'passed']);
  expect(kept['hardware/check-results'].round.answers.mat.by).toBe('signal');
});
