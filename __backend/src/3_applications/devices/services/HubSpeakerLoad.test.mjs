import { describe, expect, it, vi } from 'vitest';
import { HubSpeakerLoad, speakerHandoffRequest, CONFIRM_TIMEOUT_MS, LINK_CEILING_MS } from './HubSpeakerLoad.mjs';

const DEVICE = { type: 'speaker' };
const DEVICE_ID = 'speaker-test';

const CAST_QUERY = {
  queue: 'plex:617243', startItem: 'plex:617794', startSeconds: '7.3', clearRest: 'true', moveId: 'm1',
};

function setup(supports = {}) {
  const sendHubCommand = { execute: vi.fn().mockResolvedValue({ applied: ['test'], skipped: [] }), supports };
  const logger = { info: vi.fn(), warn: vi.fn() };
  const load = new HubSpeakerLoad({ sendHubCommand, clock: { now: () => 1000 }, logger });
  const run = (query) => load.load(DEVICE_ID, query, {
    device: DEVICE, dispatchId: 'd1', startTime: 900, emit: vi.fn(),
  });
  const startLog = () => logger.info.mock.calls.find(([name]) => name === 'wake-and-load.hub-speaker.start')?.[1];
  const notSent = () => logger.warn.mock.calls.filter(([name]) => name === 'wake-and-load.hub-speaker.intent-not-sent');
  return { sendHubCommand, run, startLog, notSent };
}

describe('HubSpeakerLoad honors the cast intent', () => {
  it('starts at the chosen item and offset when the hub supports start', async () => {
    const { sendHubCommand, run, startLog } = setup({ start: true });
    const result = await run(CAST_QUERY);
    expect(result.ok).toBe(true);
    expect(sendHubCommand.execute).toHaveBeenCalledWith(expect.objectContaining({
      action: 'play', target: 'test', contentId: 'plex:617243', start: 'plex:617794', startSeconds: 7.3,
    }));
    expect(startLog()).toMatchObject({ start: 'plex:617794', startSeconds: 7.3, repeat: null });
  });

  it('sends neither start nor startSeconds when the hub does not support start', async () => {
    const { sendHubCommand, run } = setup({});
    await run(CAST_QUERY);
    const sent = sendHubCommand.execute.mock.calls[0][0];
    expect(sent).not.toHaveProperty('start');
    expect(sent).not.toHaveProperty('startSeconds');
  });

  it('sends repeat only when the hub supports repeat', async () => {
    const query = { ...CAST_QUERY, repeat: 'one' };
    const without = setup({ start: true });
    await without.run(query);
    expect(without.sendHubCommand.execute.mock.calls[0][0]).not.toHaveProperty('repeat');

    const withRepeat = setup({ start: true, repeat: true });
    await withRepeat.run(query);
    expect(withRepeat.sendHubCommand.execute.mock.calls[0][0]).toMatchObject({ repeat: 'one' });
    expect(withRepeat.startLog()).toMatchObject({ repeat: 'one' });
  });

  it('drops a start item the hub cannot play', async () => {
    const { sendHubCommand, run } = setup({ start: true });
    await run({ queue: 'plex:617243', startItem: 'file:abc' });
    expect(sendHubCommand.execute.mock.calls[0][0]).not.toHaveProperty('start');
  });

  it('warns once when the hub cannot take the start, offset or repeat asked for', async () => {
    const { run, notSent } = setup({});
    await run({ ...CAST_QUERY, repeat: 'one' });
    expect(notSent()).toHaveLength(1);
    const [, fields] = notSent()[0];
    expect(fields.dropped).toEqual(['start', 'startSeconds', 'repeat']);
    // Which fields, never what they named.
    expect(JSON.stringify(fields)).not.toMatch(/617794|617243/);
  });

  it('names only the field the hub cannot take', async () => {
    const { run, notSent } = setup({ start: true });
    await run({ ...CAST_QUERY, repeat: 'all' });
    expect(notSent()).toHaveLength(1);
    expect(notSent()[0][1].dropped).toEqual(['repeat']);
  });

  it('no warning when the hub takes everything asked, or nothing was asked', async () => {
    const supported = setup({ start: true, repeat: true });
    await supported.run({ ...CAST_QUERY, repeat: 'one' });
    expect(supported.notSent()).toHaveLength(0);
    const plain = setup({});
    await plain.run({ queue: 'plex:617243' });
    expect(plain.notSent()).toHaveLength(0);
  });

  it('keeps shuffle as asked', async () => {
    const { sendHubCommand, run } = setup({ start: true });
    await run({ queue: 'plex:617243', shuffle: '1' });
    expect(sendHubCommand.execute.mock.calls[0][0]).toMatchObject({ shuffle: true });
  });
});

