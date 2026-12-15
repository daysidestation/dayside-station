import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// The Android kiosk closes an idle window (webview.closeIdleSec). A move
// silences the screen while the new item loads, so the move tells the app it is
// in progress, dayside.activity('move', on), from the card to its end.
vi.mock('../../../lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }),
}));

let mp;
const calls = () => global.dayside.activity.mock.calls;

beforeEach(async () => {
  vi.resetModules();
  global.dayside = { activity: vi.fn(() => true) };
  mp = await import('./moveProgress.js');
  global.dayside.activity.mockClear();
});
afterEach(() => { delete global.dayside; });

const move = (id = 'mv-1', extra = {}) => ({ op: 'play-now', contentId: 'youtube:V-pMq-Grr0A', moveId: id, moveFrom: 'office-tv', ...extra });

describe('moveProgress tells the Android kiosk a move is in progress', () => {
  it('receiving: on when the card starts, off with media on at the first frame', () => {
    mp.beginReceiving(move(), { doc: null });
    expect(calls()).toEqual([['move', true]]);
    mp.noteFetchDone('youtube:V-pMq-Grr0A');
    expect(calls()).toEqual([['move', true]]);
    mp.noteFirstFrame('mv-1');
    expect(calls()).toEqual([['move', true], ['move', false], ['media', true]]);
    mp.finishReceiving('mv-1');
    expect(calls()).toHaveLength(3);
  });

  it('receiving: off when the card times out, and when the move is abandoned (Home)', () => {
    mp.beginReceiving(move(), { doc: null });
    mp.noteFirstFrameTimeout('mv-1', 20000);
    expect(calls()).toEqual([['move', true], ['move', false]]);
    global.dayside.activity.mockClear();
    mp.beginReceiving(move('mv-2'), { doc: null });
    mp.abandonMove('home');
    expect(calls()).toEqual([['move', true], ['move', false]]);
  });

  it('a second move while one is on screen says on again (a fresh 2 min hold)', () => {
    mp.beginReceiving(move('mv-1'), { doc: null });
    mp.beginReceiving(move('mv-2'), { doc: null });
    expect(calls()).toEqual([['move', true], ['move', true]]);
  });

  it('sending: on while "Playing on" shows, off when the source lets go', () => {
    mp.beginSending({ moveId: 'mv-3', moveTo: 'tablet' }, { contentId: 'youtube:V-pMq-Grr0A' });
    expect(calls()).toEqual([['move', true]]);
    mp.noteTargetFailed('mv-3', 'timeout');
    expect(calls()).toHaveLength(1);
    expect(mp.releaseSource('mv-3', 'start-status')).toBe(true);
    expect(calls()).toEqual([['move', true], ['move', false]]);
  });

  it('the phone as the source is named from its fleet id or the name it sent', () => {
    expect(mp.beginReceiving(move('mv-4', { moveFrom: 'fleet:phone' }), { doc: null }).sourceName).toBe('Phone');
    expect(mp.beginReceiving(move('mv-5', { moveFrom: 'phone', moveFromName: "KC's phone" }), { doc: null }).sourceName).toBe("KC's phone");
  });

  it('nothing throws, and the move still runs, without the bridge', () => {
    delete global.dayside;
    expect(() => {
      mp.beginReceiving(move(), { doc: null });
      mp.noteFirstFrame('mv-1');
      mp.beginSending({ moveId: 'mv-6', moveTo: 'tablet' });
      mp.abandonMove('home');
    }).not.toThrow();
    expect(mp.getMoveState()).toBeNull();
  });
});
