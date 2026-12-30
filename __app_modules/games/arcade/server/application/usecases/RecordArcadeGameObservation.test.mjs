import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RecordArcadeGameObservation } from "./RecordArcadeGameObservation.mjs";
import { ArcadeGameSessionState } from "../../domain/value-objects/ArcadeGameSessionState.mjs";

const T0 = Date.parse('2026-09-11T20:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const GAME_A = { contentId: 'game:a', title: 'Game A' };
const GAME_B = { contentId: 'game:b', title: 'Game B' };

class FakeSessions {
  constructor() { this.saved = []; this.byId = new Map(); }
  async save(session) { this.byId.set(session.id, session); this.saved.push(session.toSnapshot()); }
  async findById(id) { return this.byId.get(id) || null; }
  async findCurrentForDevice(deviceId) { return [...this.byId.values()].filter((s) => s.deviceId === deviceId).at(-1) ?? null; }
  async findOpenForDevice(deviceId) {
    for (const s of this.byId.values()) if (s.deviceId === deviceId && !s.isEnded()) return s;
    return null;
  }
}

class FakeAnnouncer {
  constructor() { this.calls = []; }
  async started(s) { this.calls.push(['started', s.id]); }
  async progress(s) { this.calls.push(['progress', s.id]); }
  async ended(s) { this.calls.push(['ended', s.id]); }
}

let sessions, announcer, useCase, n;
const observe = (state, secs, content = GAME_A) => useCase.execute({
  deviceId: 'livingroom-tv', surface: 'console-emulator', userId: 'test-learner',
  observation: { state, observedAt: at(secs), confidenceMs: 10_000, content },
});

beforeEach(() => {
  sessions = new FakeSessions();
  announcer = new FakeAnnouncer();
  n = 0;
  useCase = new RecordArcadeGameObservation({
    sessions, announcer, newSessionId: () => `ps_${++n}`, trustedGapMs: 25_000,
  });
});

describe('RecordArcadeGameObservation — a game that did not start', () => {
  const failing = (onStartFailed, logger = { warn: vi.fn(), info: vi.fn() }) => new RecordArcadeGameObservation({
    sessions, announcer, newSessionId: () => `ps_${++n}`, trustedGapMs: 25_000, onStartFailed, logger,
  });
  const report = { deviceId: 'office-tv', surface: 'browser-emulator', userId: 'child-a',
    observation: { state: 'paused', loaded: false, observedAt: at(0), content: GAME_A, failure: { code: 'NO_COPY' } } };

  it('is told on, opens no session and bills nothing', async () => {
    const onStartFailed = vi.fn();
    const r = await failing(onStartFailed).execute(report);
    expect(onStartFailed.mock.calls).toEqual([[{ deviceId: 'office-tv', contentId: 'game:a', code: 'NO_COPY' }]]);
    expect(r).toMatchObject({ session: null, started: false });
    expect(sessions.saved).toEqual([]);
    expect(announcer.calls).toEqual([]);
  });

  it('opens none either when the report says it is playing', async () => {
    const r = await failing(vi.fn()).execute({ ...report, observation: { ...report.observation, state: 'playing' } });
    expect(r.session).toBeNull();
    expect(sessions.saved).toEqual([]);
  });

  it('is answered as usual when nobody can be told', async () => {
    const logger = { warn: vi.fn(), info: vi.fn() };
    const r = await failing(async () => { throw new Error('nobody there'); }, logger).execute(report);
    expect(r.session).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith('arcade.game.start_failed_unheard', expect.objectContaining({ error: 'nobody there' }));
  });

  it('is not made of a game that simply ended', async () => {
    const onStartFailed = vi.fn();
    await failing(onStartFailed).execute({ ...report, observation: { ...report.observation, failure: null } });
    expect(onStartFailed).not.toHaveBeenCalled();
  });
});

describe('RecordArcadeGameObservation — a sent game that was closed', () => {
  const closing = (onClosed, logger = { warn: vi.fn(), info: vi.fn() }) => new RecordArcadeGameObservation({
    sessions, announcer, newSessionId: () => `ps_${++n}`, trustedGapMs: 25_000, onClosed, logger,
  });
  const report = (state, rest = {}) => ({ deviceId: 'office-tv', surface: 'browser-emulator', userId: 'child-a',
    observation: { state, loaded: true, observedAt: at(0), content: GAME_A, loadId: 'l1', ...rest } });
  const closed = { sendId: 'send-1', why: 'player' };

  it('ends the session first and is told on', async () => {
    const onClosed = vi.fn(async () => { expect(await sessions.findOpenForDevice('office-tv')).toBeNull(); });
    const useCase = closing(onClosed);
    await useCase.execute(report('playing'));
    const r = await useCase.execute(report('paused', { loaded: false, observedAt: at(5), closed }));
    expect(r.ended).not.toBeNull();
    expect(onClosed.mock.calls).toEqual([[{ deviceId: 'office-tv', ...closed }]]);
  });

  it('is told on when it was closed before it was played, and answered when nobody listens', async () => {
    const onClosed = vi.fn(async () => { throw new Error('nobody there'); }), logger = { warn: vi.fn(), info: vi.fn() };
    const r = await closing(onClosed, logger).execute(report('paused', { loaded: false, closed }));
    expect(r).toMatchObject({ session: null, ended: null });
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('arcade.game.close_unheard', expect.objectContaining({ error: 'nobody there' }));
  });

  it('that is heard of late, after another load began there, does not end that one', async () => {
    const onClosed = vi.fn(), useCase = closing(onClosed);
    // A page counts its launches from one again, so only the time tells two loads of a game apart.
    await useCase.execute(report('playing', { loadedAt: at(-60) }));
    await useCase.execute(report('playing', { loadedAt: at(20), observedAt: at(21), loadId: 'l2' }));
    const late = await useCase.execute(report('paused', { loaded: false, loadedAt: at(-60), observedAt: at(5), closed }));
    expect(late.ended).toBeNull();
    expect(await sessions.findOpenForDevice('office-tv')).not.toBeNull();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('tells which game a screen shows, each time it says so', async () => {
    const onSeen = vi.fn(() => { throw new Error('nobody there'); });
    const useCase = new RecordArcadeGameObservation({ sessions, announcer, newSessionId: () => `ps_${++n}`, trustedGapMs: 25_000, onSeen, logger: { warn: vi.fn(), info: vi.fn() } });
    await useCase.execute(report('paused'));
    await useCase.execute(report('paused', { loaded: false }));
    expect(onSeen.mock.calls).toEqual([[{ deviceId: 'office-tv', contentId: GAME_A.contentId, at: Date.parse(at(0)) }]]);
  });

  it('is not made of a game that ended without a word, as at a reload', async () => {
    const onClosed = vi.fn();
    await closing(onClosed).execute(report('paused', { loaded: false }));
    expect(onClosed).not.toHaveBeenCalled();
  });
});

describe('RecordArcadeGameObservation — opening', () => {
  it('opens nothing while the device is not playing', async () => {
    const r = await observe(ArcadeGameSessionState.PAUSED, 0);
    expect(r.session).toBeNull();
    expect(await sessions.findOpenForDevice('livingroom-tv')).toBeNull();
  });

  it('opens and starts on a confirmed playing observation', async () => {
    const r = await observe(ArcadeGameSessionState.PLAYING, 0);
    expect(r.started).toBe(true);
    expect(r.session.userId).toBe('test-learner');
    expect(r.session.content.contentId).toBe('game:a');
    expect(announcer.calls).toEqual([['started', 'ps_1']]);
  });

  it('opens a loaded hand-started game even before content is identified', async () => {
    const r = await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: {
        state: ArcadeGameSessionState.PLAYING,
        loaded: true,
        loadId: 'retroarch__2026_09_11__20_00_00.log',
        loadedAt: at(-30),
        observedAt: at(0),
        content: null,
      },
    });
    expect(r.started).toBe(true);
    expect(r.session.content).toBeNull();
    expect(r.session.loadId).toBe('retroarch__2026_09_11__20_00_00.log');
    expect(r.session.loadedAt).toBe(at(-30));
    expect(r.session.startedAt).toBe(at(0));
  });

  it('does not turn an explicit unknown load state into loaded just because content is named', async () => {
    const r = await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: {
        state: ArcadeGameSessionState.PLAYING, loaded: null, observedAt: at(0), content: GAME_A,
      },
    });
    expect(r.session).toBeNull();
  });
});

