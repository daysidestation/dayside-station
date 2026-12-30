/**
 * A load that opens a game (`display` with a game's id): refused before anything is switched on when the screen
 * cannot run it, or this player or this hour is not allowed; otherwise one `display` command with the game's own app.
 * Whose game it is never travels with it: the grant does.
 */
import { describe, it, expect, vi } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { loadIntent } from './wakeAndLoadQuery.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const ID = 'retroarch:gb/sample-game';
const GAME = { contentId: ID, opensAs: 'app:game/gb/sample-game', title: 'Sample Game', catalogSystem: 'gameboy', systemLabel: 'Game Boy Color',
  library: { system: 'gb', gameId: 'sample-game' }, reportsAs: ['arcade:gb/sample-game', ID] };
const words = (games, more = {}) => ({ transport: ['play'], queue: [], config: [], input: [], load: ['play-now', 'display'], reading: [], games, ...more });
const shown = (contentId = 'arcade:gb/sample-game', more = {}) => ({ sessionId: 's1', state: 'paused', currentItem: { contentId, format: 'game' }, meta: { ownerId: 'tv' }, ...more });
const video = { sessionId: 's0', state: 'playing', currentItem: { contentId: 'plex:1', format: 'video' }, meta: { ownerId: 'tv' } };
const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

function build({ game = GAME, capabilities = words(['gb:web']), lastWords = null, admit = { ok: true, player: 'child-a' }, ack = { ok: true }, subscribers = 1,
  baseline = null, loadContent = { ok: true }, power = { ok: true, verified: true }, ready = true, deviceScreens = null } = {}) {
  let report = null; const later = []; const order = [];
  const device = { hasCapability: (name) => name === 'deviceControl', powerOn: vi.fn(async () => { order.push('power'); return power; }), defaultVolume: null,
    prepareForContent: vi.fn().mockResolvedValue({ ok: true, coldRestart: false }), loadContent: vi.fn().mockResolvedValue(loadContent) };
  const gateway = {
    publishProgress: vi.fn(), screenSubscriberCount: () => subscribers, buildCommand: vi.fn((x) => x), publishScreenCommand: vi.fn(),
    awaitCommandAck: vi.fn(() => (typeof ack === 'function' ? ack() : ack instanceof Error ? Promise.reject(ack) : Promise.resolve(ack))),
    canObserveDeviceState: () => true, subscribeDeviceState: (_id, listener) => { report = listener; return () => { report = null; }; },
  };
  const games = {
    describe: vi.fn(async () => { order.push('describe'); return game; }),
    admit: vi.fn(async () => { order.push('admit'); return typeof admit === 'function' ? admit() : admit; }), release: vi.fn(),
  };
  const prewarmService = { prewarm: vi.fn() };
  const runtime = testApplicationRuntime();
  let ids = 0;
  const svc = new WakeAndLoadService({ ...runtime, createDispatchId: () => `made-${++ids}`,
    scheduler: { ...runtime.scheduler, wait: async () => {}, after: (ms, task) => { const row = { ms, task }; later.push(row); return () => { later.splice(later.indexOf(row), 1); }; }, withDeadline: (work) => work },
    contentRequiresCamera: () => false, games, prewarmService, deviceScreens,
    deviceLivenessService: { getLastSnapshot: () => baseline && { online: true, snapshot: baseline } },
    deviceService: { get: () => device }, readinessPolicy: { isReady: async () => ({ ready }) }, screenGateway: gateway,
    commandHandlerLivenessService: { isFresh: () => true, capabilitiesOf: () => capabilities, lastGameWordsOf: () => lastWords }, logger });
  const steps = (step) => gateway.publishProgress.mock.calls.map(([event]) => event).filter((event) => event.step === step);
  const fire = (ms) => Promise.all(later.filter((row) => row.ms === ms).map((row) => row.task()));
  return { svc, gateway, device, games, prewarmService, order, steps, fire, publish: (snapshot) => report?.({ deviceId: 'tv', reason: 'change', snapshot }) };
}
const run = (svc, query = {}, options = {}) => svc.execute('tv', { display: ID, player: 'child-a', start: 'new', ...query },
  { dispatchId: 'd-1', deferredRetry: false, senderId: 'adult-a', ...options });

