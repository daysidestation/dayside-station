import { describe, it, expect, beforeEach } from 'vitest';
import { createArcadeGameSessionReporter } from "./arcadeGameSessionReporter.js";

let posted, timers;
const fakeTimers = () => {
  const scheduled = [];
  return {
    scheduled,
    setTimer: (fn, ms) => { scheduled.push({ fn, ms }); return scheduled.length; },
    clearTimer: (id) => { scheduled[id - 1] = null; },
    tick: () => scheduled.filter(Boolean).forEach((t) => t.fn()),
  };
};

const build = (over = {}) => {
  timers = fakeTimers();
  return createArcadeGameSessionReporter({
    deviceId: 'fitness-console',
    post: (body) => { posted.push(body); },
    setTimer: timers.setTimer, clearTimer: timers.clearTimer,
    logger: { debug() {} },
    ...over,
  });
};

const CONTENT = { contentId: 'arcade:gb/test', title: 'Test Game', console: 'gb', consoleLabel: 'Game Boy' };
beforeEach(() => { posted = []; });

describe('arcadeGameSessionReporter', () => {
  it('reports the same shape the inferred source produces', async () => {
    build().started({ userId: 'test-learner', content: CONTENT, loadId: 'launch-1', loadedAt: '2026-09-11T20:00:00.000Z' });
    expect(posted[0]).toMatchObject({
      deviceId: 'fitness-console', surface: 'browser-emulator', userId: 'test-learner',
      observation: {
        state: 'playing', loaded: true, loadId: 'launch-1',
        loadedAt: '2026-09-11T20:00:00.000Z', content: CONTENT,
      },
    });
  });

  it('claims exact confidence, because it is not being guessed at', () => {
    build().started({ content: CONTENT });
    expect(posted[0].observation.confidenceMs).toBe(0);
  });

  it('says once why a game did not start, and beats no more until it plays', () => {
    const reporter = build();
    reporter.started({ content: CONTENT, loadId: 'l1', state: 'paused' });
    reporter.startFailed('CORE_FAILED');
    expect(posted.at(-1).observation).toMatchObject({ state: 'paused', loaded: false, opened: false, content: CONTENT, failure: { code: 'CORE_FAILED' } });
    const said = posted.length;
    timers.tick();
    expect(posted).toHaveLength(said);
    reporter.resumed();
    expect(posted.at(-1).observation).toMatchObject({ state: 'playing', loaded: true });
    expect(posted.at(-1).observation.failure).toBeUndefined();
  });

  describe('a close that the server did not hear', () => {
    const closed = { sendId: 'send-1', why: 'player' };
    const closes = () => posted.filter((body) => body.observation.closed);
    const waits = [];
    const failing = (errors) => {
      waits.length = 0;
      const reporter = build({
        post: async (body) => { posted.push(body); const error = body.observation.closed && errors.shift(); if (error) throw error; },
        wait: (fn, ms) => { waits.push({ fn, ms }); },
      });
      reporter.started({ content: CONTENT, loadId: 'l1' });
      reporter.ended(closed);
    };
    const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
    const status = (code) => Object.assign(new Error('HTTP ' + code), { status: code });

    it('is said again, as it was, until it is heard', async () => {
      failing([new Error('Failed to fetch'), status(502)]);
      await settle(); waits.at(-1).fn();
      await settle(); waits.at(-1).fn();
      await settle();
      expect(waits).toHaveLength(2);
      expect(closes()).toHaveLength(3);
      expect(closes()[2]).toEqual(closes()[0]);
    });

    it('is not said again when the server refused it', async () => {
      failing([status(400)]);
      await settle();
      expect(waits).toHaveLength(0);
    });

    it('is given up after two hours, when the send has ended by itself', async () => {
      failing(Array.from({ length: 2000 }, () => new Error('Failed to fetch')));
      for (let i = 0; i < 1000; i += 1) { await settle(); if (waits.length > i) waits[i].fn(); }
      await settle();
      expect(waits.length * 10_000).toBe(2 * 60 * 60 * 1000);
    });
  });

  it('beats again for the card that waits after "Try again"', () => {
    const reporter = build();
    reporter.started({ content: CONTENT, loadId: 'l1', state: 'paused' });
    reporter.startFailed('CORE_FAILED');
    reporter.opened();
    const said = posted.length;
    timers.tick();
    expect(posted).toHaveLength(said + 1);
    expect(posted.at(-1).observation).toMatchObject({ state: 'paused', loaded: true, opened: true });
  });

  it('can say it of a game that was never opened here', () => {
    const reporter = build();
    reporter.startFailed('NO_COPY', { content: { contentId: 'arcade:gb/gone' } });
    expect(posted).toHaveLength(1);
    expect(posted[0].observation).toMatchObject({ loaded: false, content: { contentId: 'arcade:gb/gone' }, failure: { code: 'NO_COPY' } });
    expect(reporter.isReporting).toBe(false);
  });

  it('heartbeats while playing, because time accrues BETWEEN observations', () => {
    // A surface that said "playing" once and went quiet would accrue nothing.
    build().started({ content: CONTENT });
    timers.tick();
    timers.tick();
    expect(posted).toHaveLength(3);
    expect(posted.every((p) => p.observation.state === 'playing')).toBe(true);
  });

  it('heartbeats while paused so a loaded game is not mistaken for an abandoned session', () => {
    const r = build();
    r.started({ content: CONTENT });
    r.paused();
    posted.length = 0;
    timers.tick();
    expect(posted).toHaveLength(1);
    expect(posted[0].observation).toMatchObject({ state: 'paused', loaded: true });
  });

  it('heartbeats when initially mounted paused behind governance', () => {
    build().started({ content: CONTENT, state: 'paused' });
    posted.length = 0;
    timers.tick();
    expect(posted).toHaveLength(1);
    expect(posted[0].observation.state).toBe('paused');
  });

  it('ends with an explicit unload while retaining the load identity', () => {
    const r = build();
    r.started({ userId: 'test-learner', content: CONTENT, loadId: 'launch-1' });
    posted.length = 0;
    r.ended();
    expect(posted[0].observation).toMatchObject({ loaded: false, loadId: 'launch-1', content: CONTENT });
    expect(r.isReporting).toBe(false);
  });

  it('resumes heartbeat after a pause', () => {
    const r = build();
    r.started({ content: CONTENT, loadId: 'launch-1' });
    r.paused();
    r.resumed();
    posted.length = 0;
    timers.tick();
    expect(posted).toHaveLength(1);
    expect(posted[0].observation.state).toBe('playing');
  });

  it('attributes a claimed player without ending or changing the load', () => {
    const r = build();
    r.started({ content: CONTENT, loadId: 'launch-1' });
    posted.length = 0;
    r.updateIdentity('test-learner');
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      userId: 'test-learner',
      observation: { state: 'playing', loaded: true, loadId: 'launch-1' },
    });
  });

  it('reports the connected controller count on each observation', () => {
    const r = build({ getControllers: () => 2 });
    r.started({ content: CONTENT, loadId: 'launch-1' });
    expect(posted[0].observation.controllers).toBe(2);
  });

  it('says a game is open only once the page says so, and then on every beat', () => {
    const r = build();
    r.started({ content: CONTENT, loadId: 'launch-1', state: 'paused' });
    expect(posted[0].observation.opened).toBe(false);
    r.opened();
    expect(posted).toHaveLength(2);
    expect(posted[1].observation).toMatchObject({ state: 'paused', loaded: true, opened: true });
    timers.tick();
    expect(posted[2].observation.opened).toBe(true);
    r.opened();
    expect(posted).toHaveLength(3);
  });

  it('starts the next load as not open', () => {
    const r = build();
    r.opened();
    expect(posted).toEqual([]);
    r.started({ content: CONTENT, loadId: 'launch-1', state: 'paused' });
    r.opened();
    r.ended();
    r.started({ content: CONTENT, loadId: 'launch-2', state: 'paused' });
    expect(posted.at(-1).observation).toMatchObject({ loadId: 'launch-2', opened: false });
  });

  it('says which send was closed and why, on the last report only', () => {
    const r = build();
    r.started({ content: CONTENT });
    r.ended({ sendId: 'send-1', why: 'player' });
    expect(posted.at(-1).observation).toMatchObject({ loaded: false, closed: { sendId: 'send-1', why: 'player' } });
    r.started({ content: CONTENT });
    r.ended();
    expect(posted.every((p, i) => (i === 1) === ('closed' in p.observation))).toBe(true);
  });

  it('says with each report whether the screen shows its own row for the game', () => {
    let by = null;
    const r = build({ getActivityBy: () => by });
    r.started({ content: CONTENT });
    by = 'screen';
    r.paused();
    expect(posted.map((p) => p.observation.activityBy)).toEqual([undefined, 'screen']);
  });

  it('ending twice reports once', () => {
    const r = build();
    r.started({ content: CONTENT });
    r.ended();
    posted.length = 0;
    r.ended();
    expect(posted).toEqual([]);
  });

  it('never lets an unreachable meter interrupt the game', () => {
    const r = build({ post: () => { throw new Error('offline'); } });
    expect(() => r.started({ content: CONTENT })).not.toThrow();
    expect(() => r.ended()).not.toThrow();
  });

  it('swallows a rejected promise without an unhandled rejection', async () => {
    const r = build({ post: async () => { throw new Error('500'); } });
    r.started({ content: CONTENT });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(r.isReporting).toBe(true);
  });

  it('serializes observations so a delayed playing request cannot arrive after unload', async () => {
    const releases = [];
    const r = build({
      post: (body) => {
        posted.push(body);
        return new Promise((resolve) => releases.push(resolve));
      },
    });
    r.started({ content: CONTENT, loadId: 'launch-1' });
    r.ended();
    expect(posted.map((body) => body.observation.loaded)).toEqual([true]);

    releases.shift()();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted.map((body) => body.observation.loaded)).toEqual([true, false]);
  });

  it('requires its essentials rather than silently reporting nothing', () => {
    expect(() => createArcadeGameSessionReporter({ post: () => {} })).toThrow(/deviceId/);
    expect(() => createArcadeGameSessionReporter({ deviceId: 'd' })).toThrow(/post/);
  });
});