describe('A move onto a speaker carries repeat and the spot', () => {
  // The session snapshot a hand-off sends (useHandOff/screenMove adopt load).
  const session = (config = {}, position = 42.5) => ({
    state: 'playing', position,
    currentItem: { contentId: 'plex:617794', containerContentId: 'plex:617243' },
    queue: { currentIndex: 1, items: [
      { contentId: 'plex:617793', containerContentId: 'plex:617243' },
      { contentId: 'plex:617794', containerContentId: 'plex:617243' },
    ] },
    config: { shuffle: false, repeat: 'off', ...config },
  });

  it('reads repeat, the current item and its offset from the session', () => {
    expect(speakerHandoffRequest(session({ repeat: 'one' }))).toEqual({
      contentId: 'plex:617243', kind: 'handoff', start: 'plex:617794', startSeconds: 42.5, repeat: 'one',
    });
  });

  it('a spot that was not read is not sent as the beginning', () => {
    expect(speakerHandoffRequest({ ...session({}, 0), positionKnown: false })).not.toHaveProperty('startSeconds');
  });

  it('sends them to a hub that supports start and repeat', async () => {
    const sendHubCommand = { execute: vi.fn().mockResolvedValue({ applied: ['test'], skipped: [] }), supports: { start: true, repeat: true } };
    const load = new HubSpeakerLoad({ sendHubCommand, clock: { now: () => 1000 }, logger: { info: vi.fn(), warn: vi.fn() } });
    const result = await load.load(DEVICE_ID, {}, {
      device: DEVICE, dispatchId: 'd1', startTime: 900, emit: vi.fn(), adoptSnapshot: session({ repeat: 'all' }),
    });
    expect(result.ok).toBe(true);
    expect(sendHubCommand.execute).toHaveBeenCalledWith(expect.objectContaining({
      contentId: 'plex:617243', start: 'plex:617794', startSeconds: 42.5, repeat: 'all',
    }));
  });

  it('leaves out an unknown repeat mode and a spot that is not a number', () => {
    const request = speakerHandoffRequest(session({ repeat: 'sometimes' }, null));
    expect(request).not.toHaveProperty('repeat');
    expect(request).not.toHaveProperty('startSeconds');
  });
});

describe('HubSpeakerLoad refusals', () => {
  it.each([
    ['nothing-to-play', {}],
    ['no-queue', { queue: 'plex:617243', op: 'add' }],
    ['unsupported-source', { queue: 'file:abc' }],
  ])('refuses %s', async (refusal, query) => {
    const { sendHubCommand, run } = setup({ start: true });
    const result = await run(query);
    expect(result.ok).toBe(false);
    expect(result.refusal).toBe(refusal);
    expect(sendHubCommand.execute).not.toHaveBeenCalled();
  });
});