describe('a game is refused before anything is switched on', () => {
  it.each([
    ['a screen that runs other games', { capabilities: words(['nes:web']) }, 'Cannot run Game Boy Color games'],
    ['a screen that runs none', { capabilities: words([]) }, 'Cannot run Game Boy Color games'],
    ['a game with no copy for a page', { game: { ...GAME, library: null } }, 'No copy of this game for this kind of screen yet'],
    ['a screen with its own emulator', { capabilities: words(['gameboy:native']) }, 'No copy of this game for this kind of screen yet'],
    ['a screen that has to fetch it first', { capabilities: words(['gb:download']) }, 'No copy of this game for this kind of screen yet'],
    ['a screen that never said', { capabilities: null }, 'This screen has not said which games it runs'],
  ])('%s', async (_name, given, error) => {
    const { svc, device, games, gateway } = build(given);
    expect(await run(svc)).toMatchObject({ ok: false, failedStep: 'load', code: 'UNSUPPORTED', error });
    expect(games.admit).not.toHaveBeenCalled();
    expect(device.powerOn).not.toHaveBeenCalled();
    expect(gateway.publishScreenCommand).not.toHaveBeenCalled();
  });

  it('a game nobody has', async () => {
    const { svc, device } = build({ game: null });
    expect(await run(svc)).toMatchObject({ ok: false, code: 'CONTENT_NOT_FOUND', error: 'This game is not on this server' });
    expect(device.powerOn).not.toHaveBeenCalled();
  });

  it('the player or the hour, with the code of the refusal', async () => {
    const { svc, device, steps } = build({ admit: { ok: false, code: 'OUTSIDE_SCHEDULE', error: 'Games are not available right now' } });
    expect(await run(svc)).toMatchObject({ ok: false, failedStep: 'load', code: 'OUTSIDE_SCHEDULE', error: 'Games are not available right now' });
    expect(device.powerOn).not.toHaveBeenCalled();
    expect(steps('load')).toEqual([expect.objectContaining({ status: 'failed', error: 'Games are not available right now' })]);
  });

  it('a screen that is off is asked by its last words, and only then is it switched on', async () => {
    const { svc, order } = build({ capabilities: null, lastWords: ['gb:web'] });
    expect((await run(svc)).ok).toBe(true);
    expect(order).toEqual(['describe', 'admit', 'power']);
  });

  it('a fault while it is asked switches nothing on', async () => {
    const { svc, device } = build({ admit: () => { throw new Error('disk'); } });
    await expect(run(svc)).rejects.toThrow('disk');
    expect(device.powerOn).not.toHaveBeenCalled();
  });
});

