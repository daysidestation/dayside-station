import { expect, it, vi } from 'vitest';
import { playPassageChime } from './passageChime.js';
import { audioContext } from './click.js';
vi.mock('./click.js', () => ({ audioContext: vi.fn() }));

it('disconnects every tone, including ones already scheduled to start later', () => {
  const disconnect = vi.fn();
  const start = vi.fn();
  const connect = vi.fn().mockReturnThis();
  audioContext.mockReturnValue({
    currentTime: 0,
    createOscillator: () => ({ frequency: { setValueAtTime() {} }, start, stop() {}, connect, disconnect }),
    createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect }),
  });
  const sound = playPassageChime({ piece: true });
  expect(start).toHaveBeenCalledTimes(4);
  sound.cancel();
  expect(disconnect).toHaveBeenCalledTimes(4);
});

it('does not queue a figure that would finish after expiry', () => {
  const room = vi.fn(ms => ms < 1000);
  expect(playPassageChime({ piece: true }, room)).toBeNull();
  expect(room.mock.calls[0][0]).toBeGreaterThan(1000);
});
