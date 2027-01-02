import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { DeviceScreens } from '#apps/devices/services/DeviceScreens.mjs';
import { ScreenContentTracker } from '#apps/devices/services/ScreenContentTracker.mjs';
import { createLiveChessRuntime } from './runtime.mjs';

const SECOND = 1_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
let logged;
const note = (event, facts) => logged.push([event, facts]);
const rootLogger = { child: () => ({ ...quiet, info: note, warn: note }) };
const never = () => new Promise(() => {});

/**
 * A house with two TVs that say what they show the way real ones do, through the real tracker. `opensAfterMs` is how
 * long a TV takes to open a page, and `loads` what it was sent; `load` answers a load in its own way. Each field of `reads` can be replaced to break one read.
 */
function house() {
  let heard;
  let gone;
  const track = () => {
    const tracker = new ScreenContentTracker({ presenceGateway: {
      subscribeScreenPresence: listener => { heard = listener; }, subscribeScreenDisconnections: listener => { gone = listener; },
    }, logger: quiet });
    tracker.start();
    return tracker;
  };
  const beats = new Map();
  const pages = new Map();
  const loading = new Map();
  let sockets = 0;
  const calls = new Set();
  const stories = new Map();
  const arcade = new Map();
  const state = {
    power: { den: 'on', attic: 'on' }, opensAfterMs: 2 * SECOND, opens: true, loads: [], homes: [], calls, stories, arcade,
    stale: new Set(),
    /** As the page does (useScreenPresencePublisher): home is said once, and anything else every 5 s. */
    shows(id, scene) {
      clearInterval(beats.get(id));
      const clientId = pages.get(id)?.clientId ?? `socket-${sockets += 1}`;
      pages.set(id, { clientId, scene });
      const active = scene.kind !== 'home';
      const say = () => heard({ clientId, deviceId: id, active, scene,
        playing: scene.kind === 'other' || scene.kind === 'media' && !scene.paused });
      say();
      if (active) beats.set(id, setInterval(say, 5 * SECOND));
    },
    /** One page of a device with several says once what it shows. */
    saysFrom: (page, countsFor, scene) => heard({ clientId: page, deviceId: page, countsFor, active: scene.kind !== 'home', scene, playing: scene.kind === 'media' }),
    /** The page hangs: its socket stays, and it says nothing more. */
    hangs: id => clearInterval(beats.get(id)),
    drops(id) {
      state.hangs(id);
      gone(pages.get(id).clientId);
      pages.get(id).clientId = null;
    },
    /** The station starts again knowing nothing, and every page comes back and says what it shows. */
    restarts() {
      state.reads.tracker = track();
      for (const [id, page] of pages) { page.clientId = null; state.shows(id, page.scene); }
    },
    showsGame: (id, sessionId) => state.shows(id, { kind: 'other', app: { id: 'chess-watch', sessionId } }),
    reads: {
      placeOf: id => id,
      tracker: track(),
      handlers: { isFresh: id => !state.stale.has(id) },
      displayPower: { isDisplayOn: async id => ({ on: state.power[id] === 'on', state: state.power[id] ?? 'unknown' }) },
      readingSessions: { current: room => stories.get(room) ?? null },
      readingRooms: () => ({ known: true, rooms: { downstairs: { target: 'den' }, upstairs: { device: 'attic' } } }),
      arcadeSessions: {
        findCurrentForDevice: async id => arcade.get(id) ?? null,
        listTrackedDeviceIds: async () => [...arcade.keys()],
      },
      hasActiveCall: id => calls.has(id),
    },
  };
  const devices = [
    { id: 'den', name: 'Den TV', capabilities: { screen: true } },
    { id: 'attic', name: null, capabilities: { screen: true } },
    { id: 'speaker', name: 'Speaker', capabilities: { screen: false } },
  ];
  const wakeAndLoad = { isLoading: id => (loading.get(id) ?? 0) > 0, async execute(id, query, options) {
    state.loads.push({ id, query, options });
    loading.set(id, (loading.get(id) ?? 0) + 1);
    try { return await open(id, query, options); } finally { loading.set(id, loading.get(id) - 1); }
  } };
  async function open(id, query, options) {
    if (state.load) return state.load(id, query, options);
    await new Promise(done => setTimeout(done, state.opensAfterMs));
    if (options.isCancelled()) return { ok: false, cancelled: true, dispatchId: options.dispatchId };
    if (state.opens) { state.power[id] = 'on'; state.showsGame(id, query.display.split('/')[1]); }
    return { ok: true, dispatchId: options.dispatchId };
  }
  state.wakeAndLoad = wakeAndLoad;
  state.services = () => ({ ...state.reads, devices: { listDevices: () => devices }, wakeAndLoad,
    sessions: { input: async (id, { action }) => { state.homes.push([id, action]); if (state.refusesHome) return { ok: false, code: 'DEVICE_OFFLINE' }; state.shows(id, { kind: 'home' }); return { ok: true }; } } });
  return state;
}