describe('a game on its way to a screen', () => {
  it('asks for the sender, the player and the start under an id of its own, not the caller\'s', async () => {
    const { svc, games } = build();
    const asker = { account: null, atHome: true };
    await run(svc, {}, { asker }); await run(svc);
    expect(games.admit).toHaveBeenNthCalledWith(1, { deviceId: 'tv', contentId: ID, senderId: 'adult-a', asker, player: 'child-a', start: 'new', sendId: expect.stringMatching(/^made-/) });
    const [[first], [second]] = games.admit.mock.calls;
    expect(first.sendId).not.toBe(second.sendId);
  });

  it('a warm screen gets one display command, with neither the player nor the start', async () => {
    const { svc, gateway, device, prewarmService } = build();
    expect(await run(svc, { endOfQueue: 'off', paused: '1' }, { origin: { kind: 'device', id: 'browser:phone' } })).toMatchObject({ ok: true, playbackReport: 'watched' });
    expect(gateway.publishScreenCommand).toHaveBeenCalledExactlyOnceWith('tv', expect.objectContaining({ command: 'display', commandId: 'd-1', params: { contentId: 'app:game/gb/sample-game' } }));
    expect(device.loadContent).not.toHaveBeenCalled();
    expect(prewarmService.prewarm).not.toHaveBeenCalled();
  });

  it('a cold screen gets the same in its address', async () => {
    const { svc, gateway, device } = build({ subscribers: 0 });
    expect((await run(svc)).ok).toBe(true);
    expect(gateway.publishScreenCommand).not.toHaveBeenCalled();
    expect(device.loadContent).toHaveBeenCalledExactlyOnceWith(expect.any(String), { display: 'app:game/gb/sample-game', dispatchId: 'd-1' }, { verifyAsync: true });
  });

  it('two players or two starts are two loads', () => {
    const intents = [{}, { player: 'child-a' }, { player: 'child-b' }, { player: 'child-a', start: 'new' }].map((more) => loadIntent({ display: ID, ...more }));
    expect(new Set(intents).size).toBe(4);
  });

  it('waits 15 seconds for a game, and for a screen that has one to save first', async () => {
    const sent = build();
    await run(sent.svc);
    expect(sent.gateway.awaitCommandAck).toHaveBeenCalledWith('tv', 'd-1', 15_000);
    const over = build({ baseline: shown() });
    await over.svc.execute('tv', { play: 'plex:2' }, { dispatchId: 'd-2', deferredRetry: false });
    expect(over.gateway.awaitCommandAck).toHaveBeenCalledWith('tv', 'd-2', 15_000);
    const plain = build({ baseline: video });
    await plain.svc.execute('tv', { play: 'plex:2' }, { dispatchId: 'd-3', deferredRetry: false });
    expect(plain.gateway.awaitCommandAck).toHaveBeenCalledWith('tv', 'd-3', 4000);
  });

  it.each([['a game', (svc) => run(svc), {}], ['a video over a game that cannot be saved', (svc) => svc.execute('tv', { play: 'plex:2' }, { dispatchId: 'd-1', deferredRetry: false }), { baseline: shown() }]])(
    'a refusal with a code ends the load of %s: no page address, no second send', async (_name, load, given) => {
      const { svc, gateway, device } = build({ ...given, ack: { ok: false, code: 'SAVE_FAILED', error: 'The game could not be saved' } });
      expect(await load(svc)).toMatchObject({ ok: false, failedStep: 'load', code: 'SAVE_FAILED', error: 'The game could not be saved' });
      expect(gateway.publishScreenCommand).toHaveBeenCalledTimes(1);
      expect(device.loadContent).not.toHaveBeenCalled();
    });
});

describe('the send is taken back only when the game cannot have opened', () => {
  const sent = ({ games }) => games.admit.mock.calls[0][0].sendId;
  it.each([
    ['the screen refused it', { ack: { ok: false, code: 'SAVE_FAILED', error: 'no' } }],
    ['the page refused it', { subscribers: 0, ack: { ok: false, code: 'UNSUPPORTED', error: 'no' } }],
    ['the screen did not come on', { power: { ok: false, error: 'dead' } }],
    ['nothing is connected', { subscribers: 0, loadContent: { ok: false, error: 'Screen not connected' } }],
  ])('taken back: %s', async (_name, given) => {
    const built = build(given);
    expect((await run(built.svc)).ok).toBe(false);
    expect(built.games.release).toHaveBeenCalledExactlyOnceWith(sent(built));
  });

  it('kept when nobody answered: the game may have opened', async () => {
    const built = build({ ack: new Error('waitForMessage timed out') });
    await run(built.svc);
    await built.fire(90_000);
    expect(built.steps('playback')).toEqual([expect.objectContaining({ status: 'timeout' })]);
    expect(built.games.release).not.toHaveBeenCalled();
  });

  it('kept for the retry 45 seconds later, which asks again under the same id', async () => {
    const built = build({ power: { ok: false, verifyFailed: true }, ready: false });
    await run(built.svc, {}, { deferredRetry: undefined });
    expect(built.games.release).not.toHaveBeenCalled();
    await built.fire(45_000);
    expect(built.games.admit).toHaveBeenCalledTimes(2);
    expect(built.games.admit.mock.calls[1][0]).toEqual(built.games.admit.mock.calls[0][0]);
    expect(built.games.release).toHaveBeenCalledExactlyOnceWith(sent(built));
  });
});