describe('RecordArcadeGameObservation — accruing', () => {
  it('accrues only across observed play', async () => {
    await observe(ArcadeGameSessionState.PLAYING, 0);
    await observe(ArcadeGameSessionState.PLAYING, 10);
    await observe(ArcadeGameSessionState.PAUSED, 20);
    await observe(ArcadeGameSessionState.PLAYING, 30);
    const r = await observe(ArcadeGameSessionState.PLAYING, 40);
    expect(r.session.playedMs).toBe(20_000);
  });
});

describe('RecordArcadeGameObservation — unknown is inert', () => {
  it('neither opens nor bills nor ends on unknown', async () => {
    const none = await observe(ArcadeGameSessionState.UNKNOWN, 0);
    expect(none.session).toBeNull();

    await observe(ArcadeGameSessionState.PLAYING, 10);
    await observe(ArcadeGameSessionState.PLAYING, 20);
    const r = await observe(ArcadeGameSessionState.UNKNOWN, 30);
    expect(r.session.isEnded()).toBe(false);
    expect(r.session.playedMs).toBe(10_000);
    expect(r.accruedMs).toBe(0);
  });

  it('does not end a session just because the watcher went blind', async () => {
    await observe(ArcadeGameSessionState.PLAYING, 0);
    await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: { state: ArcadeGameSessionState.UNKNOWN, observedAt: at(10), content: null },
    });
    expect((await sessions.findOpenForDevice('livingroom-tv'))?.isEnded()).toBe(false);
  });
});