let home;
let chess;
let screens;
const pass = ms => vi.advanceTimersByTimeAsync(ms);
const settle = async promise => {
  const outcome = promise.then(value => ({ value }), error => ({ error }));
  await pass(5 * SECOND);
  return outcome;
};
const refusal = async promise => (await settle(promise)).error;
const stateOf = async (game, id) => (await screens.list(game)).find(screen => screen.id === id).state;
async function newGame(host = 'alex', guest = 'robin') {
  const { id } = await chess.offer({ host: { id: host } });
  await chess.join(id, { player: { id: guest } });
  return id;
}

beforeEach(() => {
  vi.useFakeTimers();
  logged = [];
  home = house();
  let next = 0;
  ({ service: chess, screens } = createLiveChessRuntime({
    eventBus: null, rootLogger, isHousehold: () => true, idFactory: () => `g${next += 1}`, scheduler: new NodeApplicationScheduler(), houseScreens: home.services,
  }));
  home.shows('den', { kind: 'home' });
  home.shows('attic', { kind: 'home' });
});
afterEach(() => vi.useRealTimers());

describe('showing a live game on a screen', () => {
  it('lists the screens that can open a page, by the name the house gives them', async () => {
    expect(await screens.list(await newGame())).toEqual([
      { id: 'den', name: 'Den TV', state: null }, { id: 'attic', name: 'attic', state: null },
    ]);
  });

  it('wakes and loads the screen, and says so once the screen itself shows this game', async () => {
    const game = await newGame();
    home.power.den = 'off';
    home.opensAfterMs = 70 * SECOND;
    await settle(screens.show(game, { screenId: 'den' }));
    expect(await stateOf(game, 'den')).toBe('opening');
    expect(home.loads).toMatchObject([{ id: 'den', query: { display: `app:chess-watch/${game}` }, options: { keepVolume: true, deferredRetry: false } }]);
    await pass(70 * SECOND);
    expect(await stateOf(game, 'den')).toBe('open');
    expect(await stateOf(game, 'attic')).toBeNull();
  });

  it.each([
    ['nothing came up', () => { home.opens = false; }],
    ['the load failed', () => { home.load = async () => ({ ok: false }); }],
    ['the load threw', () => { home.load = async () => { throw new Error('no answer'); }; }],
    ['the load never answered', () => { home.load = never; }],
    ['another load was under way and answered instead', () => {
      home.load = async (id, _query, _options) => { home.showsGame(id, 'live-other'); return { ok: true, dispatchId: 'other' }; };
    }],
  ])('says that a screen did not open: %s', async (_why, breaks) => {
    const game = await newGame();
    breaks();
    await settle(screens.show(game, { screenId: 'den' }));
    await pass(180 * SECOND);
    expect(await stateOf(game, 'den')).toBe('failed');
  });

  it('refuses a finished game, a game nobody knows and a screen the house does not have', async () => {
    const game = await newGame();
    expect(await refusal(screens.show(game, { screenId: 'speaker' }))).toMatchObject({ code: 'no_such_screen', status: 404 });
    expect(await refusal(screens.show('live-none', { screenId: 'den' }))).toMatchObject({ code: 'not_found', status: 404 });
    await chess.resign(game, { by: 'alex' });
    expect(await refusal(screens.show(game, { screenId: 'den' }))).toMatchObject({ code: 'game_over', status: 409 });
    expect(home.loads).toEqual([]);
  });
});