describe('a retry that is refused', () => {
  it('takes back what the first try left', async () => {
    let asked = 0;
    const built = build({ power: { ok: false, verifyFailed: true }, ready: false,
      admit: () => (asked++ ? { ok: false, code: 'OUTSIDE_SCHEDULE', error: 'no' } : { ok: true, player: null }) });
    await run(built.svc, {}, { deferredRetry: undefined });
    await built.fire(45_000);
    expect(built.games.release).toHaveBeenCalledExactlyOnceWith(built.games.admit.mock.calls[0][0].sendId);
  });
});

describe('a game has started when the screen reports it', () => {
  it.each(['paused', 'playing'])('%s', async (state) => {
    const { svc, steps, publish } = build();
    await run(svc);
    publish(shown('arcade:gb/other-game')); publish(shown(undefined, { state: 'loading' }));
    expect(steps('playback')).toEqual([]);
    publish(shown(undefined, { state }));
    expect(steps('playback')).toEqual([expect.objectContaining({ status: 'confirmed', matchedBy: 'game', contentId: 'arcade:gb/sample-game' })]);
  });

  it('the same game open before the load proves nothing until the screen answers', async () => {
    const unanswered = build({ baseline: shown(), ack: new Error('timed out') });
    await run(unanswered.svc);
    unanswered.publish(shown());
    expect(unanswered.steps('playback')).toEqual([]);
    const answered = build({ baseline: shown() });
    await run(answered.svc);
    expect(answered.steps('playback')).toHaveLength(1);
  });
});

describe('a screen that says the game did not start', () => {
  const failed = { deviceId: 'tv', contentId: 'arcade:gb/sample-game', code: 'NO_COPY' };
  const words_ = expect.objectContaining({ status: 'failed', error: 'This game is not on this server', detail: expect.any(String), code: 'NO_COPY' });

  it('ends the wait in words, and takes the send back', async () => {
    const { svc, games, steps, publish } = build();
    await run(svc);
    svc.startFailed({ ...failed, deviceId: 'other-tv' }); svc.startFailed({ ...failed, contentId: 'arcade:gb/other-game' });
    expect(steps('playback')).toEqual([]);
    svc.startFailed(failed); svc.startFailed(failed); publish(shown());
    expect(steps('playback')).toEqual([words_]);
    expect(games.release).toHaveBeenCalledTimes(1);
  });

  it('takes the send back for a save it cannot read, and keeps it while the screen offers to try again', async () => {
    const damaged = build(); await run(damaged.svc);
    damaged.svc.startFailed({ ...failed, code: 'SAVE_UNREADABLE' });
    expect(damaged.steps('playback')).toEqual([expect.objectContaining({ status: 'failed', error: 'The saved game could not be read', code: 'SAVE_UNREADABLE' })]);
    expect(damaged.games.release).toHaveBeenCalledTimes(1);
    const crashed = build(); await run(crashed.svc);
    crashed.svc.startFailed({ ...failed, code: 'CORE_FAILED' });
    expect(crashed.steps('playback')).toEqual([expect.objectContaining({ status: 'failed', error: 'The game did not start' })]);
    expect(crashed.games.release).not.toHaveBeenCalled();
  });

  it('is heard while the load still waits for an answer', async () => {
    let answer; const { svc, gateway, steps } = build({ ack: () => new Promise((resolve) => { answer = resolve; }) });
    svc.startFailed(failed);
    const load = run(svc);
    await vi.waitFor(() => expect(gateway.publishScreenCommand).toHaveBeenCalled());
    svc.startFailed(failed); answer({ ok: true });
    await load;
    expect(steps('playback')).toEqual([words_]);
  });

  it('names the page of a device with two, as the play meter does', async () => {
    const deviceScreens = { isInside: () => false, deviceOf: (id) => id, settled: () => null, loading: () => () => {}, placeOf: (id) => `${id}~desk`, pageOf: () => 'Sample.Desk' };
    const { svc, steps } = build({ deviceScreens });
    await run(svc);
    svc.startFailed({ ...failed, deviceId: 'sample-desk' });
    expect(steps('playback')).toEqual([words_]);
  });
});

