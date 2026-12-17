import { EventEmitter, once } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';
import { householdMqttConnector } from './HouseholdMqttConnector.mjs';

let wire, local, binding, ack, deliver, finish;
const full = 'households/a/input';
const send = (topic, retain = false, dup = false) =>
  wire.emit('message', topic, Buffer.from('sensor'), { retain, dup });
const suback = (messageId, granted) => wire.emit('packetreceive', {cmd:'suback', messageId, granted});
const outgoing = (messageId, topic) =>
  wire.emit('packetsend', {cmd:'subscribe', messageId, subscriptions:[{topic}]});

beforeEach(async () => {
  wire = new EventEmitter();
  wire.subscribe = (_topic, callback) => { finish = callback; };
  wire.end = vi.fn();
  binding = { topic: topic => 'households/a/' + topic, isCurrent: vi.fn().mockResolvedValue(true) };
  local = householdMqttConnector({binding, connect: () => wire})('', {});
  const connected = once(local, 'connect');
  await Promise.resolve();
  wire.emit('connect');
  await connected;
  ack = vi.fn();
  deliver = vi.fn();
  local.subscribe('input', ack);
  local.on('message', deliver);
  outgoing(7, full);
});

it('delivers after SUBACK before callback exactly once', async () => {
  send(full);
  await Promise.resolve();
  expect(deliver).toHaveBeenCalledTimes(0);
  suback(7, [0]);
  send(full);
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(1));
  finish(null, [{topic:full, qos:0}]);
  finish(null, [{topic:full, qos:0}]);
  expect(ack).toHaveBeenCalledTimes(1);
  expect(deliver.mock.calls.map(([topic]) => topic)).toEqual(['input']);
});

it.each([[8,[0]], [7,[128]], [7,[]], [7,[0,1]]])('ignores invalid ack %i %j', async (id, grants) => {
  suback(id, grants);
  if (id === 7) finish(null, [{topic:full, qos:0}]);
  send(full);
  await Promise.resolve();
  expect(deliver).not.toHaveBeenCalled();
});

it('correlates concurrent topic grants', async () => {
  local.subscribe('other', vi.fn());
  const other = binding.topic('other');
  outgoing(8, other);
  suback(8, [1]);
  send(full);
  send(other);
  await Promise.resolve();
  expect(deliver.mock.calls.map(([topic]) => topic)).toEqual(['other']);
});

it('excludes retained, duplicate and foreign packets', async () => {
  suback(7, [0]);
  send(full, true);
  send(full, false, true);
  send('households/b/input');
  await Promise.resolve();
  expect(deliver).not.toHaveBeenCalled();
});

it.each(['close','end','revoke'])('drops pending delivery on %s', async mode => {
  suback(7, [0]);
  const proof = Promise.withResolvers();
  binding.isCurrent.mockReturnValueOnce(proof.promise);
  send(full);
  expect(binding.isCurrent).toHaveBeenCalledTimes(3);
  if (mode === 'close') wire.emit('close');
  if (mode === 'end') local.end(true);
  proof.resolve(mode !== 'revoke');
  await proof.promise;
  expect(deliver).not.toHaveBeenCalled();
});

it('acknowledges both callers waiting for the same topic', () => {
  const second = vi.fn();
  local.subscribe('input', second);
  suback(7, [0]);
  finish(null, [{topic:full, qos:0}]);
  expect(ack.mock.calls).toEqual([[null, [{topic:'input', qos:0}]]]);
  expect(second.mock.calls).toEqual(ack.mock.calls);
});

it.each([false, true])('invalidates pending requests on error with prior SUBACK %s', async grantedBeforeError => {
  if (grantedBeforeError) suback(7, [0]);
  local.once('error', () => {
    suback(7, [0]);
    send(full);
    finish(null, [{topic:full, qos:0}]);
    send(full);
  });
  wire.emit('error', new Error('socket failure'));
  await Promise.resolve();
  expect(deliver).not.toHaveBeenCalled();
  expect(ack).not.toHaveBeenCalled();
});