const kindsOfBusy = [
  ['a film', () => home.shows('den', { kind: 'media' })],
  ['a paused film', () => home.shows('den', { kind: 'media', paused: true })],
  ['another app', () => home.shows('den', { kind: 'other', app: { id: 'weather' } })],
  ['another chess game', () => home.showsGame('den', 'live-other')],
  ['a reading session sent to it', () => home.stories.set('upstairs', { target: 'den' })],
  ['a reading session in its room', () => home.stories.set('downstairs', { target: null })],
  ['an arcade game', () => home.arcade.set('den', { isEnded: () => false })],
  ['a call', () => home.calls.add('den')],
];
const fails = () => { throw new Error('cannot read'); };
const unreadable = [
  ['a screen that lost its connection', () => home.drops('den')],
  ['a screen that lost its connection, and power nobody can read', () => { home.drops('den'); home.reads.displayPower.isDisplayOn = fails; }],
  ['a film that no longer says anything', () => { home.shows('den', { kind: 'media' }); home.hangs('den'); }],
  ['a page that no longer takes commands', () => home.stale.add('den')],
  ['reading rooms not known yet', () => { home.reads.readingRooms = () => ({ known: false, rooms: null }); }],
  ['reading sessions that fail', () => { home.reads.readingSessions.current = fails; }],
  ['an arcade record that cannot be read', () => { home.reads.arcadeSessions.listTrackedDeviceIds = async () => ['den']; }],
  ['an arcade read that never answers', () => { home.reads.arcadeSessions.findCurrentForDevice = never; }],
  ['calls that fail', () => { home.reads.hasActiveCall = fails; }],
  ['calls with no answer', () => { home.reads.hasActiveCall = () => undefined; }],
];