describe('two people and one screen', () => {
  const waking = (more = {}) => {
    let wake; const built = build({ ...more });
    built.device.powerOn.mockImplementation(() => new Promise((resolve) => { wake = () => resolve({ ok: true, verified: true }); }));
    return { ...built, wake: () => wake() };
  };
  const forSomeoneElse = { ok: false, failedStep: 'load', code: 'GAME_OPENING', error: 'The screen is about to open a game for someone else. Try again in a moment.' };
  const unnamed = { player: undefined, start: undefined };

  it.each([
    ['the same game, neither naming a player', unnamed, unnamed, { senderId: 'adult-b' }],
    ['another game', {}, { display: 'retroarch:gb/other-game' }, { senderId: 'adult-b' }],
    ['the same child\'s game, from another parent', {}, {}, { senderId: 'adult-b' }],
    ['nobody known, for another player', {}, { player: 'child-b' }, { senderId: null }],
  ])('while the screen wakes the second is refused in words, and the first opens: %s', async (_name, one, two, second) => {
    const { svc, games, gateway, wake } = waking();
    const first = run(svc, one);
    await vi.waitFor(() => expect(games.admit).toHaveBeenCalledTimes(1));
    expect(await run(svc, two, { dispatchId: 'd-2', ...second })).toMatchObject({ ...forSomeoneElse, dispatchId: 'd-2' });
    wake();
    expect(await first).toMatchObject({ ok: true, dispatchId: 'd-1' });
    expect(games.admit).toHaveBeenCalledTimes(1);
    expect(gateway.publishScreenCommand).toHaveBeenCalledTimes(1);
  });

  it('so is one that comes after the screen took the game and before it shows it; then it may', async () => {
    const { svc, publish } = build();
    await run(svc);
    expect(await run(svc, {}, { senderId: 'adult-b' })).toMatchObject(forSomeoneElse);
    publish(shown());
    expect((await run(svc, {}, { senderId: 'adult-b' })).ok).toBe(true);
  });

  it('a load that failed is in nobody\'s way', async () => {
    const { svc } = build({ admit: { ok: false, code: 'GAME_OWNED', error: 'no' } });
    await run(svc);
    expect(await run(svc, {}, { senderId: 'adult-b' })).toMatchObject({ code: 'GAME_OWNED' });
  });

  it('the same person sending again is one load, and with another player it is a second one', async () => {
    const { svc, games, wake, device } = waking();
    const loads = [run(svc, unnamed), run(svc, unnamed)];
    await vi.waitFor(() => expect(device.powerOn).toHaveBeenCalled());
    const changed = run(svc, { player: 'child-b' });
    device.powerOn.mockResolvedValue({ ok: true, verified: true });
    wake();
    expect((await Promise.all([...loads, changed])).map(({ ok }) => ok)).toEqual([true, true, true]);
    expect(games.admit.mock.calls.map(([{ player }]) => player)).toEqual([undefined, 'child-b']);
  });

  it('the sender, or whoever is signed in there, is part of what a load is for', () => {
    const intents = [{}, { senderId: 'adult-a' }, { senderId: 'adult-b' }, { asker: { account: 'adult-c', atHome: true } }, { asker: { account: null, atHome: true } }]
      .map((options) => loadIntent({ display: ID, player: 'child-a' }, options));
    expect(new Set(intents).size).toBe(5);
    expect(loadIntent({ display: ID }, { senderId: 'adult-a' })).toBe(loadIntent({ display: ID, player: 'adult-a', start: 'resume' }, { senderId: 'adult-a' }));
    expect(loadIntent({ display: 'plex:1' }, { senderId: 'adult-a' })).toBe(loadIntent({ display: 'plex:1' }, { senderId: 'adult-b' }));
  });
});

describe('a game that takes its time', () => {
  it('says after 15 seconds that it is still starting, unless it opened', async () => {
    const slow = build();
    await run(slow.svc);
    await slow.fire(15_000);
    expect(slow.steps('playback')).toEqual([expect.objectContaining({ status: 'running', detail: 'Still starting', dispatchId: 'd-1' })]);
    slow.publish(shown());
    expect(slow.steps('playback').map(({ status }) => status)).toEqual(['running', 'confirmed']);
    const quick = build();
    await run(quick.svc);
    quick.publish(shown());
    await quick.fire(15_000);
    expect(quick.steps('playback').map(({ status }) => status)).toEqual(['confirmed']);
  });
});

