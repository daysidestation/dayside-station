import { describe, it, expect, vi } from 'vitest';
import { HubFleetBridge, mapLaneToSnapshot, WORDS_MAX_TRIES, WORDS_RETRY_MS } from "../../../__app_modules/media/media-library/server/application/playback-hub/runtime/HubFleetBridge.mjs";
import { hubTrackCredits, hubTrackTitles, hubTrackWords } from '../../../__app_modules/media/media-library/server/composition/hubFleetBridge.mjs';
import { validateSessionSnapshot } from '../../../shared/contracts/media/shapes.mjs';

const NOW = '2026-12-01T12:00:00.000Z';
const lane = (over = {}) => ({
  position: 5, color: 'grey', bt_connected: true, paused: false,
  now_playing: { queue: { source: 'plex', id: '767429' }, title: 'Clair de Lune' },
  volume: 30, playlist_pos: 1, playlist_count: 3, armed_source: 'api',
  playing: true, title: 'Clair de Lune', label: 'Bedroom Bulb Speaker', positionSec: 42.5, durationSec: 300,
  ...over,
});
const QUEUE = { current: 1, items: [
  { index: 0, plexId: '111', title: 'One' },
  { index: 1, plexId: '222', title: 'Clair de Lune' },
  { index: 2, plexId: null, title: null },
] };

describe('mapLaneToSnapshot — what a remote needs', () => {
  it('a playing slot with null now_playing (title not loaded yet) is playing', () => {
    const { snapshot } = mapLaneToSnapshot(lane({ now_playing: null, title: null }), NOW);
    expect(snapshot.state).toBe('playing');
    expect(snapshot.currentItem).toEqual({ contentId: 'playback-hub:grey', format: 'audio', duration: 300 });
    expect(validateSessionSnapshot(snapshot).valid).toBe(true);
  });

  it('paused while playing is paused; nothing running is idle', () => {
    expect(mapLaneToSnapshot(lane({ now_playing: null, paused: true }), NOW).snapshot.state).toBe('paused');
    const idle = mapLaneToSnapshot(lane({ now_playing: null, playing: false }), NOW).snapshot;
    expect(idle.state).toBe('idle');
    expect(idle.position).toBe(0);
    expect(idle.currentItem).toBeNull();
  });

  it('carries playback seconds, duration and volume, and a playback rate of 1 with speed still locked', () => {
    const { snapshot } = mapLaneToSnapshot(lane(), NOW);
    expect(snapshot.position).toBe(42.5);
    expect(snapshot.currentItem.duration).toBe(300);
    expect(snapshot.config.volume).toBe(30);
    expect(snapshot.config.playbackRate).toBe(1);
    expect(snapshot.config.locked).toContain('rate');
  });

  it('publishes a rate of 1 for an idle speaker too, and for a rate the hub reports as junk', () => {
    for (const odd of [{ playing: false }, { playbackRate: 0 }, { playbackRate: NaN }, { playbackRate: null }]) {
      expect(mapLaneToSnapshot(lane(odd), NOW).snapshot.config.playbackRate, JSON.stringify(odd)).toBe(1);
    }
  });

  it('lists the hub queue with hub:<slot>:<index> ids and the current track', () => {
    const { snapshot } = mapLaneToSnapshot(lane(), NOW, QUEUE);
    expect(snapshot.queue).toEqual({ currentIndex: 1, upNextCount: 0, items: [
      { queueItemId: 'hub:5:0', contentId: 'plex:111', format: 'audio', title: 'One', thumbnail: '/api/v1/display/plex/111' },
      { queueItemId: 'hub:5:1', contentId: 'plex:222', format: 'audio', title: 'Clair de Lune', thumbnail: '/api/v1/display/plex/222' },
      { queueItemId: 'hub:5:2', contentId: 'playback-hub:grey:2', format: 'audio' },
    ] });
    expect(snapshot.currentItem).toMatchObject({ contentId: 'plex:222', queueItemId: 'hub:5:1', title: 'Clair de Lune', thumbnail: '/api/v1/display/plex/222' });
    expect(validateSessionSnapshot(snapshot).valid).toBe(true);
  });

  it('follows the live playlist position over the queue read', () => {
    const { snapshot } = mapLaneToSnapshot(lane({ playlist_pos: 0 }), NOW, QUEUE);
    expect(snapshot.queue.currentIndex).toBe(0);
    expect(snapshot.currentItem.contentId).toBe('plex:111');
  });

  it('without a queue read the playlist ref stands in for the track', () => {
    const { snapshot } = mapLaneToSnapshot(lane(), NOW);
    expect(snapshot.currentItem.contentId).toBe('plex:767429');
    expect(snapshot.queue.items).toEqual([]);
  });
});