describe('a screen in use', () => {
  it.each([...kindsOfBusy, ...unreadable])('is not taken over without asking: %s', async (_what, start) => {
    const game = await newGame();
    start();
    await pass(20 * SECOND);
    expect(await refusal(screens.show(game, { screenId: 'den' }))).toMatchObject({ code: 'screen_busy', status: 409 });
    expect(home.loads).toEqual([]);
    expect(await stateOf(game, 'den')).toBeNull();
  });

  it.each(kindsOfBusy.slice(0, -1))('is replaced when asked to: %s', async (_what, start) => {
    const game = await newGame();
    start();
    await settle(screens.show(game, { screenId: 'den', replace: true }));
    await pass(5 * SECOND);
    expect(await stateOf(game, 'den')).toBe('open');
  });

  it('keeps its call, also when asked to replace it or when the call begins on the way', async () => {
    const game = await newGame();
    home.calls.add('den');
    await settle(screens.show(game, { screenId: 'den', replace: true }));
    expect(await stateOf(game, 'den')).toBe('failed');
    expect(home.loads).toEqual([]);

    await settle(screens.show(game, { screenId: 'attic', replace: true })); // attic is free
    home.opensAfterMs = 20 * SECOND;
    const other = await newGame('kim', 'lee');
    await settle(screens.show(other, { screenId: 'attic', replace: true }));
    home.calls.add('attic');
    await pass(30 * SECOND);
    expect(await stateOf(other, 'attic')).toBe('failed');
  });

  it('is free when it is known to be off, whatever it last said', async () => {
    const game = await newGame();
    home.shows('den', { kind: 'media' });
    home.drops('den');
    home.power.den = 'off';
    await pass(20 * SECOND);
    expect((await settle(screens.show(game, { screenId: 'den' }))).error).toBeUndefined();
    expect(home.loads).toHaveLength(1);
  });

  it('is free after minutes at home, and still after the station has started again', async () => {
    await pass(600 * SECOND);
    expect((await settle(screens.show(await newGame(), { screenId: 'den' }))).error).toBeUndefined();
    home.restarts();
    await pass(600 * SECOND);
    expect((await settle(screens.show(await newGame(), { screenId: 'attic' }))).error).toBeUndefined();
  });

  describe('with two places of its own', () => {
    // A TV and a desk: the page of each is heard under its own address, and the main one for the device too.
    const pair = new DeviceScreens({ list: () => [{ deviceId: 'den', screens: [
      { id: 'tv', name: 'TV', page: 'den', display: 'tv' }, { id: 'desk', name: 'Desk', page: 'den-desk', display: null },
    ] }] });
    const says = (page, scene) => home.saysFrom(page, pair.heardAs(page), scene);
    beforeEach(() => { home.reads.placeOf = id => pair.placeOf(id); home.drops('den'); });

    it('is asked about by the main one, also just after that changed', async () => {
      pair.setMain('den~tv');
      says('den', { kind: 'home' });
      says('den-desk', { kind: 'media' });
      pair.setMain('den~desk');
      expect(await refusal(screens.show(await newGame(), { screenId: 'den' }))).toMatchObject({ code: 'screen_busy' });
      await pass(600 * SECOND);
      expect(await refusal(screens.show(await newGame(), { screenId: 'den' }))).toMatchObject({ code: 'screen_busy' });
    });

    it('is free when the new main one is at home, whatever the other shows', async () => {
      pair.setMain('den~tv');
      says('den-desk', { kind: 'home' });
      says('den', { kind: 'media' });
      pair.setMain('den~desk');
      await pass(600 * SECOND);
      expect((await settle(screens.show(await newGame(), { screenId: 'den' }))).error).toBeUndefined();
    });
  });

  it('is free in a house with no reading rooms', async () => {
    const game = await newGame();
    home.reads.readingRooms = () => ({ known: true, rooms: null });
    expect((await settle(screens.show(game, { screenId: 'den' }))).error).toBeUndefined();
  });

  it('is in use while a film is still loading on a TV that was off', async () => {
    const game = await newGame();
    home.power.den = 'off';
    home.load = never;
    void home.wakeAndLoad.execute('den', { play: 'film' }, {});
    expect(await refusal(screens.show(game, { screenId: 'den' }))).toMatchObject({ code: 'screen_busy' });
    expect(home.loads).toHaveLength(1);
  });

  it('is asked at the press: a film that began since the list was read counts', async () => {
    const game = await newGame();
    await screens.list(game);
    home.shows('den', { kind: 'media' });
    expect(await refusal(screens.show(game, { screenId: 'den' }))).toMatchObject({ code: 'screen_busy' });
  });
});

describe('two people at once', () => {
  it('lets one of two games have the screen', async () => {
    const [one, two] = [await newGame(), await newGame('kim', 'lee')];
    const answers = await Promise.all([settle(screens.show(one, { screenId: 'den' })), settle(screens.show(two, { screenId: 'den' }))]);
    expect(answers.map(({ error }) => error?.code)).toEqual([undefined, 'screen_busy']);
    await pass(5 * SECOND);
    expect(home.loads).toHaveLength(1);
    expect(await stateOf(one, 'den')).toBe('open');
  });

  it('does not let a Replace take what somebody else is only just getting', async () => {
    const [one, two] = [await newGame(), await newGame('kim', 'lee')];
    const answers = await Promise.all([settle(screens.show(one, { screenId: 'den' })), settle(screens.show(two, { screenId: 'den', replace: true }))]);
    expect(answers.map(({ error }) => error?.code)).toEqual([undefined, 'screen_busy']);
  });

  it('loads once when both ask for the same game', async () => {
    const game = await newGame();
    const answers = await Promise.all([1, 2].map(() => settle(screens.show(game, { screenId: 'den' }))));
    expect(answers.map(({ error }) => error)).toEqual([undefined, undefined]);
    await settle(screens.show(game, { screenId: 'den' }));
    expect(home.loads).toHaveLength(1);
  });

  it('gives the screen to a game that replaces one still opening, after that load is over', async () => {
    home.opensAfterMs = 20 * SECOND;
    const [one, two] = [await newGame(), await newGame('kim', 'lee')];
    await settle(screens.show(one, { screenId: 'den' }));
    expect(await refusal(screens.show(two, { screenId: 'den' }))).toMatchObject({ code: 'screen_busy' });
    await settle(screens.show(two, { screenId: 'den', replace: true }));
    expect(home.loads).toHaveLength(1);
    await pass(60 * SECOND);
    expect(home.loads).toHaveLength(2);
    expect(await stateOf(two, 'den')).toBe('open');
    expect(await stateOf(one, 'den')).toBeNull();
  });
});