describe('a game on a browser screen', () => {
  const PAGE = 'browser:0123456789abcdef';
  function page({ ack = { ok: true }, state = new Promise(() => {}), capabilities = words(['gb:web']), admit = { ok: true, player: null } } = {}) {
    const steps = []; const sessions = { sendCommand: vi.fn(async () => ack), waitForStateChange: vi.fn(() => state) };
    const games = { describe: async () => GAME, admit: vi.fn(async () => admit), release: vi.fn() };
    const runtime = testApplicationRuntime(); const later = [];
    const svc = new WakeAndLoadService({ ...runtime, scheduler: { ...runtime.scheduler, after: (ms, task) => { later.push({ ms, task }); return () => {}; } }, contentRequiresCamera: () => false, games, deviceService: { get: () => null }, readinessPolicy: {},
      sessionControlService: sessions, screenGateway: { publishProgress: ({ step, status, error }) => steps.push([step, status, error].filter(Boolean).join(':')), buildCommand: (x) => x },
      commandHandlerLivenessService: { capabilitiesOf: () => capabilities, lastGameWordsOf: () => null }, logger });
    return { svc, sessions, games, steps, later, send: () => svc.execute(PAGE, { display: ID, player: 'nobody' }, { dispatchId: 'd-1' }) };
  }

  it('gets the same command and 15 seconds to answer, and is confirmed by its report', async () => {
    const { sessions, steps, send } = page({ state: Promise.resolve(shown()) });
    expect((await send()).ok).toBe(true);
    expect(sessions.sendCommand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ command: 'display', params: { contentId: 'app:game/gb/sample-game' } }), { ackTimeoutMs: 15_000 });
    const opened = sessions.waitForStateChange.mock.calls[0][1];
    expect([opened(shown()), opened(shown('arcade:gb/other-game')), opened(video)]).toEqual([true, false, false]);
    await flush();
    expect(steps).toEqual(['load:running', 'load:done', 'playback:confirmed']);
  });

  it('is refused like any screen', async () => {
    const cannot = page({ capabilities: words([]) });
    expect(await cannot.send()).toMatchObject({ code: 'UNSUPPORTED', error: 'Cannot run Game Boy Color games' });
    const mayNot = page({ admit: { ok: false, code: 'GAME_OWNED', error: 'no' } });
    expect(await mayNot.send()).toMatchObject({ code: 'GAME_OWNED', error: 'no' });
    expect([cannot, mayNot].flatMap(({ sessions }) => sessions.sendCommand.mock.calls)).toEqual([]);
  });

  it('takes the send back when it is not there, and keeps it when it only did not answer', async () => {
    const gone = page({ ack: { ok: false, code: 'DEVICE_OFFLINE', error: 'offline' } });
    expect(await gone.send()).toMatchObject({ ok: false, error: 'Screen not connected' });
    expect(gone.games.release).toHaveBeenCalledTimes(1);
    const slow = page({ ack: { ok: false, code: 'DEVICE_REFUSED', error: 'Device did not acknowledge within 15000ms' } });
    expect((await slow.send()).ok).toBe(false);
    expect(slow.games.release).not.toHaveBeenCalled();
  });

  it('says why the game did not start', async () => {
    const { svc, games, steps, send } = page();
    await send();
    svc.startFailed({ deviceId: 'browser-0123456789abcdef', contentId: 'arcade:gb/sample-game', code: 'CORE_FAILED' });
    await flush();
    expect(steps.at(-1)).toBe('playback:failed:The game did not start');
    expect(games.release).not.toHaveBeenCalled();
  });

  it('says that it is still starting', async () => {
    const { steps, later, send } = page();
    await send();
    later.find(({ ms }) => ms === 15_000).task();
    expect(steps.at(-1)).toBe('playback:running');
  });
});
