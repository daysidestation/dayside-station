import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PianoStageGateway } from './PianoStageGateway.mjs';
import { ScreenRoomGateway } from './ScreenRoomGateway.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const clock = { now: () => Date.now(), wait: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) };
const scheduler = { withDeadline: (work, { milliseconds }) => Promise.race([work, clock.wait(milliseconds).then(() => { throw new Error('late'); })]) };
const piano = { id: 'piano', label: 'Piano', device: 'piano-tablet', kind: 'piano', rest: null };
const hall = { id: 'hall', label: 'Hall', device: 'hall-tv', kind: 'screen', rest: 'art:winter' };

beforeEach(() => { vi.useFakeTimers({ now: Date.parse('2026-12-24T18:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

/** Lets time pass until the command has answered. */
async function settled(promise, limitMs = 90_000) {
  let done = false;
  promise.finally(() => { done = true; });
  for (let passed = 0; !done && passed < limitMs; passed += 250) await vi.advanceTimersByTimeAsync(250);
  expect(done).toBe(true);
  return promise;
}

function sessionsFor(screen) {
  return {
    getSnapshot: () => screen.snapshot && { snapshot: screen.snapshot, online: screen.online ?? true, lastSeenAt: new Date().toISOString() },
    transport: vi.fn(async () => ({ ok: true })), input: vi.fn(async () => ({ ok: true })),
  };
}

describe('the piano tablet', () => {
  function tablet() {
    const state = { fresh: true, snapshot: null };
    const ports = {
      sessions: sessionsFor(state), sendStage: vi.fn(async () => ({ ok: true })),
      screen: { setOverride: vi.fn(async () => ({ kind: 'ok' })), clearOverride: vi.fn() },
      receivers: { isFresh: () => state.fresh, isWarm: () => true },
    };
    let n = 0;
    return { state, ...ports, gateway: new PianoStageGateway({ ...ports, clock, scheduler, newId: () => `c${++n}`, logger }) };
  }
  const person = { id: 'test-learner', name: 'Test Learner' };

  it('sends each step of a performer as its own stage command, after holding the screen on', async () => {
    const t = tablet();
    for (const trigger of [
      { kind: 'announce', person, piece: 'Jingle Bells' }, { kind: 'open', person, content: 'files:a.musicxml' }, { kind: 'applause', person },
    ]) expect(await settled(t.gateway.run(piano, trigger))).toEqual({ ok: true, status: 'on' });
    expect(t.sendStage.mock.calls.map(([, params]) => params)).toEqual([
      { action: 'up-next', userId: 'test-learner', piece: 'Jingle Bells' },
      { action: 'score', userId: 'test-learner', contentId: 'files:a.musicxml', play: 'perform' },
      { action: 'applause', userId: 'test-learner' },
    ]);
    expect(new Set(t.sendStage.mock.calls.map(([, , id]) => id)).size).toBe(3);
    expect(t.screen.setOverride).toHaveBeenCalledWith('piano-tablet', 'on', 180);
    expect(t.screen.setOverride.mock.invocationCallOrder[0]).toBeLessThan(t.sendStage.mock.invocationCallOrder[0]);
  });

  it('sends the background, the title card and a black screen', async () => {
    const t = tablet();
    await settled(t.gateway.rest(piano, { title: 'Winter show', image: '/village.jpg' }));
    await settled(t.gateway.run(piano, { kind: 'background', person }, { show: { title: 'Winter show', image: '/village.jpg' } }));
    await settled(t.gateway.card(piano, { kind: 'title', ref: 'art:opener', image: '/opener.jpg' }));
    await settled(t.gateway.card(piano, { kind: 'black', ref: 'art:black' }));
    expect(t.sendStage.mock.calls.map(([, params]) => params)).toEqual([
      { action: 'rest', title: 'Winter show', image: '/village.jpg' }, { action: 'rest', title: 'Winter show', image: '/village.jpg' },
      { action: 'picture', image: '/opener.jpg' }, { action: 'black' },
    ]);
    expect(await t.gateway.card(piano, { kind: 'title', ref: 'art:opener', image: null })).toMatchObject({ ok: false, code: 'NO_PICTURE' });
  });

  const picture = { ref: 'art:opener', image: '/opener.jpg', music: { queue: 'plex:5', shuffle: true } };
  it('shows a scene’s own look with its music, and without it in a second room', async () => {
    const t = tablet(), show = { title: 'Winter show', image: '/village.jpg', music: { queue: 'plex:6' } };
    await settled(t.gateway.rest(piano, { ...show, picture, ambient: true }));
    await settled(t.gateway.run(piano, { kind: 'look' }, { show, picture, silent: true }));
    await settled(t.gateway.rest(piano, { ...show, ambient: true }));
    await settled(t.gateway.rest(piano, show)); // between performers the piano itself is heard
    await settled(t.gateway.card(piano, { kind: 'background', music: show.music, show }));
    expect(t.sendStage.mock.calls.map(([, params]) => params)).toEqual([
      { action: 'picture', image: '/opener.jpg', music: picture.music }, { action: 'picture', image: '/opener.jpg' },
      { action: 'rest', title: 'Winter show', image: '/village.jpg', music: show.music }, { action: 'rest', title: 'Winter show', image: '/village.jpg' },
      { action: 'rest', title: 'Winter show', image: '/village.jpg', music: show.music },
    ]);
  });

  it.each(['settle', 'leave'])('does not clear an override after grant loss during %s', async method => {
    const t = tablet();
    let allowed = true;
    t.sendStage.mockImplementationOnce(async () => { allowed = false; return { ok: true }; });
    await t.gateway[method](piano, { signal: { cancelled: false, authorized: async () => allowed } });
    expect(t.sendStage).toHaveBeenCalledOnce();
    expect(t.screen.clearOverride).not.toHaveBeenCalled();
  });

  it('goes back to its own menu when the show is over', async () => {
    const t = tablet();
    await settled(t.gateway.leave(piano));
    expect(t.sendStage).toHaveBeenCalledWith('piano-tablet', { action: 'end' }, expect.any(String));
    expect(t.screen.clearOverride).toHaveBeenCalledWith('piano-tablet');
  });

  it('waits for a tablet that is waking, and still asks one that is never heard from', async () => {
    const t = tablet();
    t.state.fresh = false;
    const waking = t.gateway.rest(piano, { title: 'Winter show' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.sendStage).not.toHaveBeenCalled();
    t.state.fresh = true;
    expect((await settled(waking)).ok).toBe(true);
    t.state.fresh = false;
    t.sendStage.mockResolvedValue({ ok: false, code: 'DEVICE_REFUSED', error: 'Timeout waiting for ack' });
    expect(await settled(t.gateway.rest(piano))).toMatchObject({ ok: false, status: 'failed', reason: 'The piano tablet is not answering. Is it on?' });
  });

  it('a screen that cannot be held on does not stop the show', async () => {
    const t = tablet();
    t.screen.setOverride.mockRejectedValue(new Error('no route'));
    expect((await settled(t.gateway.rest(piano))).ok).toBe(true);
  });

  const song = { kind: 'play', content: 'plex:11', title: 'A song' };
  it('says a song is on only once the tablet says it is playing', async () => {
    const t = tablet();
    const run = t.gateway.run(piano, song, { operatorId: 'test-parent' });
    await vi.advanceTimersByTimeAsync(2000);
    t.state.snapshot = { state: 'playing', currentItem: { contentId: 'plex:11' } };
    expect(await settled(run)).toEqual({ ok: true, status: 'on' });
    expect(t.sendStage.mock.calls[0][1]).toEqual({ action: 'karaoke', userId: 'test-parent', contentId: 'plex:11', title: 'A song', askParent: true });
  });
  it('says sent when the tablet took the song and never said it plays', async () => {
    expect(await settled(tablet().gateway.run(piano, song, { operatorId: 'test-parent' }))).toEqual({ ok: true, status: 'sent' });
  });
  it('passes on the words of a closed karaoke gate', async () => {
    const t = tablet();
    t.sendStage.mockResolvedValue({ ok: false, code: 'KARAOKE_CLOSED', error: 'Approve it on your phone, then tap the song again.' });
    expect(await settled(t.gateway.run(piano, song, { operatorId: 'test-parent' })))
      .toEqual({ ok: false, status: 'failed', code: 'KARAOKE_CLOSED', reason: 'Approve it on your phone, then tap the song again.' });
  });

  it('passes on that the music did not load', async () => {
    const t = tablet();
    t.sendStage.mockResolvedValue({ ok: false, code: 'SCORE_NOT_LOADED', error: 'The music did not load. Tap it again.' });
    expect(await settled(t.gateway.run(piano, { kind: 'open', person, content: 'files:a.musicxml' })))
      .toEqual({ ok: false, status: 'failed', code: 'SCORE_NOT_LOADED', reason: 'The music did not load. Tap it again.' });
  });

  it('gives the screen back when the show leaves, even if the card did not go up', async () => {
    const t = tablet();
    t.sendStage.mockRejectedValue(new Error('gone'));
    await expect(t.gateway.settle(piano)).rejects.toThrow('gone');
    expect(t.screen.clearOverride).toHaveBeenCalledWith('piano-tablet');
    expect(t.screen.setOverride).not.toHaveBeenCalled();
  });
});

describe('a TV', () => {
  function tv({ power = 'on' } = {}) {
    const state = { power, fresh: true, scene: { kind: 'home', ready: true }, snapshot: null, call: false };
    const ports = {
      sessions: sessionsFor(state),
      sendDisplay: vi.fn(async (_id, ref) => { state.scene = { kind: 'active', ref, ready: true, paused: false }; return { ok: true }; }),
      tracker: { current: () => state.scene && { scene: state.scene, lastSeen: Date.now() } },
      wakeAndLoad: { execute: vi.fn(async () => ({ ok: true })) },
      fleet: { state: async () => ({ kind: 'ok', state: { power: { displays: { tv: state.power } } } }),
        volume: vi.fn(async (_id, level) => ({ kind: 'ok', result: { ok: true }, level })), volumeState: vi.fn(async () => ({ kind: 'ok', result: { ok: true, level: 30 } })) },
      receivers: { isFresh: () => state.fresh, isWarm: () => true }, hasActiveCall: () => state.call,
    };
    ports.sessions.input.mockImplementation(async (_id, { action }) => { if (action === 'home') state.scene = { kind: 'home', ready: true }; return { ok: true }; });
    let n = 0;
    return { state, ...ports, gateway: new ScreenRoomGateway({ ...ports, clock, scheduler, newId: () => `c${++n}`, logger }) };
  }
  const film = { kind: 'play', content: 'plex:9' };

  it('never goes home for a look or between two films, so no menu can show', async () => {
    const t = tv();
    t.state.scene = { kind: 'media', ready: true };
    await settled(t.gateway.rest(hall));
    await settled(t.gateway.rest(hall, { look: 'art:dinner' }));
    t.state.scene = { kind: 'media', ready: true };
    await settled(t.gateway.run(hall, film, { under: 'art:late' }));
    expect(t.sessions.input).not.toHaveBeenCalled();
    expect(t.sendDisplay.mock.calls.map(([, ref, , how]) => [ref, how])).toEqual([
      ['art:winter', { stay: 'show' }], ['art:dinner', { stay: 'show' }], ['art:late', { stay: 'show' }]]);
    expect(t.sendDisplay.mock.invocationCallOrder[2]).toBeLessThan(t.wakeAndLoad.execute.mock.invocationCallOrder[0]);
  });

  it('puts a picture under what plays, and leaves a TV that is not there alone', async () => {
    const t = tv();
    await t.gateway.layUnder(hall, 'art:late');
    expect(t.sendDisplay).toHaveBeenCalledWith('hall-tv', 'art:late', expect.any(String), { stay: 'under' });
    t.state.fresh = false;
    await t.gateway.layUnder(hall, 'art:late');
    await t.gateway.layUnder(hall, null);
    expect(t.sendDisplay).toHaveBeenCalledTimes(1);
  });

  it('goes to the TV’s own menu when the show is over, a dark panel included', async () => {
    const t = tv({ power: 'off' });
    t.state.scene = { kind: 'art', ref: 'art:winter', ready: true };
    expect(await settled(t.gateway.leave(hall))).toEqual({ ok: true, status: 'on' });
    expect(t.sessions.input).toHaveBeenCalledWith('hall-tv', expect.objectContaining({ action: 'home' }));
    expect(t.wakeAndLoad.execute).not.toHaveBeenCalled();
  });

  it('shows a picture without its music in a second room, a TV that is off included', async () => {
    const t = tv({ power: 'off' });
    t.wakeAndLoad.execute.mockImplementation(async () => { t.state.scene = { kind: 'active', ref: 'art:winter', ready: true }; return { ok: true }; });
    await settled(t.gateway.rest(hall, { silent: true }));
    expect(t.wakeAndLoad.execute.mock.calls[0][1]).toEqual({ display: 'art:winter', stay: 'show', silent: true });
    t.state.power = 'on';
    await settled(t.gateway.rest(hall, { silent: true }));
    expect(t.sendDisplay.mock.calls[0][3]).toEqual({ stay: 'show', silent: true });
  });

  it('a game is on once the TV names it, with the session its host joins', async () => {
    const t = tv();
    t.wakeAndLoad.execute.mockImplementation(async () => { t.state.scene = { kind: 'other', ready: true, app: { id: 'party-games' } }; return { ok: true }; });
    expect((await settled(t.gateway.run(hall, { kind: 'start', content: 'party-games/jeopardy:x' }))).status).toBe('on');
    expect(t.gateway.status(hall).game).toBeNull();
    t.state.scene.app = { id: 'party-games', sessionId: 's1', title: 'Jeopardy' };
    expect(t.gateway.status(hall).game).toEqual({ sessionId: 's1', title: 'Jeopardy' });
    t.state.scene = null;
    expect(t.gateway.app(hall)).toBeUndefined();
  });

  it('makes a look that is already up the one that stays, without waiting for it', async () => {
    const t = tv();
    t.state.scene = { kind: 'active', ref: 'art:winter', ready: true };
    expect(await settled(t.gateway.rest(hall))).toEqual({ ok: true, status: 'on' });
    expect(t.sendDisplay).toHaveBeenCalledTimes(1);
    expect(t.sessions.input).not.toHaveBeenCalled();
    t.state.fresh = false;
    expect((await settled(t.gateway.rest(hall))).ok).toBe(true);
    expect([t.sendDisplay.mock.calls.length, t.wakeAndLoad.execute.mock.calls.length]).toEqual([1, 0]);
  });

  it('puts the look up over what is on, and waits to see it', async () => {
    const t = tv();
    t.state.scene = { kind: 'media', ready: true };
    expect((await settled(t.gateway.rest(hall))).status).toBe('on');
    expect(t.sendDisplay).toHaveBeenCalledWith('hall-tv', 'art:winter', expect.any(String), { stay: 'show' });
  });

  it('tells what the show put on from what somebody else did', () => {
    const t = tv(), ours = { content: 'plex:9', app: 'party-games', looks: ['art:winter'] };
    const other = (scene, playing = null) => {
      t.state.scene = scene;
      t.state.snapshot = playing && { state: 'playing', currentItem: { contentId: playing } };
      return t.gateway.usedElsewhere(hall, ours);
    };
    expect([other(null), other({ kind: 'home', ready: true }), other({ kind: 'media', ready: true }), other({ kind: 'media', ready: true }, 'plex:9'),
      other({ kind: 'active', ref: 'art:winter', ready: true }, 'plex:song'), other({ kind: 'other', app: { id: 'party-games' } })]).toEqual(Array(6).fill(false));
    expect([other({ kind: 'media', ready: true }, 'plex:77'), other({ kind: 'active', ref: 'art:sea', ready: true }), other({ kind: 'other', app: { id: 'piano' } })])
      .toEqual([true, true, true]);
  });

  it('works on a TV that sits at home and says nothing', async () => {
    const t = tv();
    t.state.scene = null;
    t.sessions.input.mockResolvedValue({ ok: true });
    expect((await settled(t.gateway.rest(hall))).status).toBe('on');
  });

  it('never says a look is up that the TV has not shown', async () => {
    const t = tv();
    t.sendDisplay.mockResolvedValue({ ok: true });
    expect(await settled(t.gateway.rest(hall))).toMatchObject({ ok: false, code: 'NOT_CONFIRMED' });
  });

  it('says so when what is on does not close', async () => {
    const t = tv();
    t.state.scene = { kind: 'media', ready: true };
    t.sendDisplay.mockResolvedValue({ ok: true });
    expect(await settled(t.gateway.rest(hall))).toMatchObject({ code: 'NOT_CONFIRMED' });
    t.sessions.input.mockResolvedValue({ ok: true });
    expect(await settled(t.gateway.leave(hall))).toMatchObject({ code: 'HOME_TIMEOUT' });
  });

  it('wakes a TV that is off, with a guard that stands down for a call', async () => {
    const t = tv({ power: 'off' });
    t.wakeAndLoad.execute.mockImplementation(async () => { t.state.scene = { kind: 'active', ref: 'art:winter', ready: true }; return { ok: true }; });
    expect((await settled(t.gateway.rest(hall))).status).toBe('on');
    const [, query, options] = t.wakeAndLoad.execute.mock.calls[0];
    expect(query).toEqual({ display: 'art:winter', stay: 'show' });
    expect(options.guardAmbience()).toBe(true);
    t.state.call = true;
    expect(options.guardAmbience()).toBe(false);
  });

  it('passes current grant checks into the delayed loader', async () => {
    const t = tv({ power: 'off' });
    let allowed = true;
    const signal = { cancelled: false, authorized: async () => allowed };
    await settled(t.gateway.run(hall, { kind: 'start', content: 'game' }, { signal }));
    const options = t.wakeAndLoad.execute.mock.calls[0][2];
    allowed = false;
    expect(options.isCancelled()).toBe(false);
    expect(await options.authorizeDispatch()).toBe(false);
  });

  it('leaves a TV off that somebody switched off, when the show has moved on', async () => {
    const t = tv({ power: 'off' });
    expect((await settled(t.gateway.settle(hall))).ok).toBe(true);
    expect(t.wakeAndLoad.execute).not.toHaveBeenCalled();
  });

  it('plays a film from the start and says on when the TV says it plays', async () => {
    const t = tv();
    const run = t.gateway.run(hall, film);
    await vi.advanceTimersByTimeAsync(30_000);
    t.state.snapshot = { state: 'playing', currentItem: { contentId: 'plex:9' } };
    expect(await settled(run)).toEqual({ ok: true, status: 'on' });
    expect(t.wakeAndLoad.execute.mock.calls[0][1]).toEqual({ play: 'plex:9', endOfQueue: 'stop', startSeconds: 0 });
  });
  /** A load that is over when told to be. */
  function heldLoad(t) {
    let answer;
    t.wakeAndLoad.execute.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    return (value = { ok: true }) => answer(value);
  }
  const playing = { state: 'playing', currentItem: { contentId: 'plex:9' } };

  it('does not believe the page before the TV has taken the film', async () => {
    const t = tv({ power: 'off' }), answer = heldLoad(t);
    t.state.snapshot = playing;
    let over = false;
    const run = t.gateway.run(hall, film).finally(() => { over = true; });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(over).toBe(false);
    answer();
    expect((await settled(run)).status).toBe('on');
  });

  it('does not believe a page behind a dark panel that says the look is up', async () => {
    const t = tv({ power: 'off' }), answer = heldLoad(t);
    t.state.scene = { kind: 'active', ref: 'art:winter', ready: true };
    const rest = t.gateway.rest(hall);
    await vi.advanceTimersByTimeAsync(10_000);
    answer({ ok: false, failedStep: 'power' });
    expect(await settled(rest)).toMatchObject({ code: 'TV_NOT_ON' });
  });

  it('waits for the last load to be over before the next command', async () => {
    const t = tv({ power: 'off' }), answer = heldLoad(t), signal = { cancelled: false };
    void t.gateway.run(hall, film, { signal });
    await vi.advanceTimersByTimeAsync(2000);
    signal.cancelled = true;
    const rest = t.gateway.rest(hall);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.wakeAndLoad.execute).toHaveBeenCalledTimes(1);
    t.wakeAndLoad.execute.mockImplementation(async () => { t.state.scene = { kind: 'active', ref: 'art:winter', ready: true }; return { ok: true }; });
    answer({ ok: false, cancelled: true });
    expect((await settled(rest)).status).toBe('on');
    expect(t.wakeAndLoad.execute.mock.calls[1][1]).toEqual({ display: 'art:winter', stay: 'show' });
  });

  it('gives up on a load that is never over within the time of one tap', async () => {
    const t = tv();
    heldLoad(t);
    void t.gateway.run(hall, { kind: 'start', content: 'a/b' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await settled(t.gateway.rest(hall, { until: Date.now() + 5000 }), 6000)).toMatchObject({ code: 'TV_BUSY' });
    await vi.advanceTimersByTimeAsync(180_000);
    expect((await settled(t.gateway.rest(hall))).ok).toBe(true);
  });

  it('a game does not take the answer to another load for its own', async () => {
    const t = tv();
    t.wakeAndLoad.execute.mockResolvedValue({ ok: true, dispatchId: 'somebody-else' });
    expect(await settled(t.gateway.run(hall, { kind: 'start', content: 'a/b' }))).toMatchObject({ ok: false, code: 'TV_BUSY' });
  });

  it('a matching film cannot confirm a different dispatch id', async () => {
    const t = tv();
    t.state.snapshot = playing;
    t.wakeAndLoad.execute.mockResolvedValue({ ok: true, dispatchId: 'old-load' });
    expect(await settled(t.gateway.run(hall, film))).toMatchObject({ ok: false, code: 'TV_BUSY' });
  });

  it('a film that starts after 70 seconds is still on, within the phone’s time', async () => {
    const t = tv({ power: 'off' }), answer = heldLoad(t);
    const run = t.gateway.run(hall, film);
    await vi.advanceTimersByTimeAsync(70_000);
    t.state.snapshot = playing;
    answer();
    expect((await settled(run, 2000)).status).toBe('on');
  });

  it('closes what is playing before a film, in a room without a picture', async () => {
    const t = tv();
    t.state.scene = { kind: 'media', ready: true };
    t.wakeAndLoad.execute.mockImplementation(async () => { t.state.snapshot = playing; return { ok: true }; });
    expect((await settled(t.gateway.run(hall, film))).status).toBe('on');
    expect(t.sessions.input).toHaveBeenCalledWith('hall-tv', expect.objectContaining({ action: 'home' }));
    expect(t.sessions.input.mock.invocationCallOrder[0]).toBeLessThan(t.wakeAndLoad.execute.mock.invocationCallOrder[0]);
  });

  it('waits out the time in which the TV drops the same film sent twice', async () => {
    const t = tv();
    t.state.snapshot = playing;
    await settled(t.gateway.run(hall, film));
    const again = t.gateway.run(hall, film);
    await vi.advanceTimersByTimeAsync(2500);
    expect(t.wakeAndLoad.execute).toHaveBeenCalledTimes(1);
    await settled(again);
    expect(t.wakeAndLoad.execute).toHaveBeenCalledTimes(2);
  });

  it('a look whose answer got lost counts when the TV shows it', async () => {
    const t = tv(), lost = { ok: false, code: 'DEVICE_REFUSED', error: 'Timeout waiting for ack' };
    t.sendDisplay.mockImplementationOnce(async (_id, ref) => { t.state.scene = { kind: 'active', ref, ready: true }; return lost; });
    expect((await settled(t.gateway.rest(hall))).status).toBe('on');
    t.state.scene = { kind: 'home', ready: true };
    t.sendDisplay.mockResolvedValueOnce(lost);
    expect(await settled(t.gateway.rest(hall))).toMatchObject({ reason: 'The hall TV is not answering. Is it on?' });
  });

  it('says sent for a film the TV took and does not report, and late for one it has not taken yet', async () => {
    expect(await settled(tv().gateway.run(hall, film))).toEqual({ ok: true, status: 'sent' });
    const slow = tv({ power: 'off' });
    heldLoad(slow);
    expect(await settled(slow.gateway.run(hall, film), 76_000)).toMatchObject({ ok: false, code: 'NOT_CONFIRMED', late: true });
  });

  it('fails a film that will not load, or that a call is in the way of', async () => {
    const off = tv();
    off.wakeAndLoad.execute.mockResolvedValue({ ok: false, failedStep: 'power' });
    expect(await settled(off.gateway.run(hall, film))).toMatchObject({ reason: 'The hall TV did not turn on.' });
    const call = tv();
    call.state.call = true;
    expect(await settled(call.gateway.run(hall, film))).toMatchObject({ code: 'IN_CALL' });
    expect(call.wakeAndLoad.execute).not.toHaveBeenCalled();
  });
  it('stops waiting for a film when the tap is called off, and tells the loader', async () => {
    const t = tv(), signal = { cancelled: false };
    const run = t.gateway.run(hall, film, { signal });
    await vi.advanceTimersByTimeAsync(1000);
    signal.cancelled = true;
    expect(await settled(run, 1000)).toMatchObject({ code: 'SUPERSEDED' });
    expect(t.wakeAndLoad.execute.mock.calls[0][2].isCancelled()).toBe(true);
  });

  it('a game is sent, never on', async () => {
    const t = tv();
    expect(await settled(t.gateway.run(hall, { kind: 'start', content: 'party-games/charades:fhe' }))).toEqual({ ok: true, status: 'sent' });
    expect(t.wakeAndLoad.execute.mock.calls[0][1]).toEqual({ open: 'party-games/charades:fhe' });
  });

  it('presses, pauses and sets the volume', async () => {
    const t = tv();
    await t.gateway.control(hall, 'left');
    await t.gateway.control(hall, 'back');
    expect(t.sessions.input.mock.calls.map(([, press]) => press)).toEqual([
      expect.objectContaining({ action: 'navigate', direction: 'left' }), expect.objectContaining({ action: 'escape' })]);
    expect((await t.gateway.control(hall, 'pause')).ok).toBe(true);
    expect((await t.gateway.control(hall, 'volume', 40)).ok).toBe(true);
    expect(t.gateway.status(hall).volume).toBe(40);
  });

  it('believes the art scene about its music being paused', async () => {
    const t = tv();
    t.state.scene = { kind: 'active', ref: 'art:winter', ready: true, paused: false };
    t.sessions.transport.mockResolvedValue({ ok: false, code: 'ART_SCENE_ACTIVE' });
    const pause = t.gateway.control(hall, 'pause');
    await vi.advanceTimersByTimeAsync(500);
    t.state.scene = { ...t.state.scene, paused: true };
    expect(await settled(pause)).toEqual({ ok: true, status: 'on' });
    expect(t.gateway.status(hall).media).toEqual({ state: 'paused', position: null, duration: null });
    expect((await settled(t.gateway.control(hall, 'play'))).ok).toBe(false);
  });

  it('reads the volume behind the answer', async () => {
    const t = tv();
    expect(t.gateway.status(hall).volume).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.gateway.status(hall).volume).toBe(30);
    expect(t.fleet.volumeState).toHaveBeenCalledTimes(1);
  });
});
