import { describe, it, expect } from 'vitest';
import { whatPlayed } from '../../../../../shared/contracts/media/hubSpeaker.mjs';
import { isHubSpeaker, speakerStartResolution, speakerStartDueAt, speakerLinkStep, speakerAway, SPEAKER_CONNECT_TIMEOUT_MS } from './speakerStart.js';

const T0 = Date.parse('2026-12-01T12:00:00.000Z');
const sent = (over = {}) => ({
  attemptId: 'a1', targetId: 'speaker-grey', distance: 'far', kind: 'play', status: 'success', phase: 'sent',
  sentAt: new Date(T0).toISOString(), item: { contentId: 'plex:100001' }, ...over,
});
const playing = { snapshot: { state: 'playing', currentItem: { contentId: 'plex:200002' } } };

describe('isHubSpeaker', () => {
  it('is a speaker-<colour> id, and a known device must be a speaker', () => {
    expect(isHubSpeaker('speaker-grey')).toBe(true);
    expect(isHubSpeaker('speaker-grey', { type: 'speaker' })).toBe(true);
    expect(isHubSpeaker('speaker-grey', { type: 'linux-pc' })).toBe(false);
    expect(isHubSpeaker('office-tv')).toBe(false);
    expect(isHubSpeaker('speaker-')).toBe(false);
  });
});

describe('speakerStartResolution', () => {
  it('waits while the speaker does not read playing, inside 120 s', () => {
    expect(speakerStartResolution(sent(), null, T0 + SPEAKER_CONNECT_TIMEOUT_MS - 1)).toBeNull();
    expect(speakerStartResolution(sent(), { snapshot: { state: 'idle' } }, T0 + 1000)).toBeNull();
  });

  it('confirms once the speaker reads playing, whatever track it reports', () => {
    expect(speakerStartResolution(sent(), playing, T0 + 5000)).toBe('confirmed');
  });

  describe('while something else played there when it was sent', () => {
    const heard = (id, over = {}) => ({ snapshot: { state: 'playing', position: 40, currentItem: { contentId: id, queueItemId: `hub:1:${id}` }, queue: { items: ['plex:11', 'plex:12'].map((contentId) => ({ contentId })) }, ...over } });
    const start = (over) => sent({ playedBefore: whatPlayed(heard('plex:11').snapshot), ...over });
    const lists = (...ids) => ({ queue: { items: ids.map((contentId) => ({ contentId })) } });

    it('the old song still playing is not the start, nor is the old list going on to its next', () => {
      expect(speakerStartResolution(start(), heard('plex:11', { position: 45 }), T0 + 5000)).toBeNull();
      expect(speakerStartResolution(start(), heard('plex:12', { position: 1 }), T0 + 5000)).toBeNull();
      // The hub names the new list from the tap on, while the old one plays.
      expect(speakerStartResolution(start(), { snapshot: { state: 'playing', currentItem: { contentId: 'plex:100001' } } }, T0 + 5000)).toBeNull();
      expect(speakerStartResolution(start(), heard('plex:11', { position: 45 }), T0 + SPEAKER_CONNECT_TIMEOUT_MS)).toBe('timeout');
    });

    it('what was sent is, and so is a new list, or the same one begun again', () => {
      expect(speakerStartResolution(start(), heard('plex:21', lists('plex:21', 'plex:22')), T0 + 5000)).toBe('confirmed');
      expect(speakerStartResolution(start({ item: { contentId: 'plex:12' } }), heard('plex:12', { position: 1 }), T0 + 5000)).toBe('confirmed');
      expect(speakerStartResolution(start(), heard('plex:11', { position: 2 }), T0 + 5000)).toBe('confirmed');
    });

    it('the hub saying that ours has started is enough: the same list again, from its first track', () => {
      // Sent while the list was on its second track; the first one starts, and the place is not known yet.
      const before = start({ playedBefore: whatPlayed(heard('plex:12').snapshot) });
      const lane = (dispatchId, dispatchPhase) => heard('plex:11', { position: null, lane: { dispatchId, dispatchPhase } });
      expect(speakerStartResolution(before, lane('a1', 'started'), T0 + 5000)).toBe('confirmed');
      expect(speakerStartResolution(before, lane('a1', 'loading'), T0 + 5000)).toBeNull();
      expect(speakerStartResolution(before, lane('b2', 'started'), T0 + 5000)).toBeNull();
    });

    it('a play the hub names as another person\'s is not ours', () => {
      const lane = (dispatchId) => heard('plex:21', { ...lists('plex:21'), lane: { dispatchId } });
      expect(speakerStartResolution(start(), lane('b2'), T0 + 5000)).toBeNull();
      expect(speakerStartResolution(start(), lane('a1'), T0 + 5000)).toBe('confirmed');
    });
  });

  it('times out at 120 s without playing', () => {
    expect(speakerStartResolution(sent(), null, T0 + SPEAKER_CONNECT_TIMEOUT_MS)).toBe('timeout');
  });

  it('a speaker that connects after the timeout clears "Didn\'t connect"', () => {
    const late = sent({ phase: 'unconfirmed', outcome: 'timeout', reason: 'speaker-did-not-connect' });
    expect(speakerStartResolution(late, playing, T0 + 90_000)).toBe('confirmed');
    expect(speakerStartResolution(late, null, T0 + 90_000)).toBeNull();
  });

  it('an offline or stale entry is not playing', () => {
    expect(speakerStartResolution(sent(), { ...playing, offline: true }, T0 + 1000)).toBeNull();
    expect(speakerStartResolution(sent(), { ...playing, isStale: true }, T0 + 1000)).toBeNull();
  });

  it('leaves screens, running, failed and add records alone', () => {
    expect(speakerStartResolution(sent({ targetId: 'office-tv' }), null, T0 + 120_000)).toBeNull();
    expect(speakerStartResolution(sent({ phase: 'running', status: 'running' }), null, T0 + 120_000)).toBeNull();
    expect(speakerStartResolution(sent({ phase: 'failed', status: 'failed' }), playing, T0)).toBeNull();
    expect(speakerStartResolution(sent({ kind: 'add' }), null, T0 + 120_000)).toBeNull();
  });
});

