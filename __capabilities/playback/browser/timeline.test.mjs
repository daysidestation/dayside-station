import { describe, expect, it } from 'vitest';
import { playbackTimeline } from './timeline.mjs';

describe('playback timeline', () => {
  it('round trips fractional cuts and bounds the clock during transitions', () => {
    const timeline = playbackTimeline({ duration: 5115, segment: { start: 24.5, end: 183 } });
    expect(timeline.duration).toBe(158.5);
    expect(timeline.elapsed(163)).toBe(138.5);
    expect(timeline.remaining(163)).toBe(20);
    expect(timeline.recordingTime(timeline.elapsed(163))).toBe(163);
    expect(timeline.elapsed(10)).toBe(0);
    expect(timeline.remaining(184)).toBe(0);
    expect(timeline.step(182, 10)).toBe(183);
    expect(timeline.step(30, -10)).toBe(24.5);
  });

  it.each([null, { start: -1, end: 2 }, { start: 1, end: Infinity }, { start: 1, end: 1 }])(
    'uses the recording for an absent or invalid cut %j', segment => {
      expect(playbackTimeline({ segment, duration: 42 })).toMatchObject({ isClip: false, start: 0, end: 42, duration: 42 });
    });

  it('does not invent a seek limit when duration is unknown', () => {
    const timeline = playbackTimeline({});
    expect(timeline.end).toBeNull();
    expect(timeline.step(100, 10)).toBe(110);
  });
});
