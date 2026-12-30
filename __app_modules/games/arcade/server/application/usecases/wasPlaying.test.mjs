// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ArcadeGameSession } from '../../domain/entities/ArcadeGameSession.mjs';
import { createWasPlaying, SAME_PLAY_MS } from './wasPlaying.mjs';

const T0 = Date.parse('2026-09-11T20:00:00.000Z');
const at = (ms) => new Date(T0 + ms).toISOString();
const game = { deviceId: 'office-tv', contentId: 'arcade:gb/sample-game' };

function setup({ end = null, state = 'playing' } = {}) {
  const session = ArcadeGameSession.open({ id: 'ps_1', deviceId: 'office-tv', surface: 'browser-emulator', userId: null, content: { contentId: game.contentId }, trustedGapMs: 25_000 });
  session.observe({ state: 'playing', observedAt: at(0) });
  session.observe({ state, observedAt: at(1000) });
  if (end) session.end({ endedAt: at(90_000), reason: end });
  const clock = { now: T0 + 1000 + SAME_PLAY_MS };
  const wasPlaying = createWasPlaying({ sessions: { findCurrentForDevice: async (id) => (id === 'office-tv' ? session : null) }, now: () => clock.now });
  return { clock, wasPlaying };
}

describe('was this game being played on that screen a moment ago', () => {
  it.each([['still open', {}], ['paused', { state: 'paused' }], ['given up as lost', { end: 'lost' }]])('yes: %s', async (_name, how) => {
    expect(await setup(how).wasPlaying(game)).toBe(true);
  });

  it.each(['quit', 'switched', 'expired'])('no, once it was ended: %s', async (end) => {
    expect(await setup({ end }).wasPlaying(game)).toBe(false);
  });

  it('no: another game, another screen, or too long ago', async () => {
    const { clock, wasPlaying } = setup();
    expect(await wasPlaying({ ...game, contentId: 'arcade:gb/other-game' })).toBe(false);
    expect(await wasPlaying({ ...game, deviceId: 'den-tv' })).toBe(false);
    clock.now += 1;
    expect(await wasPlaying(game)).toBe(false);
  });
});