describe('speakerStartDueAt', () => {
  it('counts from when the record entered sent, never from updatedAt (it moves on every update)', () => {
    const noSentAt = sent({ sentAt: undefined, updatedAt: new Date(T0 + 50_000).toISOString(), createdAt: new Date(T0).toISOString() });
    expect(speakerStartDueAt(noSentAt)).toBeNull();
    expect(speakerStartDueAt(sent({ updatedAt: new Date(T0 + 50_000).toISOString() }))).toBe(T0 + SPEAKER_CONNECT_TIMEOUT_MS);
  });

  it('is 120 s after the hub took the play, for a speaker start still waiting', () => {
    expect(speakerStartDueAt(sent())).toBe(T0 + SPEAKER_CONNECT_TIMEOUT_MS);
    expect(speakerStartDueAt(sent({ phase: 'confirmed', outcome: 'confirmed' }))).toBeNull();
    expect(speakerStartDueAt(sent({ targetId: 'office-tv' }))).toBeNull();
  });
});

describe('speakerLinkStep: what the hub says it is doing while a speaker connects', () => {
  const link = (code, detail) => ({ link: { code, detail } });
  it('names the try the hub is on, and when the next one comes', () => {
    expect(speakerLinkStep(link('absent', 'reconnecting — 2 tries failed, next in 8 s'))).toBe('connecting, try 3 (next in 8 s)');
    expect(speakerLinkStep(link('absent', 'reconnecting — 1 try failed, next in 12 s'))).toBe('connecting, try 2 (next in 12 s)');
  });
  it('a first try has not failed yet', () => {
    expect(speakerLinkStep(link('absent', 'reconnecting'))).toBe('connecting…');
  });
  it('connected but not yet playing says so', () => {
    expect(speakerLinkStep(link('idle', 'player not running — press Fix'))).toBe('connected, starting the music');
  });
  it('says nothing without a link or for a playing speaker', () => {
    expect(speakerLinkStep(null)).toBeNull();
    expect(speakerLinkStep({ state: 'playing' })).toBeNull();
    expect(speakerLinkStep(link('unpaired', 'press Fix'))).toBeNull();
  });
});

describe('speakerAway', () => {
  const link = (code, detail = '') => ({ state: 'idle', link: { code, detail } });
  it('says a headset is not connected, and that its music plays by itself only while the hub is trying', () => {
    expect(speakerAway(link('absent', 'reconnecting — 2 tries failed, next in 8 s'), 'Red Headset'))
      .toEqual({ status: 'Not connected', help: 'Turn Red Headset on, or bring it closer. Its music then plays by itself.' });
    expect(speakerAway(link('absent'), 'Red Headset')).toEqual({ status: 'Not connected', help: null });
  });
  it('has nothing to say of one that is connected, or gives no reason', () => {
    expect(speakerAway(link('idle'), 'Red Headset')).toBeNull();
    expect(speakerAway({ state: 'idle' }, 'Red Headset')).toBeNull();
    expect(speakerAway(null, 'Red Headset')).toBeNull();
  });
});
