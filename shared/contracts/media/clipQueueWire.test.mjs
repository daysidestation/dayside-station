import { it, expect } from 'vitest';
import { createClipQueueWire } from './clipQueueWire.mjs';

it('sends complete clip queues until acknowledged and preserves edits and other subscribers', () => {
  const screen = createClipQueueWire(), server = createClipQueueWire();
  const items = Array.from({ length: 317 }, (_, i) => ({ contentId: 'plex:' + i, segment: { start: i, end: i+1 }, surround: { id: 'hall' } }));
  const msg = { topic:'device-state', deviceId:'tv', reason:'heartbeat', snapshot:{queue:{items,currentIndex:0}} };
  const wire = m => JSON.parse(JSON.stringify(m));
  const first = screen.send(msg);
  expect(first.snapshot.queue.items).toHaveLength(317);
  const full = server.receive(wire(first));
  expect(full).toEqual(msg);
  const broadcast = { ...full, topic:'device-state:tv' };
  const echo = server.echo(broadcast);
  expect(echo.snapshot.queue.items).toBeUndefined();
  expect(screen.read(wire(echo))).toEqual(broadcast);
  expect(createClipQueueWire().echo(broadcast)).toBe(broadcast);
  const beat = screen.send({ ...msg, snapshot:{queue:{items:items.map(i=>({...i})),currentIndex:1}} });
  expect(beat.snapshot.queue.items).toBeUndefined();
  expect(server.receive(wire(beat)).snapshot.queue).toEqual({items,currentIndex:1});
  expect(createClipQueueWire().receive(wire(beat))).toBeNull();
  expect(createClipQueueWire().send(msg).snapshot.queue.items).toEqual(items);
  expect(server.receive(wire({...beat,deviceId:'different'}))).toBeNull();
  expect(screen.send({...msg,snapshot:{queue:{items:[...items].reverse()}}}).snapshot.queue.items).toHaveLength(317);
});