// After the hub takes a cast, the speaker's own published state narrates it
// (link → fetch → start) and lands it on `playback: confirmed` once the lane
// sounds the requested item, or `failed: not-sounding` after 30 s.
describe('HubSpeakerLoad watches a delivered cast until the speaker sounds it', () => {
  const sounding = (current, { title, queue = [], lane = {} } = {}) => ({
    sessionId: 'playback-hub-test', state: 'playing', position: 0,
    currentItem: { contentId: current, format: 'audio', ...(title ? { title } : {}) },
    queue: { items: queue.map((contentId, i) => ({ queueItemId: `hub:4:${i}`, contentId, format: 'audio' })), currentIndex: 0, upNextCount: 0 },
    config: {},
    lane: { code: 'playing', detail: title ?? '', linked: true, sinkLive: true, dispatchId: null, ...lane },
  });
  const idle = (lane) => ({
    sessionId: 'playback-hub-test', state: 'idle', position: 0, currentItem: null,
    queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: {},
    lane: { code: 'idle', detail: '', linked: true, sinkLive: false, dispatchId: null, ...lane },
  });
  const reconnecting = (detail) => idle({ code: 'absent', detail, linked: false });

  function watchSetup({ supports = { start: true }, refreshHubStatus = null } = {}) {
    let t = 1_000_000;
    const clock = { now: () => t };
    const timers = [];
    const after = vi.fn((ms, fn) => {
      const timer = { at: t + ms, fn, cancelled: false, fired: false };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    });
    const advance = (ms) => {
      // Timers fire in time order, each at its own time (a timer set while firing counts from then).
      const until = t + ms;
      for (;;) {
        const due = timers.filter((x) => !x.cancelled && !x.fired && x.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        t = Math.max(t, due.at); due.fired = true; due.fn();
      }
      t = until;
    };
    const listeners = new Set();
    const observe = vi.fn((listener) => { listeners.add(listener); return () => listeners.delete(listener); });
    const publish = (snapshot, extra = {}) => {
      for (const listener of [...listeners]) {
        listener({ topic: 'device-state', deviceId: DEVICE_ID, snapshot, reason: 'change', ts: new Date(t).toISOString(), ...extra });
      }
    };
    const sendHubCommand = { execute: vi.fn().mockResolvedValue({ applied: ['test'], skipped: [] }), supports };
    const logger = { info: vi.fn(), warn: vi.fn() };
    const load = new HubSpeakerLoad({ sendHubCommand, refreshHubStatus, clock, logger });
    const events = [];
    // What the speaker last published before the cast (the liveness snapshot).
    let baseline = null;
    const current = vi.fn(() => baseline);
    const setBaseline = (snapshot) => { baseline = snapshot; };
    const cast = (query, { dispatchId = 'd1', requirePlaybackConfirmation = false, watch = { observe, after, current } } = {}) =>
      load.load(DEVICE_ID, query, {
        device: DEVICE, dispatchId, startTime: t, requirePlaybackConfirmation, watch,
        emit: (step, status, extra = {}) => events.push({ dispatchId, step, status, ...extra }),
      });
    const after_ = (dispatchId = 'd1') => {
      const mine = events.filter((e) => e.dispatchId === dispatchId);
      return mine.slice(mine.findIndex((e) => e.step === 'load' && e.status === 'done') + 1);
    };
    const live = () => timers.filter((x) => !x.cancelled && !x.fired).length;
    return { load, cast, publish, advance, events, after: after_, listeners, live, logger, sendHubCommand, observe, setBaseline, current };
  }
  const steps = (events) => events.map((e) => `${e.step}:${e.status}`);
  const QUERY = { queue: 'plex:617243', startItem: '617794' };

  it('narrates link (in the hub\'s words), fetch and start, then confirms the requested start item', async () => {
    const w = watchSetup();
    const result = await w.cast(QUERY);
    expect(result).toMatchObject({ ok: true, hubAck: 'applied' });
    w.advance(1000); w.publish(reconnecting('reconnecting — 1 try failed, next in 12 s'));
    w.advance(3000); w.publish(reconnecting('reconnecting — 1 try failed, next in 12 s'));
    w.advance(3000); w.publish(idle());
    w.advance(3000); w.publish(sounding('plex:617794', { title: 'Track two', lane: { code: 'absent', linked: false, sinkLive: false, detail: 'reconnecting' } }));
    w.advance(1000); w.publish(sounding('plex:617794', { title: 'Track two', queue: ['plex:617793', 'plex:617794'] }));
    expect(steps(w.after())).toEqual([
      'link:running', 'link:done', 'fetch:running', 'link:running', 'link:done', 'fetch:done', 'start:done', 'playback:confirmed',
    ]);
    expect(w.after()[0].detail).toBe('reconnecting — 1 try failed, next in 12 s');
    expect(w.after().at(-1)).toMatchObject({ contentId: 'plex:617794', matchedBy: 'start-item' });
    expect(w.listeners.size).toBe(0);
    expect(w.live()).toBe(0);
    w.advance(60_000);
    expect(steps(w.after()).filter((s) => s.startsWith('playback'))).toEqual(['playback:confirmed']);
  });

  it('a lane playing another item never confirms, and fails not-sounding at 30 s naming what plays', async () => {
    const w = watchSetup();
    await w.cast(QUERY);
    w.advance(2000); w.publish(sounding('plex:617795', { title: 'Another track' }));
    w.advance(27_999);
    expect(steps(w.after())).not.toContain('playback:failed');
    expect(steps(w.after())).not.toContain('playback:confirmed');
    w.advance(1);
    const failed = w.after().at(-1);
    expect(failed).toMatchObject({ step: 'playback', status: 'failed', error: 'not-sounding' });
    expect(failed.detail).toMatch(/Another track/);
    expect(failed.detail).toMatch(/plex:617795/);
    expect(failed.playing).toEqual({ contentId: 'plex:617795', title: 'Another track' });
    // Still watched for a late start until the ceiling, then gone.
    expect(w.listeners.size).toBe(1);
    w.advance(LINK_CEILING_MS);
    expect(w.listeners.size).toBe(0);
  });

  it('the failure carries the hub\'s last link words when the speaker never connected', async () => {
    const w = watchSetup();
    await w.cast(QUERY);
    w.publish(reconnecting('reconnecting — 3 tries failed, next in 4 s'));
    w.advance(LINK_CEILING_MS);
    const failed = w.after().at(-1);
    expect(failed).toMatchObject({ step: 'playback', status: 'failed', error: 'not-sounding' });
    expect(failed.detail).toMatch(/reconnecting — 3 tries failed/);
    expect(failed.hubStatus).toEqual({ code: 'absent', detail: 'reconnecting — 3 tries failed, next in 4 s' });
  });

  it('refreshes only during confirmation and cancels the earlier poll on replacement', async () => {
    const refreshHubStatus = vi.fn();
    const w = watchSetup({ refreshHubStatus });
    await w.cast(QUERY, { requirePlaybackConfirmation: true });
    w.advance(600);
    expect(refreshHubStatus).toHaveBeenCalledTimes(1);
    await w.cast(QUERY, { dispatchId: 'd2', requirePlaybackConfirmation: true });
    w.advance(600);
    expect(refreshHubStatus).toHaveBeenCalledTimes(2);
    w.publish(sounding('plex:617794', { lane: { dispatchId: 'd2', dispatchPhase: 'started', trackId: '617794' } }));
    expect(w.live()).toBe(0);
  });

  it('a lane that names another dispatch never confirms this one', async () => {
    const w = watchSetup();
    await w.cast(QUERY, { dispatchId: 'd1', requirePlaybackConfirmation: true });
    w.publish(sounding('plex:617794', { lane: { dispatchId: 'd-other' } }));
    expect(steps(w.after('d1'))).not.toContain('playback:confirmed');
    w.publish(sounding('plex:617794', { lane: { dispatchId: 'd1', dispatchPhase: 'started', trackId: '617794' } }));
    expect(steps(w.after('d1'))).toContain('playback:confirmed');
  });

  it('an unsure replay, an aged snapshot, a sink not live, or a state from before delivery never confirms', async () => {
    const w = watchSetup();
    await w.cast(QUERY);
    w.publish(sounding('plex:617794'), { reason: 'unsure' });
    w.publish(sounding('plex:617794'), { reason: 'heartbeat', ageMs: 4000 });
    w.publish(sounding('plex:617794'), { ts: new Date(1_000_000 - 1).toISOString() });
    w.publish(sounding('plex:617794'), { ts: undefined });
    w.publish(sounding('plex:617794'), { ts: 'not a time' });
    w.publish(sounding('plex:617794', { lane: { sinkLive: false } }));
    w.publish({ ...sounding('plex:617794'), state: 'paused' });
    expect(steps(w.after())).not.toContain('playback:confirmed');
    w.publish(sounding('plex:617794'), { reason: 'heartbeat' });
    expect(steps(w.after())).toContain('playback:confirmed');
  });

  it('with no start item, confirms on the first item of the cast\'s queue (or the container itself)', async () => {
    const w = watchSetup();
    await w.cast({ queue: 'plex:617243' });
    w.publish(sounding('plex:617794', { queue: ['plex:617793', 'plex:617794'] }));
    expect(steps(w.after())).not.toContain('playback:confirmed');
    w.publish(sounding('plex:617793', { queue: ['plex:617793', 'plex:617794'] }));
    expect(w.after().at(-1)).toMatchObject({ step: 'playback', status: 'confirmed', matchedBy: 'first-item' });

    const older = watchSetup();
    await older.cast({ queue: 'plex:617243' });
    older.publish(sounding('plex:617243'));
    expect(older.after().at(-1)).toMatchObject({ step: 'playback', status: 'confirmed', matchedBy: 'container' });
  });

  it('a start item the hub cannot honour is not required: the first item confirms', async () => {
    const w = watchSetup({ supports: {} });
    await w.cast(QUERY);
    w.publish(sounding('plex:617793', { queue: ['plex:617793', 'plex:617794'] }));
    expect(w.after().at(-1)).toMatchObject({ step: 'playback', status: 'confirmed', matchedBy: 'first-item' });
  });

  it('a second cast to the speaker supersedes the first: it stops waiting and never flips later', async () => {
    const w = watchSetup();
    await w.cast(QUERY, { dispatchId: 'd1' });
    await w.cast({ queue: 'plex:617243', startItem: '617795' }, { dispatchId: 'd2' });
    expect(w.listeners.size).toBe(1);
    w.publish(sounding('plex:617794'));
    w.advance(30_000);
    expect(steps(w.after('d1'))).toEqual([]);
    expect(w.after('d2').at(-1)).toMatchObject({ step: 'playback', status: 'failed', error: 'not-sounding' });
  });

  it('a newer cast the hub refuses leaves the earlier cast watched: it still confirms', async () => {
    const w = watchSetup();
    await w.cast(QUERY, { dispatchId: 'd1' });
    w.sendHubCommand.execute.mockResolvedValueOnce({ applied: [], skipped: [{ color: 'test', reason: 'contention' }] });
    const refused = await w.cast({ queue: 'plex:617243', startItem: '617795' }, { dispatchId: 'd2' });
    expect(refused.ok).toBe(false);
    expect(w.listeners.size).toBe(1);
    w.publish(sounding('plex:617794'));
    expect(w.after('d1').at(-1)).toMatchObject({ step: 'playback', status: 'confirmed', contentId: 'plex:617794' });
    expect(w.live()).toBe(0);
  });

  it('a newer load that is refused before sending, or whose send throws, leaves the earlier watch', async () => {
    const w = watchSetup();
    await w.cast(QUERY, { dispatchId: 'd1' });
    await w.cast({ queue: 'plex:617243', op: 'add' }, { dispatchId: 'd2' });
    w.sendHubCommand.execute.mockRejectedValueOnce(new Error('socket hang up'));
    await w.cast(QUERY, { dispatchId: 'd3' });
    expect(w.listeners.size).toBe(1);
    w.publish(sounding('plex:617794'));
    expect(w.after('d1').at(-1)).toMatchObject({ step: 'playback', status: 'confirmed' });
  });

  it('the earlier watch runs on while the newer cast is in flight, and ends silently once it is delivered', async () => {
    const w = watchSetup();
    await w.cast(QUERY, { dispatchId: 'd1' });
    let deliver;
    w.sendHubCommand.execute.mockImplementationOnce(() => new Promise((resolve) => { deliver = resolve; }));
    const pending = w.cast({ queue: 'plex:617243', startItem: '617795' }, { dispatchId: 'd2', watch: null });
    await Promise.resolve();
    expect(w.listeners.size).toBe(1);
    deliver({ applied: ['test'], skipped: [] });
    await pending;
    expect(w.listeners.size).toBe(0);
    expect(w.live()).toBe(0);
    w.publish(sounding('plex:617794'));
    w.advance(LINK_CEILING_MS);
    expect(steps(w.after('d1'))).toEqual([]);
  });

  it('stop() ends every watch: no timer left, no listener, nothing reported', async () => {
    const w = watchSetup();
    await w.cast(QUERY);
    expect(w.live()).toBe(1);
    w.load.stop();
    expect(w.live()).toBe(0);
    expect(w.listeners.size).toBe(0);
    w.advance(60_000);
    expect(w.after()).toEqual([]);
  });

  it('the cast result is the same with or without confirmation asked, and with or without a watch', async () => {
    const a = watchSetup();
    const b = watchSetup();
    const c = watchSetup();
    const plain = await a.cast(QUERY, { watch: null });
    const watched = await b.cast(QUERY);
    const confirming = await c.cast(QUERY, { requirePlaybackConfirmation: true });
    expect(watched).toEqual(plain);
    expect(confirming).toEqual(plain);
    expect(a.observe).not.toHaveBeenCalled();
    expect(steps(a.after())).toEqual([]);
  });

  it('a refused cast is not watched', async () => {
    const w = watchSetup();
    w.sendHubCommand.execute.mockResolvedValue({ applied: [], skipped: [{ color: 'test', reason: 'contention' }] });
    const result = await w.cast(QUERY);
    expect(result.ok).toBe(false);
    expect(w.observe).not.toHaveBeenCalled();
    expect(w.live()).toBe(0);
  });
  describe('a late-sounding cast and the 90 s ceiling', () => {
    it('a speaker that reconnects at 40 s lands on confirmed, with no failure first', async () => {
      const w = watchSetup();
      await w.cast(QUERY);
      for (let at = 0; at < 39_000; at += 3000) { w.publish(reconnecting(`reconnecting — try ${at}`)); w.advance(3000); }
      expect(steps(w.after())).not.toContain('playback:failed');
      w.advance(1000); w.publish(idle());
      w.advance(2000); w.publish(sounding('plex:617794'));
      expect(steps(w.after()).filter((x) => x.startsWith('playback'))).toEqual(['playback:confirmed']);
      expect(w.live()).toBe(0);
      expect(w.listeners.size).toBe(0);
    });

    it('a speaker still reconnecting at the ceiling fails then, with the hub words, and the watch is gone', async () => {
      const w = watchSetup();
      await w.cast(QUERY);
      w.publish(reconnecting('reconnecting — 9 tries failed'));
      w.advance(LINK_CEILING_MS - 1);
      expect(steps(w.after())).not.toContain('playback:failed');
      w.advance(1);
      expect(w.after().at(-1)).toMatchObject({ step: 'playback', status: 'failed', error: 'not-sounding' });
      expect(w.after().at(-1).detail).toMatch(/9 tries failed/);
      expect(w.live()).toBe(0);
      expect(w.listeners.size).toBe(0);
    });

    it('linked, another item playing: fails at exactly 30 s, never confirms after, and the watch ends at the ceiling', async () => {
      const w = watchSetup();
      await w.cast(QUERY);
      w.publish(sounding('plex:617795', { title: 'Another track' }));
      w.advance(CONFIRM_TIMEOUT_MS - 1);
      expect(steps(w.after())).not.toContain('playback:failed');
      w.advance(1);
      expect(w.after().at(-1)).toMatchObject({ step: 'playback', status: 'failed', error: 'not-sounding' });
      w.advance(20_000); w.publish(sounding('plex:617795', { title: 'Another track' }));
      expect(w.listeners.size).toBe(1);
      w.advance(LINK_CEILING_MS - CONFIRM_TIMEOUT_MS - 20_000);
      expect(w.live()).toBe(0);
      expect(w.listeners.size).toBe(0);
      w.publish(sounding('plex:617794'));
      expect(steps(w.after()).filter((x) => x.startsWith('playback'))).toEqual(['playback:failed']);
    });

    it('linked but not sounding at 30 s fails, then sounding at 50 s corrects it to confirmed, once', async () => {
      const w = watchSetup();
      await w.cast(QUERY);
      w.publish(idle());
      w.advance(CONFIRM_TIMEOUT_MS);
      expect(w.after().at(-1)).toMatchObject({ step: 'playback', status: 'failed' });
      w.advance(20_000); w.publish(sounding('plex:617794'));
      w.publish(sounding('plex:617794'));
      expect(steps(w.after()).filter((x) => x.startsWith('playback'))).toEqual(['playback:failed', 'playback:confirmed']);
      expect(w.live()).toBe(0);
      expect(w.listeners.size).toBe(0);
    });

    it('a newer cast during the grace silences the older one', async () => {
      const w = watchSetup();
      await w.cast(QUERY, { dispatchId: 'd1' });
      w.publish(idle());
      w.advance(CONFIRM_TIMEOUT_MS);
      expect(steps(w.after('d1'))).toContain('playback:failed');
      await w.cast(QUERY, { dispatchId: 'd2' });
      w.advance(1000); w.publish(sounding('plex:617794'));
      expect(steps(w.after('d1')).filter((x) => x.startsWith('playback'))).toEqual(['playback:failed']);
      expect(w.after('d2').at(-1)).toMatchObject({ step: 'playback', status: 'confirmed' });
      expect(w.live()).toBe(0);
    });

    it('stop() during the grace ends it', async () => {
      const w = watchSetup();
      await w.cast(QUERY);
      w.publish(idle());
      w.advance(CONFIRM_TIMEOUT_MS);
      w.load.stop();
      expect(w.live()).toBe(0);
      expect(w.listeners.size).toBe(0);
    });
  });

  describe('a cast with no start item is never confirmed by the playlist that was already playing', () => {
    const OLD = ['plex:700001', 'plex:700002'];
    const NEW = ['plex:617793', 'plex:617794'];

    it('old album still on its first track: not confirmed until the new queue shows, then confirmed', async () => {
      const w = watchSetup();
      w.setBaseline(sounding('plex:700001', { queue: OLD }));
      await w.cast({ queue: 'plex:617243' });
      expect(w.current).toHaveBeenCalled();
      w.advance(1000); w.publish(sounding('plex:700001', { queue: OLD }));
      expect(steps(w.after())).not.toContain('playback:confirmed');
      w.advance(3000); w.publish(sounding('plex:617793', { queue: NEW }));
      expect(w.after().at(-1)).toMatchObject({ step: 'playback', status: 'confirmed', matchedBy: 'first-item' });
    });

    it('the same album cast again from track 3 confirms when it restarts at its first track', async () => {
      const w = watchSetup();
      w.setBaseline({ ...sounding('plex:617794', { queue: NEW }), currentItem: { contentId: 'plex:617794', format: 'audio' } });
      await w.cast({ queue: 'plex:617243' });
      w.publish(sounding('plex:617794', { queue: NEW }));
      expect(steps(w.after())).not.toContain('playback:confirmed');
      w.publish(sounding('plex:617793', { queue: NEW }));
      expect(w.after().at(-1)).toMatchObject({ status: 'confirmed', matchedBy: 'first-item' });
    });

    it('the same first track restarted from its beginning confirms; one still running on does not', async () => {
      const w = watchSetup();
      w.setBaseline({ ...sounding('plex:617793', { queue: NEW }), position: 40 });
      await w.cast({ queue: 'plex:617243' });
      w.publish({ ...sounding('plex:617793', { queue: NEW }), position: 43 });
      expect(steps(w.after())).not.toContain('playback:confirmed');
      w.publish({ ...sounding('plex:617793', { queue: NEW }), position: 1 });
      expect(w.after().at(-1)).toMatchObject({ status: 'confirmed', matchedBy: 'first-item' });
    });

    it('the playlist ref alone confirms only a speaker that was idle before the cast', async () => {
      const busy = watchSetup();
      busy.setBaseline(sounding('plex:700001', { queue: OLD }));
      await busy.cast({ queue: 'plex:617243' });
      busy.publish(sounding('plex:617243'));
      expect(steps(busy.after())).not.toContain('playback:confirmed');

      const quiet = watchSetup();
      quiet.setBaseline(idle());
      await quiet.cast({ queue: 'plex:617243' });
      quiet.publish(sounding('plex:617243'));
      expect(quiet.after().at(-1)).toMatchObject({ status: 'confirmed', matchedBy: 'container' });
    });

    it('the old playlist growing while it downloads ([a1] then [a1, a2], a1 still playing) never confirms', async () => {
      const w = watchSetup();
      w.setBaseline(sounding('plex:700001', { queue: ['plex:700001'] }));
      await w.cast({ queue: 'plex:617243' });
      w.publish(sounding('plex:700001', { queue: OLD }));
      w.publish(sounding('plex:700001', { queue: [...OLD, 'plex:700003'] }));
      expect(steps(w.after())).not.toContain('playback:confirmed');
      w.publish(sounding('plex:617793', { queue: NEW }));
      expect(w.after().at(-1)).toMatchObject({ status: 'confirmed', matchedBy: 'first-item' });
    });

    it('a baseline caught before the hub named its track (the playlist ref) is no evidence when the track is named', async () => {
      const w = watchSetup();
      w.setBaseline(sounding('plex:700000', { queue: OLD }));
      await w.cast({ queue: 'plex:617243' });
      w.publish(sounding('plex:700001', { queue: OLD }));
      expect(steps(w.after())).not.toContain('playback:confirmed');
    });

    it('a baseline playing with an empty queue read: the old track heading the queue once read never confirms', async () => {
      const w = watchSetup();
      w.setBaseline(sounding('plex:700001', { queue: [] }));
      await w.cast({ queue: 'plex:617243' });
      w.publish(sounding('plex:700001', { queue: OLD }));
      expect(steps(w.after())).not.toContain('playback:confirmed');
      w.publish(sounding('plex:617793', { queue: NEW }));
      expect(w.after().at(-1)).toMatchObject({ status: 'confirmed', matchedBy: 'first-item' });
    });

    it('a speaker idle before the cast confirms on the first item at once', async () => {
      const w = watchSetup();
      w.setBaseline(idle());
      await w.cast({ queue: 'plex:617243' });
      w.publish(sounding('plex:617793', { queue: NEW }));
      expect(w.after().at(-1)).toMatchObject({ status: 'confirmed', matchedBy: 'first-item' });
    });

    it('a start-item cast is unchanged: the start item confirms whatever played before', async () => {
      const w = watchSetup();
      w.setBaseline(sounding('plex:617794', { queue: NEW }));
      await w.cast(QUERY);
      w.publish(sounding('plex:617794', { queue: NEW }));
      expect(w.after().at(-1)).toMatchObject({ status: 'confirmed', matchedBy: 'start-item' });
    });
  });
});

describe('HubSpeakerLoad prepare warms the speaker (hub prewarm)', () => {
  const prep = (supports = { prewarm: true }, execute = vi.fn().mockResolvedValue({ applied: ['test'], skipped: [] })) => {
    const sendHubCommand = { execute, supports };
    const logger = { info: vi.fn(), warn: vi.fn() };
    let t = 1000;
    const load = new HubSpeakerLoad({ sendHubCommand, clock: { now: () => (t += 5) }, logger });
    return { sendHubCommand, load, logger };
  };

  it('calls the hub prewarm once for the speaker, with the item looked at', async () => {
    const { sendHubCommand, load } = prep();
    const result = await load.prepare(DEVICE_ID, { contentId: 'plex:617243' }, { device: DEVICE });
    expect(sendHubCommand.execute).toHaveBeenCalledTimes(1);
    expect(sendHubCommand.execute).toHaveBeenCalledWith({ action: 'prewarm', target: 'test', contentId: 'plex:617243', link: false });
    expect(result).toEqual({ kind: 'prepared', status: 'ok', contentId: 'plex:617243', ms: 5 });
  });

  it('the cast intent start item is the track warmed', async () => {
    const { sendHubCommand, load } = prep();
    await load.prepare(DEVICE_ID, CAST_QUERY, { device: DEVICE });
    expect(sendHubCommand.execute).toHaveBeenCalledWith({ action: 'prewarm', target: 'test', contentId: 'plex:617794', link: false });
  });

  it('content the hub cannot play warms the link alone', async () => {
    const { sendHubCommand, load } = prep();
    const result = await load.prepare(DEVICE_ID, { contentId: 'files:song.mp3' }, { device: DEVICE });
    expect(sendHubCommand.execute).toHaveBeenCalledWith({ action: 'prewarm', target: 'test', link: false });
    expect(result).toMatchObject({ status: 'ok', contentId: null });
  });

  it('a hub without prewarm: skipped, nothing sent', async () => {
    const { sendHubCommand, load } = prep({ start: true, repeat: true });
    expect(await load.prepare(DEVICE_ID, { contentId: 'plex:1' }, { device: DEVICE }))
      .toEqual({ kind: 'prepared', status: 'skipped', contentId: null, ms: 0 });
    expect(sendHubCommand.execute).not.toHaveBeenCalled();
  });

  it('no hub, or not a speaker: skipped', async () => {
    const none = new HubSpeakerLoad({ sendHubCommand: null, clock: { now: () => 0 } });
    expect(await none.prepare(DEVICE_ID, { contentId: 'plex:1' }, { device: DEVICE })).toMatchObject({ status: 'skipped' });
    const { sendHubCommand, load } = prep();
    expect(await load.prepare('screen-test', { contentId: 'plex:1' }, { device: { type: 'linux-pc' } })).toMatchObject({ status: 'skipped' });
    expect(sendHubCommand.execute).not.toHaveBeenCalled();
  });

  it('a hub refusal or failure is a failed prepare, never a throw', async () => {
    const refused = prep({ prewarm: true }, vi.fn().mockResolvedValue({ applied: [], skipped: [{ color: 'test', reason: 'not_allowed' }] }));
    expect(await refused.load.prepare(DEVICE_ID, { contentId: 'plex:1' }, { device: DEVICE }))
      .toMatchObject({ kind: 'prepared', status: 'failed', contentId: null });
    const thrown = prep({ prewarm: true }, vi.fn().mockRejectedValue(new Error('hub down')));
    expect(await thrown.load.prepare(DEVICE_ID, { contentId: 'plex:1' }, { device: DEVICE }))
      .toMatchObject({ kind: 'prepared', status: 'failed', contentId: null });
    expect(thrown.logger.warn).toHaveBeenCalledWith('wake-and-load.hub-speaker.prewarm-failed', expect.objectContaining({ deviceId: DEVICE_ID }));
  });

  it('a cast sends the prewarm ahead of its play without waiting on it', async () => {
    const order = [];
    let never;
    const execute = vi.fn((input) => {
      order.push(input.action);
      if (input.action === 'prewarm') return new Promise((resolve) => { never = resolve; });
      return Promise.resolve({ applied: ['test'], skipped: [] });
    });
    const { load } = prep({ prewarm: true }, execute);
    const result = await load.load(DEVICE_ID, { queue: 'plex:617243' }, { device: DEVICE, dispatchId: 'd1', startTime: 900, emit: vi.fn() });
    expect(order).toEqual(['prewarm', 'play']);
    expect(execute.mock.calls[0][0]).toEqual({ action: 'prewarm', target: 'test', contentId: 'plex:617243' });
    expect(result.ok).toBe(true);
    expect(result.steps.prewarm).toEqual({ ok: true, method: 'playback-hub', sent: true });
    never({ applied: ['test'], skipped: [] });
  });

  it('the cast-time prewarm may page (no link: false); a shuffled cast with no start names no track', async () => {
    const { sendHubCommand, load } = prep({ prewarm: true, start: true });
    const ctx = { device: DEVICE, dispatchId: 'd1', startTime: 900, emit: vi.fn() };
    await load.load(DEVICE_ID, { queue: 'plex:617243', shuffle: '1' }, ctx);
    expect(sendHubCommand.execute.mock.calls[0][0]).toEqual({ action: 'prewarm', target: 'test' });
    sendHubCommand.execute.mockClear();
    await load.load(DEVICE_ID, { queue: 'plex:617243', shuffle: '1', startItem: 'plex:617794' }, ctx);
    expect(sendHubCommand.execute.mock.calls[0][0]).toEqual({ action: 'prewarm', target: 'test', contentId: 'plex:617794' });
    sendHubCommand.execute.mockClear();
    await load.load(DEVICE_ID, { play: 'plex:617243', itemAction: undefined }, ctx);
    expect(sendHubCommand.execute.mock.calls[0][0]).not.toHaveProperty('link');
  });

  it('a failing prewarm never fails the cast', async () => {
    const execute = vi.fn((input) => (input.action === 'prewarm'
      ? Promise.reject(new Error('hub busy'))
      : Promise.resolve({ applied: ['test'], skipped: [] })));
    const { load } = prep({ prewarm: true }, execute);
    const result = await load.load(DEVICE_ID, { queue: 'plex:617243' }, { device: DEVICE, dispatchId: 'd1', startTime: 900, emit: vi.fn() });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.ok).toBe(true);
    expect(result.hubAck).toBe('applied');
  });

  it('a cast to a hub without prewarm keeps the step not-applicable', async () => {
    const { sendHubCommand, load } = prep({ start: true });
    const result = await load.load(DEVICE_ID, { queue: 'plex:617243' }, { device: DEVICE, dispatchId: 'd1', startTime: 900, emit: vi.fn() });
    expect(sendHubCommand.execute).toHaveBeenCalledTimes(1);
    expect(sendHubCommand.execute.mock.calls[0][0].action).toBe('play');
    expect(result.steps.prewarm).toEqual({ ok: true, skipped: 'not-applicable' });
    expect(result.steps.prepare).toEqual({ ok: true, skipped: 'not-applicable' });
  });
});