describe('RecordArcadeGameObservation — ending and switching', () => {
  it('ends the session when nothing is loaded any more', async () => {
    await observe(ArcadeGameSessionState.PLAYING, 0);
    await observe(ArcadeGameSessionState.PLAYING, 10);
    const r = await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: { state: ArcadeGameSessionState.PAUSED, loaded: false, observedAt: at(20), content: null },
    });
    expect(r.ended.isEnded()).toBe(true);
    expect(r.ended.playedMs).toBe(10_000);
    expect(announcer.calls).toContainEqual(['ended', 'ps_1']);
  });

  it('ends on a definitive unload even when play-versus-pause is unknown', async () => {
    await observe(ArcadeGameSessionState.PLAYING, 0);
    const r = await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: { state: ArcadeGameSessionState.UNKNOWN, loaded: false, observedAt: at(10), content: null },
    });
    expect(r.ended?.isEnded()).toBe(true);
    expect(await sessions.findOpenForDevice('livingroom-tv')).toBeNull();
  });

  it('switching games ends one session and starts another', async () => {
    await observe(ArcadeGameSessionState.PLAYING, 0);
    await observe(ArcadeGameSessionState.PLAYING, 10);
    const r = await observe(ArcadeGameSessionState.PLAYING, 20, GAME_B);
    expect(r.switched).toBe(true);
    expect(r.ended.content.contentId).toBe('game:a');
    expect(r.ended.playedMs).toBe(10_000);
    expect(r.session.content.contentId).toBe('game:b');
    expect(r.session.playedMs).toBe(0);   // time never carries across titles
    expect(r.started).toBe(true);
  });

  it('keeps an unidentified loaded game open while paused', async () => {
    await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: {
        state: ArcadeGameSessionState.PLAYING, loaded: true, loadId: 'load-a', loadedAt: at(-10),
        observedAt: at(0), content: null,
      },
    });
    const r = await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: {
        state: ArcadeGameSessionState.PAUSED, loaded: true, loadId: 'load-a', loadedAt: at(-10),
        observedAt: at(10), content: null,
      },
    });
    expect(r.ended).toBeNull();
    expect(r.session.isEnded()).toBe(false);
  });

  it('uses load identity to split two unidentified hand-started games', async () => {
    await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: { state: ArcadeGameSessionState.PLAYING, loaded: true, loadId: 'load-a', observedAt: at(0) },
    });
    const r = await useCase.execute({
      deviceId: 'livingroom-tv', surface: 'console-emulator',
      observation: { state: ArcadeGameSessionState.PLAYING, loaded: true, loadId: 'load-b', observedAt: at(10) },
    });
    expect(r.switched).toBe(true);
    expect(r.ended.endReason).toBe('switched');
    expect(r.session.loadId).toBe('load-b');
  });
});

describe('RecordArcadeGameObservation — resilience', () => {
  it('a failing announcer never loses the session', async () => {
    const broken = { started: async () => { throw new Error('bus down'); },
                     progress: async () => { throw new Error('bus down'); },
                     ended: async () => { throw new Error('bus down'); } };
    const uc = new RecordArcadeGameObservation({
      sessions, announcer: broken, newSessionId: () => 'ps_x', trustedGapMs: 25_000, logger: { warn(){}, info(){} },
    });
    const r = await uc.execute({
      deviceId: 'd1', surface: 'console-emulator',
      observation: { state: ArcadeGameSessionState.PLAYING, observedAt: at(0), content: GAME_A },
    });
    expect(r.started).toBe(true);
    expect(await sessions.findOpenForDevice('d1')).not.toBeNull();
  });

  it('credits only the trusted window when the observer goes quiet', async () => {
    await observe(ArcadeGameSessionState.PLAYING, 0);
    const r = await observe(ArcadeGameSessionState.PLAYING, 3600);
    expect(r.accruedMs).toBe(25_000);
    expect(r.session.playedMs).toBe(25_000);
  });
});

