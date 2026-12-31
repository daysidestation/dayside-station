import { expect, it } from 'vitest';
import { DirectCallMedia } from './DirectCallMedia.mjs';

it('uses direct signaling and permits repeated cleanup', () => {
  const media = new DirectCallMedia();
  const call = { callId: 'call' };
  const end = { role: 'phone', peerId: 'p1' };
  expect(media.prepare(call)).toBe('ready');
  expect(media.admit(call, end)).toBeNull();
  expect(media.revoke(call, end)).toBe('not_supported');
  expect(media.end(call)).toBe('ended');
  expect(media.end(call)).toBe('ended');
});