describe('when the game is paused', () => {
  it('stays on the screen, and can be shown on another one', async () => {
    const game = await newGame();
    await settle(screens.show(game, { screenId: 'den' }));
    await chess.pause(game);
    await pass(3_600 * SECOND);
    expect(await stateOf(game, 'den')).toBe('open');
    expect(home.homes).toEqual([]);
    await settle(screens.show(game, { screenId: 'attic' }));
    expect(await stateOf(game, 'attic')).toBe('open');
  });
});

describe('when the game is over', () => {
  const shown = async () => {
    const game = await newGame();
    await settle(screens.show(game, { screenId: 'den' }));
    await pass(5 * SECOND);
    expect(await stateOf(game, 'den')).toBe('open');
    return game;
  };

  it('sends the screen home once, a minute later', async () => {
    const game = await shown();
    await chess.resign(game, { by: 'alex' });
    await pass(59 * SECOND);
    expect(home.homes).toEqual([]);
    await pass(2 * SECOND);
    expect(home.homes).toEqual([['den', 'home']]);
    home.showsGame('den', game);
    await pass(600 * SECOND);
    expect(home.homes).toHaveLength(1);
  });

  it.each([
    ['a film', () => home.shows('den', { kind: 'media', app: { id: 'chess-watch', sessionId: 'live-g1' } })],
    ['another app', () => home.shows('den', { kind: 'other', app: { id: 'weather' } })],
    ['another game', () => home.showsGame('den', 'live-other')],
    ['nothing it tells of', () => home.hangs('den')],
    ['a call', () => home.calls.add('den')],
    ['calls nobody can read', () => { home.reads.hasActiveCall = fails; }],
  ])('leaves a screen alone that now has %s', async (_what, begin) => {
    const game = await shown();
    await chess.resign(game, { by: 'alex' });
    await pass(30 * SECOND);
    begin();
    await pass(120 * SECOND);
    expect(home.homes).toEqual([]);
  });

  it('is free for the next game soon after it went home', async () => {
    const game = await shown();
    await chess.resign(game, { by: 'alex' });
    await pass(76 * SECOND);
    expect(home.homes).toHaveLength(1);
    const next = await newGame('kim', 'lee');
    expect((await settle(screens.show(next, { screenId: 'den' }))).error).toBeUndefined();
  });

  it('goes home a minute after its game when another game could not take its place', async () => {
    const game = await shown();
    const other = await newGame('kim', 'lee');
    home.load = async () => ({ ok: false });
    await settle(screens.show(other, { screenId: 'den', replace: true }));
    expect(await stateOf(other, 'den')).toBe('failed');
    expect(await stateOf(game, 'den')).toBe('open');
    await chess.resign(game, { by: 'alex' });
    await pass(59 * SECOND);
    expect(home.homes).toEqual([]);
    await pass(200 * SECOND);
    expect(home.homes).toEqual([['den', 'home']]);
  });

  it.each([
    ['still has its minute', 20, 41],
    ['had its minute meanwhile', 100, 0],
  ])('goes home once when its game ended while another one failed to open: it %s', async (_what, failsAfter, homeAfter) => {
    const game = await shown();
    const other = await newGame('kim', 'lee');
    home.load = async () => { await new Promise(done => setTimeout(done, (failsAfter + 5) * SECOND)); return { ok: false }; };
    await settle(screens.show(other, { screenId: 'den', replace: true }));
    await chess.resign(game, { by: 'alex' });
    await pass((failsAfter - 1) * SECOND);
    expect(home.homes).toEqual([]);
    await pass(SECOND);
    await pass(homeAfter * SECOND);
    expect(home.homes).toEqual([['den', 'home']]);
    await pass(600 * SECOND);
    expect(home.homes).toHaveLength(1);
  });

  describe('with a station that started again meanwhile', () => {
    // The new station was told of the game by the piano, and of the screens by the screens.
    async function startsAgain(game) {
      home.restarts();
      const { host, guest, moves } = chess.get(game);
      ({ service: chess, screens } = createLiveChessRuntime({
        eventBus: null, rootLogger, isHousehold: () => true, idFactory: () => 'later', scheduler: new NodeApplicationScheduler(), houseScreens: home.services,
      }));
      await chess.offer({ host, restore: { id: game, guest, moves } });
      await pass(5 * SECOND);
    }

    it('sends the screen that still shows this game home, and no other', async () => {
      const game = await shown();
      await startsAgain(game);
      home.showsGame('attic', 'live-other');
      await chess.resign(game, { by: 'alex' });
      await pass(59 * SECOND);
      expect(home.homes).toEqual([]);
      await pass(2 * SECOND);
      expect(home.homes).toEqual([['den', 'home']]);
    });

    it('leaves it alone when it shows something else by then', async () => {
      const game = await shown();
      await startsAgain(game);
      await chess.resign(game, { by: 'alex' });
      await pass(30 * SECOND);
      home.shows('den', { kind: 'other', app: { id: 'weather' } });
      await pass(120 * SECOND);
      expect(home.homes).toEqual([]);
    });
  });

  it('notes why a screen would not go home', async () => {
    const game = await shown();
    home.refusesHome = true;
    await chess.resign(game, { by: 'alex' });
    await pass(61 * SECOND);
    expect(logged).toContainEqual(['chess.screen.home-failed', expect.objectContaining({ screenId: 'den', code: 'DEVICE_OFFLINE' })]);
    expect(logged.map(([event]) => event)).not.toContain('chess.screen.home');
  });

  it('still goes home after somebody else was refused the screen', async () => {
    const game = await shown();
    const other = await newGame('kim', 'lee');
    await chess.resign(game, { by: 'alex' });
    expect(await refusal(screens.show(other, { screenId: 'den' }))).toMatchObject({ code: 'screen_busy' });
    await pass(60 * SECOND);
    expect(home.homes).toEqual([['den', 'home']]);
  });

  it('gives a board that only came up after the end its own minute', async () => {
    const game = await newGame();
    home.opensAfterMs = 80 * SECOND;
    await settle(screens.show(game, { screenId: 'den' }));
    await chess.resign(game, { by: 'alex' });
    await pass(85 * SECOND);
    expect(home.homes).toEqual([]);
    await pass(60 * SECOND);
    expect(home.homes).toEqual([['den', 'home']]);
  });
});

it('answers over HTTP: the list, a refusal the page can ask about, and a house with no screens', async () => {
  vi.useRealTimers();
  const serve = houseScreens => {
    const { service, router } = createLiveChessRuntime({ eventBus: null, rootLogger, isHousehold: () => true, idFactory: () => 'h', houseScreens, scheduler: new NodeApplicationScheduler() });
    chess = service;
    return express().use(express.json(), router);
  };
  let app = serve(home.services);
  const game = await newGame();
  home.shows('den', { kind: 'media' });
  home.shows('attic', { kind: 'home' });
  home.opensAfterMs = 1;
  const refused = await request(app).post(`/${game}/screens`).send({ screenId: 'den' });
  expect([refused.status, refused.body.error]).toEqual([409, 'screen_busy']);
  const opening = await request(app).post(`/${game}/screens`).send({ screenId: 'attic' });
  expect(opening.status).toBe(200);
  expect(opening.body.screens.map(({ id }) => id)).toEqual(['den', 'attic']);
  expect((await request(app).get('/live-none/screens')).status).toBe(404);
  home.hangs('den');
  home.hangs('attic');

  app = serve(null);
  const alone = await newGame();
  expect((await request(app).get(`/${alone}/screens`)).body).toEqual({ screens: [] });
});