describe('HubFleetBridge queue reads', () => {
  function rig() {
    const published = [];
    let handler;
    const realtimeGateway = {
      observeHubStatus: (h) => { handler = h; return () => {}; },
      publishDeviceState: (p) => published.push(p),
    };
    const clock = { t: 0, now() { return this.t; } };
    const reads = [];
    const queueSource = { getQueue: async (slot) => { reads.push(slot); return { ok: true, ...QUEUE }; } };
    const bridge = new HubFleetBridge({ realtimeGateway, clock, queueSource, logger: { info() {}, debug() {}, warn() {}, error() {} } });
    bridge.start();
    return { bridge, published, reads, clock, emit: (devices) => handler({ devices }) };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('uses catalog credits when only the queue identifies the playing file', async () => {
    const r = rig();
    const ids = [];
    r.bridge.attachTrackCredits(hubTrackCredits({ async getMetadata(id) {
      ids.push(id);
      return { MediaContainer: { Metadata: [{ type: 'track', grandparentTitle: 'Artist', parentTitle: 'Album' }] } };
    } }));
    r.emit([lane()]);
    await settle();
    expect(ids[0]).toBe('222');
    expect(r.published.at(-1).snapshot.currentItem).toMatchObject({ artist: 'Artist', album: 'Album' });
  });

  it('names tracks the hub knows only by file, now playing and in the queue, with one read', async () => {
    const r = rig();
    const asked = [];
    const names = { 111: 'Green Hill Zone', 222: 'Scrap Brain Zone' };
    const plex = { async getMetadata(ids) {
      asked.push(ids);
      return { MediaContainer: { Metadata: ids.split(',').map((id) => ({ type: 'track', ratingKey: id, title: names[id] })) } };
    } };
    r.bridge.attachQueueSource({ getQueue: async () => ({ ok: true, current: 1, items: [
      { index: 0, plexId: '111', title: null }, { index: 1, plexId: '222', title: '222.mp3' }, { index: 2, plexId: '333', title: 'Tagged' },
    ] }) });
    r.bridge.attachTrackCredits(hubTrackCredits(plex), null, hubTrackTitles(plex));
    const byFile = lane({ title: '222.mp3', now_playing: { queue: { source: 'plex', id: '9' }, title: '222.mp3' } });
    r.emit([byFile]);
    await settle();
    await settle();
    const { snapshot } = r.published.at(-1);
    expect(snapshot.currentItem.title).toBe('Scrap Brain Zone');
    expect(snapshot.queue.items.map((i) => i.title)).toEqual(['Green Hill Zone', 'Scrap Brain Zone', 'Tagged']);
    expect(JSON.stringify(r.published)).not.toContain('.mp3');
    r.clock.t += 60000;
    r.emit([byFile]);
    await settle();
    expect(asked.filter((ids) => ids.includes(','))).toEqual(['111,222']);
  });

  it('a failed title read leaves the queue unnamed and is not repeated at once', async () => {
    const r = rig();
    let reads = 0;
    r.bridge.attachQueueSource({ getQueue: async () => ({ ok: true, current: 0, items: [{ index: 0, plexId: '111', title: null }] }) });
    r.bridge.attachTrackCredits(async () => null, null, async () => { reads += 1; throw new Error('down'); });
    for (const playlist_pos of [0, 1, 2]) { r.emit([lane({ playlist_pos })]); await settle(); }
    expect(reads).toBe(1);
    expect(r.published.at(-1).snapshot.queue.items[0]).not.toHaveProperty('title');
  });

  const BLOCK = { terms: { unit: 'track' }, relations: { credits: [] }, art: { url: '/a', shape: 'square' } };
  const CREDITS = { artist: 'Artist', album: 'Album' };
  const metadata = { MediaContainer: { Metadata: [{ type: 'track', grandparentTitle: 'Artist', parentTitle: 'Album' }] } };
  const current = (r) => r.published.at(-1).snapshot.currentItem;

  it("a speaker's artist is published before its words, which follow when they land", async () => {
    const r = rig();
    let land;
    const plex = { getMetadata: async () => metadata, getItem: () => new Promise((resolve) => { land = resolve; }) };
    r.bridge.attachTrackCredits(hubTrackCredits(plex), hubTrackWords(plex, { describe: () => BLOCK }));
    r.emit([lane()]);
    await settle();
    expect(current(r)).toMatchObject(CREDITS);
    expect(current(r)).not.toHaveProperty('terms');
    // Transport and volume go on while the words are read.
    r.emit([lane({ paused: true, volume: 31 })]);
    expect(r.published.at(-1).snapshot).toMatchObject({ state: 'paused', config: { volume: 31 }, currentItem: CREDITS });
    land({ id: 'plex:222' });
    await settle();
    expect(r.published.at(-1).snapshot).toMatchObject({ state: 'paused', config: { volume: 31 }, currentItem: { ...CREDITS, ...BLOCK } });
    expect(validateSessionSnapshot(r.published.at(-1).snapshot).valid).toBe(true);
  });

  it('a track read that answers when its time is up still gives its words', async () => {
    const plex = { getItem: (id, { signal }) => new Promise((resolve) => {
      signal.addEventListener('abort', () => setTimeout(() => resolve({ id }), 10));
    }) };
    await expect(hubTrackWords(plex, { describe: () => BLOCK }, { timeoutMs: 5 })('222')).resolves.toEqual(BLOCK);
  });

  it('the words are given a short time, and a read that hangs is cancelled', async () => {
    let signal;
    const plex = { getItem: (_id, opts) => { signal = opts.signal; return new Promise(() => {}); } };
    await expect(hubTrackWords(plex, { describe: () => BLOCK }, { timeoutMs: 5 })('222')).resolves.toBeNull();
    expect(signal.aborted).toBe(true);
  });

  it.each([
    ['a failed read', { getItem: async () => { throw new Error('away'); }, describe: () => BLOCK }],
    ['a describe that throws', { getItem: async (id) => ({ id }), describe: () => { throw new Error('no words'); } }],
    ['an answer without words', { getItem: async () => null, describe: () => BLOCK }],
  ])('%s keeps the credits, and is tried again a few times and then no more', async (_name, { getItem, describe: describeItem }) => {
    const r = rig();
    const plex = { getMetadata: vi.fn(async () => metadata), getItem: vi.fn(getItem) };
    r.bridge.attachTrackCredits(hubTrackCredits(plex), hubTrackWords(plex, { describe: describeItem }));
    const poll = async () => { r.emit([lane()]); await settle(); };
    await poll();
    expect(current(r)).toMatchObject(CREDITS);
    r.clock.t = WORDS_RETRY_MS - 1;
    await poll();
    expect(plex.getItem).toHaveBeenCalledTimes(1);
    for (let i = 1; i < WORDS_MAX_TRIES + 4; i += 1) { r.clock.t = i * WORDS_RETRY_MS; await poll(); }
    expect(plex.getItem).toHaveBeenCalledTimes(WORDS_MAX_TRIES);
    expect(plex.getMetadata).toHaveBeenCalledTimes(1);
    expect(current(r)).toMatchObject(CREDITS);
    expect(current(r)).not.toHaveProperty('terms');
  });

  it('words that were missing are added when a later try has them, once', async () => {
    const r = rig();
    const words = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(BLOCK);
    r.bridge.attachTrackCredits(async () => CREDITS, words);
    r.emit([lane()]);
    await settle();
    for (const t of [1, 2, 3]) { r.clock.t = t * WORDS_RETRY_MS; r.emit([lane()]); await settle(); }
    expect(current(r)).toMatchObject({ ...CREDITS, ...BLOCK });
    expect(words.mock.calls.filter(([id]) => id === '222')).toHaveLength(2);
  });

  it('a skip to the track before or after shows its whole line at once, and asks for each track once', async () => {
    const r = rig();
    const asked = [];
    r.bridge.attachTrackCredits(async (id) => { asked.push(id); return { ...CREDITS, title: `T${id}` }; }, async () => BLOCK);
    r.emit([lane()]);
    await settle();
    r.emit([lane()]);
    await settle();
    r.emit([lane({ playlist_pos: 0, trackId: '111' })]);
    expect(current(r)).toMatchObject({ contentId: 'plex:111', artist: CREDITS.artist, album: CREDITS.album, ...BLOCK });
    await settle();
    expect(asked.sort()).toEqual([...new Set(asked)]);
  });

  it("words that land after a skip are not put on the next track", async () => {
    const r = rig();
    let finish;
    r.bridge.attachTrackCredits(async (id) => ({ artist: id }), (id) => (id === '111' ? new Promise((resolve) => { finish = resolve; }) : null));
    r.emit([lane({ trackId: '111' })]);
    await settle();
    r.emit([lane({ trackId: '222' })]);
    await settle();
    finish(BLOCK);
    await settle();
    r.emit([lane({ trackId: '222', paused: true })]);
    expect(current(r).artist).toBe('222');
    expect(current(r)).not.toHaveProperty('terms');
  });

  const other = lane({ color: 'blue', position: 6, trackId: '111' });

  it.each(['credits', 'words', 'queue'])('a speaker that left the hub is not published again when its %s land', async (late) => {
    const r = rig();
    const finish = [];
    const hold = (value) => new Promise((resolve) => { finish.push(() => resolve(value)); });
    const answer = (name, value) => (late === name ? hold(value) : value);
    r.bridge.attachQueueSource({ getQueue: (slot) => (slot === 5 ? answer('queue', { ok: true, ...QUEUE }) : { ok: true, items: [] }) });
    r.bridge.attachTrackCredits((id) => (id === '222' ? answer('credits', CREDITS) : CREDITS), (id) => (id === '222' ? answer('words', BLOCK) : BLOCK));
    r.emit([lane({ trackId: '222' }), other]);
    await settle();
    expect(finish).toHaveLength(1);
    r.emit([other]);
    const before = r.published.filter((p) => p.deviceId.endsWith('grey')).length;
    finish[0]();
    await settle();
    expect(r.published.filter((p) => p.deviceId.endsWith('grey'))).toHaveLength(before);
  });

  it.each(['credits', 'words'])('an emptied hub does not publish a speaker again when its %s land', async (late) => {
    const r = rig();
    const finish = [];
    const hold = (value) => new Promise((resolve) => { finish.push(() => resolve(value)); });
    r.bridge.attachTrackCredits(() => (late === 'credits' ? hold(CREDITS) : CREDITS), () => (late === 'words' ? hold(BLOCK) : BLOCK));
    r.emit([lane({ trackId: '222' })]);
    await settle();
    expect(finish).toHaveLength(1);
    r.emit([]);
    const before = r.published.length;
    finish[0]();
    await settle();
    expect(r.published).toHaveLength(before);
  });

  it.each([
    ['empty', []],
    ['with a lane it cannot name', [other, {}]],
    ['malformed', undefined],
  ])('a status that is %s takes no speaker\'s credits away', async (_name, devices) => {
    const r = rig();
    const reads = [];
    r.bridge.attachTrackCredits((id) => { reads.push(id); return CREDITS; }, () => BLOCK);
    r.emit([lane({ trackId: '222' }), other]);
    await settle();
    r.emit(devices);
    r.emit([lane({ trackId: '222', paused: true }), other]);
    expect(r.published.findLast((p) => p.deviceId.endsWith('grey')).snapshot.currentItem).toMatchObject({ ...CREDITS, ...BLOCK });
    await settle();
    expect(reads).toEqual(['222', '111']);
  });

  it('reports paused speed without unlocking speed commands', () => {
    const { snapshot } = mapLaneToSnapshot(lane({ paused: true, playbackRate: 1.25 }), NOW);
    expect(snapshot.config.playbackRate).toBe(1.25);
    expect(snapshot.config.locked).toContain('rate');
  });

  it('keeps the latest credits across polls and ignores a late reply after a skip', async () => {
    const r = rig();
    const reads = [];
    let finish;
    r.bridge.attachTrackCredits(id => {
      reads.push(id);
      if (id === '111') return new Promise(resolve => { finish = resolve; });
      return { artist: 'Artist', album: 'Album' };
    });
    r.emit([lane({ trackId: '111' })]);
    await settle();
    r.emit([lane({ trackId: '222' })]);
    await settle();
    finish({ artist: 'Previous' });
    await settle();
    r.emit([lane({ trackId: '222', paused: true })]);
    expect(reads.slice(0, 2)).toEqual(['111', '222']);
    expect(r.published.at(-1).snapshot.currentItem).toMatchObject({ artist: 'Artist', album: 'Album' });
  });

  it('reads the queue once, re-publishes with it, and reads again on a track change or after 15 s', async () => {
    const r = rig();
    r.emit([lane()]);
    expect(r.reads).toEqual([5]);
    await settle();
    const last = r.published.at(-1).snapshot;
    expect(last.queue.items).toHaveLength(3);
    expect(last.currentItem.contentId).toBe('plex:222');

    r.clock.t = 3000; r.emit([lane()]);
    expect(r.reads).toHaveLength(1);
    r.clock.t = 6000; r.emit([lane({ playlist_pos: 2 })]);
    expect(r.reads).toHaveLength(2);
    await settle();
    r.clock.t = 21000; r.emit([lane({ playlist_pos: 2 })]);
    expect(r.reads).toHaveLength(3);
  });

  it('does not read an idle slot, and without a source publishes an empty queue', async () => {
    const r = rig();
    r.emit([lane({ now_playing: null, playing: false })]);
    expect(r.reads).toHaveLength(0);
    r.bridge.attachQueueSource(null);
    r.emit([lane()]);
    await settle();
    expect(r.published.at(-1).snapshot.queue.items).toEqual([]);
  });
});

describe('HubFleetBridge publish cadence while playing', () => {
  function rig() {
    const published = [];
    let handler;
    const clock = { t: 0, now() { return this.t; } };
    const bridge = new HubFleetBridge({
      realtimeGateway: { observeHubStatus: (h) => { handler = h; return () => {}; }, publishDeviceState: (p) => published.push(p) },
      clock, logger: { info() {}, debug() {}, warn() {}, error() {} },
    });
    bridge.start();
    return { published, clock, emit: (l) => handler({ devices: [l] }) };
  }

  it('uses reported speed for progress and publishes a rate change immediately', () => {
    const r = rig();
    r.emit(lane({ playbackRate: 2 }));
    r.clock.t = 9000;
    r.emit(lane({ playbackRate: 2, positionSec: 60.5 }));
    expect(r.published).toHaveLength(1);
    r.emit(lane({ playbackRate: 1, positionSec: 60.5 }));
    expect(r.published.at(-1).reason).toBe('change');
  });

  it('a playhead moving as expected publishes only on the 10 s heartbeat, each with a fresh position', () => {
    const r = rig();
    for (let t = 0; t <= 30000; t += 3000) {
      r.clock.t = t;
      r.emit(lane({ positionSec: 42.5 + t / 1000 }));
    }
    // 11 status ticks over 30 s: published at 0, then the heartbeats at 12 s and 24 s.
    expect(r.published.map((p) => p.reason)).toEqual(['initial', 'heartbeat', 'heartbeat']);
    expect(r.published.map((p) => p.snapshot.position)).toEqual([42.5, 54.5, 66.5]);
    expect(r.published.at(-1).snapshot.meta.updatedAt).toBe(new Date(24000).toISOString());
  });

  it('a frozen playhead is not a seek: it rides the heartbeat', () => {
    const r = rig();
    for (let t = 0; t <= 9000; t += 3000) { r.clock.t = t; r.emit(lane()); }
    expect(r.published.map((p) => p.reason)).toEqual(['initial']);
  });

  it('a position the hub did not say is marked not known, and is no seek to the beginning', () => {
    const r = rig();
    r.emit(lane());
    r.clock.t = 3000; r.emit(lane({ positionSec: null }));
    r.clock.t = 6000; r.emit(lane({ positionSec: null }));
    r.clock.t = 9000; r.emit(lane({ positionSec: 51.5 }));
    expect(r.published.map((p) => p.snapshot.positionKnown)).toEqual([undefined]);
    r.clock.t = 12000; r.emit(lane({ positionSec: null }));
    expect(r.published.at(-1).snapshot).toMatchObject({ position: 0, positionKnown: false });
    expect(validateSessionSnapshot(r.published.at(-1).snapshot).valid).toBe(true);
  });

  it('after a report with no position, the first one read publishes at once', () => {
    const r = rig();
    r.emit(lane({ positionSec: null }));
    r.clock.t = 3000; r.emit(lane({ positionSec: 51.5 }));
    expect(r.published.map((p) => p.snapshot.position)).toEqual([0, 51.5]);
  });

  it('a seek, a pause or a volume change publishes at once', () => {
    const r = rig();
    r.emit(lane());
    r.clock.t = 3000; r.emit(lane({ positionSec: 120 }));
    r.clock.t = 6000; r.emit(lane({ positionSec: 123, paused: true }));
    r.clock.t = 9000; r.emit(lane({ positionSec: 123, paused: true, volume: 50 }));
    r.clock.t = 12000; r.emit(lane({ positionSec: 123, paused: true, volume: 50 }));
    expect(r.published.map((p) => p.reason)).toEqual(['initial', 'change', 'change', 'change']);
    expect(r.published[1].snapshot.position).toBe(120);
  });

  it('a speaker snapshot locks every lockable control', () => {
    const { snapshot } = mapLaneToSnapshot(lane(), NOW);
    expect(snapshot.config.locked).toEqual(['shuffle', 'repeat', 'queueEdit', 'rate', 'subtitles', 'input']);
    expect(validateSessionSnapshot(snapshot).valid).toBe(true);
  });

  it('the track id from the hub status names the track before any queue read', () => {
    const { snapshot } = mapLaneToSnapshot(lane({ trackId: '582033' }), NOW);
    expect(snapshot.currentItem.contentId).toBe('plex:582033');
  });
});

describe('HubFleetBridge queue read lands later', () => {
  it('re-publishes the lane where the player has got to by then, never back where it was read', async () => {
    const published = [];
    let handler;
    let resolveQueue;
    const clock = { t: 1000, now() { return this.t; } };
    const bridge = new HubFleetBridge({
      realtimeGateway: { observeHubStatus: (h) => { handler = h; return () => {}; }, publishDeviceState: (p) => published.push(p) },
      clock, logger: { info() {}, debug() {}, warn() {}, error() {} },
      queueSource: { getQueue: () => new Promise((r) => { resolveQueue = r; }) },
    });
    bridge.start();
    handler({ devices: [lane()] });
    clock.t = 2500; // the queue answers 1.5 s later
    resolveQueue({ ok: true, ...QUEUE });
    await new Promise((r) => setTimeout(r, 0));
    const last = published.at(-1);
    expect(last.snapshot.queue.items).toHaveLength(3);
    expect(last.snapshot.position).toBe(44);
    expect(last.snapshot.meta.updatedAt).toBe(new Date(2500).toISOString()); // the moment that position is for
  });
});
