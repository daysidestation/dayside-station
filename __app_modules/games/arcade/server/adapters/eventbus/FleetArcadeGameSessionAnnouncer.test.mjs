import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FleetArcadeGameSessionAnnouncer } from "./FleetArcadeGameSessionAnnouncer.mjs";
import { CompositeArcadeGameSessionAnnouncer } from "./CompositeArcadeGameSessionAnnouncer.mjs";
import { validateSessionSnapshot } from '#shared/contracts/media/shapes.mjs';
import { ArcadeGameSession } from "../../domain/entities/ArcadeGameSession.mjs";
import { ArcadeGameSessionState } from "../../domain/value-objects/ArcadeGameSessionState.mjs";

const T0 = Date.parse('2026-09-11T20:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();

function playing(playedSec = 0) {
  const s = ArcadeGameSession.open({
    id: 'ps_1', deviceId: 'livingroom-tv', surface: 'console-emulator', userId: 'test-learner',
    content: { contentId: 'retroarch:gb/test', title: 'Test Game' }, trustedGapMs: 25_000,
  });
  s.observe({ state: ArcadeGameSessionState.PLAYING, observedAt: at(0) });
  if (playedSec) s.observe({ state: ArcadeGameSessionState.PLAYING, observedAt: at(playedSec) });
  return s;
}

let published;
const bus = { broadcast: (topic, payload) => published.push([topic, payload]) };
const announcer = () => new FleetArcadeGameSessionAnnouncer({ eventBus: bus, logger: { warn() {} } });
beforeEach(() => { published = []; });

describe('FleetArcadeGameSessionAnnouncer', () => {
  it('publishes on the same device-state topic the fleet already renders', async () => {
    await announcer().started(playing());
    expect(published[0][0]).toBe('device-state:livingroom-tv');
  });

  it('emits a snapshot the shared media contract accepts', async () => {
    await announcer().started(playing(30));
    // Asserted unconditionally: a hedged check here would pass even if the
    // projection stopped being renderable, which is the one thing it is for.
    expect(typeof validateSessionSnapshot).toBe('function');
    expect(validateSessionSnapshot(published[0][1].snapshot)).toEqual({ valid: true, errors: [] });
    expect(published[0][1]).toMatchObject({
      deviceId: 'livingroom-tv', reason: 'heartbeat',
      snapshot: {
        sessionId: 'ps_1', state: 'playing',
        currentItem: { contentId: 'retroarch:gb/test', format: 'game', title: 'Test Game' },
        meta: { authority: 'arcade-session' },
      },
    });
  });

  it('says that the game does not tell its volume', async () => {
    await announcer().started(playing());
    expect(published[0][1].snapshot.config.volumeKnown).toBe(false);
  });

  it('reports position as seconds of ACTUAL play, not wall clock', async () => {
    const session = playing(0);
    session.observe({ state: ArcadeGameSessionState.PAUSED, observedAt: at(10) });
    session.observe({ state: ArcadeGameSessionState.PLAYING, observedAt: at(600) });
    session.observe({ state: ArcadeGameSessionState.PLAYING, observedAt: at(615) });
    await announcer().progress(session, { state: 'playing' });
    // 615s of wall clock, 15s actually played.
    expect(published[0][1].snapshot.position).toBe(15);
  });

  it('maps a paused observation to paused', async () => {
    await announcer().progress(playing(10), { state: 'paused' });
    expect(published[0][1].snapshot.state).toBe('paused');
  });

  it('says nothing of a game it lost sight of: the screen is then not heard from, and not idle', async () => {
    const a = announcer(), s = playing(10);
    await a.progress(s, { state: 'playing' });
    s.end({ endedAt: at(90), reason: 'lost' });
    await a.ended(s);
    expect(published.map(([, { snapshot }]) => snapshot.state)).toEqual(['playing']);
  });

  it('validates in every state the fleet will see, not just the first', async () => {
    const a = announcer();
    const s = playing(10);
    await a.progress(s, { state: 'paused' });
    s.end({ endedAt: at(20), reason: 'quit' });
    await a.ended(s);
    for (const [, snapshot] of published) {
      expect(validateSessionSnapshot(snapshot.snapshot)).toEqual({ valid: true, errors: [] });
    }
  });

  it('goes idle with no current item when the session ends', async () => {
    const s = playing(10);
    s.end({ endedAt: at(20), reason: 'quit' });
    await announcer().ended(s);
    expect(published[0][1]).toMatchObject({
      reason: 'change', snapshot: { state: 'idle', currentItem: null, meta: { authority: 'arcade-session' } },
    });
  });

  it('says how long the game has been played, moving only while it is', () => {
    const rows = [];
    const a = new FleetArcadeGameSessionAnnouncer({ eventBus: bus, logger: { warn() {} },
      publishGame: () => ({ replace: ([row]) => rows.push(row), dispose() {} }) });
    const session = playing(20);
    const seen = (state, s) => a.observed({ deviceId: session.deviceId, surface: session.surface,
      observation: { state, loaded: true, cpuDelta: 1, observedAt: at(s) } }, { session });
    seen('playing', 20);
    session.observe({ state: ArcadeGameSessionState.PAUSED, observedAt: at(30) });
    seen('paused', 30);
    expect(rows.map(row => row.progress)).toEqual([
      [{ key: 'played', kind: 'elapsed', unit: 'seconds', direction: 'up', current: rows[0].payload.playSeconds, advancing: true, rate: 1 }],
      [{ key: 'played', kind: 'elapsed', unit: 'seconds', direction: 'up', current: rows[1].payload.playSeconds, advancing: false, rate: 0 }],
    ]);
    expect(rows[0].payload.playSeconds).toBe(20);
  });

  it('shows no row of its own while the screen shows one, and still says what the screen is doing', async () => {
    const rows = [], disposed = vi.fn();
    const a = new FleetArcadeGameSessionAnnouncer({ eventBus: bus, logger: { warn() {} },
      publishGame: () => ({ replace: ([row]) => rows.push(row), dispose: disposed }) });
    const session = ArcadeGameSession.open({ id: 'ps_2', deviceId: 'office-tv', surface: 'browser-emulator', userId: null,
      content: { contentId: 'arcade:gb/sample-game' }, trustedGapMs: 25_000 });
    const seen = (s, activityBy) => {
      session.observe({ state: ArcadeGameSessionState.PLAYING, observedAt: at(s) });
      a.observed({ deviceId: session.deviceId, surface: 'browser-emulator',
        observation: { state: 'playing', loaded: true, loadId: 'l1', observedAt: at(s), activityBy } }, { session });
    };
    seen(30, 'screen');
    expect(rows).toHaveLength(0);
    // The station does not take the screen's rows for a while, and then does.
    seen(40); seen(50, 'screen');
    expect(rows).toHaveLength(1);
    expect(disposed).toHaveBeenCalledTimes(1);
    await a.progress(session, { state: 'playing' });
    expect(published).toHaveLength(1);
  });

  it('never throws when the bus rejects a broadcast', async () => {
    const a = new FleetArcadeGameSessionAnnouncer({
      eventBus: { broadcast: () => { throw new Error('bus down'); } }, logger: { warn() {} },
    });
    await expect(a.started(playing())).resolves.toBeUndefined();
  });
});

describe('a game open on a screen that nobody has played yet', () => {
  const beat = (seconds, over = {}, { session = null } = {}) => [
    { deviceId: 'den-tv', surface: 'browser-emulator', userId: null, observation: {
      state: 'paused', loaded: true, opened: true, loadId: 'load-1', observedAt: at(seconds),
      content: { contentId: 'arcade:gb/sample-game', title: 'Sample Game' }, ...over,
    } }, { session }];
  const states = () => published.map(([, message]) => message.snapshot.state);

  it('is published as paused on every beat, in a form the shared contract accepts', () => {
    const a = announcer();
    a.observed(...beat(0));
    a.observed(...beat(10));
    expect(published).toHaveLength(2);
    const [topic, message] = published[1];
    expect(topic).toBe('device-state:den-tv');
    expect(message).toMatchObject({ reason: 'heartbeat', snapshot: {
      state: 'paused', position: 0, meta: { authority: 'arcade-session' },
      currentItem: { contentId: 'arcade:gb/sample-game', format: 'game', title: 'Sample Game' },
    } });
    expect(validateSessionSnapshot(message.snapshot)).toEqual({ valid: true, errors: [] });
    expect(message.snapshot.sessionId).toBe(published[0][1].snapshot.sessionId);
    // The page's own load key can hold the player's name.
    expect(JSON.stringify(message)).not.toContain('load-1');
  });

  it('is not published while it loads, or by an older page that never says it is open', () => {
    const a = announcer();
    a.observed(...beat(0, { opened: false }));
    a.observed(...beat(10, { opened: undefined }));
    a.observed(...beat(20, { content: null }));
    a.observed(...beat(30, { loaded: false }));
    expect(published).toEqual([]);
  });

  it('is followed by idle, once, when it goes before it was played', () => {
    const a = announcer();
    a.observed(...beat(0));
    a.observed(...beat(5, { loaded: false }));
    a.observed(...beat(6, { loaded: false }));
    expect(states()).toEqual(['paused', 'idle']);
    expect(published[1][1]).toMatchObject({ reason: 'change', snapshot: { currentItem: null } });
    expect(validateSessionSnapshot(published[1][1].snapshot)).toEqual({ valid: true, errors: [] });
  });

  it('is followed by idle when another game loads and the close was never heard', () => {
    const a = announcer();
    a.observed(...beat(0));
    a.observed(...beat(20, { loadId: 'load-2', opened: false }));
    expect(states()).toEqual(['paused', 'idle']);
  });

  it('is forgotten once its page has been gone past the offline limit: a later load says nothing about it', () => {
    const info = [];
    const a = new FleetArcadeGameSessionAnnouncer({ eventBus: bus, logger: { info: (event) => info.push(event), warn() {} } });
    a.observed(...beat(0));
    a.observed(...beat(45, { loadId: 'load-2', opened: false }));
    a.observed(...beat(46, { loadId: 'load-1', loaded: false }));
    expect(states()).toEqual(['paused']);
    expect(info).toEqual(['arcade.game.opened']);
  });

  it('ignores a late report of an earlier moment or an earlier game', () => {
    const a = announcer();
    a.observed(...beat(10, { loadId: 'load-2' }));
    a.observed(...beat(5));
    a.observed(...beat(12, { loadId: 'load-1', loaded: false }));
    a.observed(...beat(13, { loadId: null, loaded: null }));
    expect(states()).toEqual(['paused']);
  });

  it('is left to the session once it is played: the session alone says when it ends', () => {
    const a = announcer();
    a.observed(...beat(0));
    a.observed(...beat(10, { state: 'playing' }, { session: playing() }));
    a.observed(...beat(20, { loaded: false }));
    expect(states()).toEqual(['paused']);
  });

  it('writes one line when it opens and one when it goes, however long the card is up', () => {
    const info = [];
    const a = new FleetArcadeGameSessionAnnouncer({ eventBus: bus, logger: { info: (event) => info.push(event), warn() {} } });
    for (let i = 0; i < 1000; i += 1) a.observed(...beat(i * 10));
    a.observed(...beat(10_000, { loaded: false }));
    expect(info).toEqual(['arcade.game.opened', 'arcade.game.closed_unplayed']);
  });
});

describe('CompositeArcadeGameSessionAnnouncer', () => {
  it('fans one fact out to every announcer', async () => {
    const calls = [];
    const mk = (n) => ({ started: async () => calls.push(n), progress: async () => {}, ended: async () => {} });
    await new CompositeArcadeGameSessionAnnouncer({ announcers: [mk('a'), mk('b')] }).started(playing());
    expect(calls).toEqual(['a', 'b']);
  });

  it('one failing announcer does not stop the others', async () => {
    const calls = [];
    const broken = { started: async () => { throw new Error('down'); } };
    const good = { started: async () => calls.push('good') };
    await new CompositeArcadeGameSessionAnnouncer({ announcers: [broken, good], logger: { warn() {} } }).started(playing());
    expect(calls).toEqual(['good']);
  });
});