describe('RecordArcadeGameObservation — who pays', () => {
  const play = (over = {}, observation = {}) => useCase.execute({
    deviceId: 'office-tv', surface: 'browser-emulator', userId: 'child-a', ...over,
    observation: { state: 'playing', loaded: true, loadId: 'load-1', observedAt: at(0), content: GAME_A, ...observation },
  });
  let starts, logger;
  const meter = (start) => {
    starts = vi.fn((asked) => (asked.contentId ? start : null));
    logger = { info: vi.fn(), warn: vi.fn() };
    useCase = new RecordArcadeGameObservation({
      sessions, announcer, newSessionId: () => `ps_${++n}`, trustedGapMs: 25_000, startFor: starts, logger,
    });
  };

  it('charges the sender, whoever the page says is playing, and records the player', async () => {
    meter({ startedBy: 'adult-a', player: 'child-a' });
    const { session } = await play({ userId: 'child-b' });
    expect(starts).toHaveBeenCalledWith({ deviceId: 'office-tv', surface: 'browser-emulator', contentId: 'game:a', loadId: 'load-1' });
    expect(session.toSnapshot()).toMatchObject({ userId: 'adult-a', participants: ['child-a'] });
  });

  it('charges a child who sent a game for nobody, and keeps the bill there when a player is named later', async () => {
    meter({ startedBy: 'child-b', player: null });
    expect((await play({ userId: null })).session.toSnapshot()).toMatchObject({ userId: 'child-b', participants: [] });
    expect((await play({ userId: 'child-a' }, { observedAt: at(10) })).session.userId).toBe('child-b');
  });

  it('without a start, takes the page\'s word, then or later', async () => {
    meter(null);
    expect((await play({ userId: null })).session.toSnapshot()).toMatchObject({ userId: null, participants: [] });
    expect((await play({}, { observedAt: at(10) })).session.userId).toBe('child-a');
  });

  it('charges nobody for a start by somebody unknown, says so once, and never takes the page\'s word for it', async () => {
    meter({ startedBy: null, player: null });
    await play();
    expect((await play({}, { observedAt: at(10) })).session.userId).toBeNull();
    expect(logger.info.mock.calls.filter(([event]) => event === 'arcade.session.payer_unknown'))
      .toEqual([['arcade.session.payer_unknown', { sessionId: 'ps_1', deviceId: 'office-tv', contentId: 'game:a' }]]);
  });

  it('takes nobody\'s word while the game is unknown, then charges the sender, not the player the page named', async () => {
    meter({ startedBy: 'adult-a', player: 'child-a' });
    expect((await play({}, { content: null })).session.userId).toBeNull();
    expect((await play({}, { content: null, observedAt: at(5) })).session.userId).toBeNull();
    expect((await play({}, { observedAt: at(10) })).session.toSnapshot()).toMatchObject({ userId: 'adult-a', participants: ['child-a'] });
  });

  it('finds the send of a game that has an id and no title', async () => {
    meter({ startedBy: 'adult-a', player: null });
    expect((await play({}, { content: { contentId: 'game:a' } })).session.userId).toBe('adult-a');
  });

  describe('after the record of the start is gone and the session was closed as lost', () => {
    const lose = async () => {
      meter({ startedBy: 'adult-a', player: 'child-a' });
      const { session } = await play({ userId: null }, { loadedAt: at(-5) });
      session.end({ endedAt: at(10), reason: 'lost' });
      await sessions.save(session);
      meter(null);
    };
    const again = async (over = {}) => (await play({ userId: null }, { loadedAt: at(-5), observedAt: at(100), ...over })).session.toSnapshot();

    it('the same load goes on with its payer and player', async () => {
      await lose();
      expect(await again()).toMatchObject({ id: 'ps_2', userId: 'adult-a', participants: ['child-a'] });
    });

    // A page counts its launches from one again after a reload, so the load id alone may repeat.
    it.each([['another load', { loadId: 'load-2' }], ['a load at another time', { loadedAt: at(90) }], ['a load without a time', { loadedAt: null }]])('%s does not', async (_name, over) => {
      await lose();
      expect(await again(over)).toMatchObject({ userId: null, participants: [] });
    });
  });

  it('charges the sender once a game that opened without a title is known', async () => {
    meter({ startedBy: 'adult-a', player: null });
    expect((await play({ userId: null }, { content: null })).session.userId).toBeNull();
    expect((await play({ userId: null }, { observedAt: at(10) })).session.userId).toBe('adult-a');
  });
});
