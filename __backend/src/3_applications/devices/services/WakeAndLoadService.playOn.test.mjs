/**
 * Which of a device's two screens a send goes to, over the real pair, screens and activity services. Time is a number:
 * every wait moves it on and lets the pair look again, as it does by itself every three seconds.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeAssistantDeviceAdapter } from '#adapters/devices/HomeAssistantDeviceAdapter.mjs';
import { isMoveId } from '#shared-contracts/media/move.mjs';
import { staysHere } from '#shared-contracts/device-activity/moving.mjs';
import { DeviceScreens } from './DeviceScreens.mjs';
import { ScreenPairService } from './ScreenPairService.mjs';
import { SendScreens } from './SendScreens.mjs';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';

const film = { sessionId: 's', state: 'playing', position: 60, currentItem: { contentId: 'plex:1' }, queue: { items: [] } };
let ids = 0;
let sinces, kept, pushed, control;
let heldBig, paired, words, stopAnswer, pass, stops, games;
let now, house, playOn, calls, playing, held, screens, pairs, service, progress, warned, switchedOn;

beforeEach(() => {
  now = 0;
  house = { wall: 'off', connected: true };
  playOn = { screen: 'wall', automatic: {} };
  sinces = []; kept = []; pushed = []; control = null; stops = []; games = null;
  heldBig = []; paired = true; words = null; stopAnswer = { ok: true };
  calls = []; playing = {}; held = []; progress = []; warned = [];
  switchedOn = () => { house.wall = 'on'; return { ok: true, verified: true }; };
  build();
});

function build() {
  const logger = { debug() {}, info() {}, error() {}, warn: (event, data) => warned.push([event, data]) };
  const clock = { now: () => now };
  const timers = new Set();
  const scheduler = {
    wait: async ms => { now += ms; for (const timer of timers) if (timer.at <= now) { timers.delete(timer); timer.task(); } await pairs.tick(); },
    after: (ms, task) => { const timer = { at: now + ms, task }; timers.add(timer); return () => timers.delete(timer); },
    withDeadline: work => work,
  };
  pass = async ms => { await scheduler.wait(ms); for (let i = 0; i < 20; i += 1) await new Promise(done => setImmediate(done)); };
  screens = new DeviceScreens({ list: () => [{ deviceId: 'den', ...(playOn && { playOn }), screens: [
    { id: 'wall', name: 'Wall', page: 'den', display: 'big' }, { id: 'desk', name: 'Desk', page: 'den-desk', display: null }] }] });
  pairs = new ScreenPairService({ clock, logger, scheduler: {},
    pairs: () => !paired ? [] : [{ deviceId: 'den', tv: 'den', monitor: 'den-desk', display: 'big' }],
    screenOf: page => (page === 'den' ? { id: 'wall', name: 'Wall' } : { id: 'desk', name: 'Desk' }),
    readPower: async () => ({ big: house.wall }),
    readReport: () => ({ online: true, report: { displays: [{ id: 'big', connected: house.connected }] } }),
    activitiesOf: page => (page === 'den-desk' ? held : heldBig),
    isLoading: () => screens.isLoading('den'),
    isReplaced: (_pair, page) => screens.isClaimed(screens.addressOf(page)),
    onHold: () => screens.hold('den'),
    onSettled: (_pair, page) => { screens.setMain(screens.addressOf(page)); screens.release('den'); },
    sessions: {
      getSnapshot: page => (playing[page] ? { online: true, snapshot: playing[page] } : null),
      transport: async (page, { action, move }) => { calls.push(`${action} ${page}`); if (action === 'stop') { stops.push(move); delete playing[page]; return stopAnswer; } return { ok: true }; },
      queue: async (page, _id, { op }) => { calls.push(`${op} ${page}`); return { ok: true }; },
      adoptSnapshot: async (page, _id, snapshot) => { calls.push(`adopt ${page}`); playing[page] = snapshot; return { ok: true }; },
    } });
  const deviceOf = id => ({ den: {
    notifyService: 'notify_phone', keepOn: display => { kept.push(display); control?.keepOn(display); },
    hasCapability: name => name === 'deviceControl', powerOnWaitMs: 98_000, getState: async () => ({ power: { displays: { big: house.wall } } }),
    powerOn: vi.fn(async (display, how) => { sinces.push(how?.since); calls.push(`on ${display ?? 'all'}`); return switchedOn(); }),
    prepareForContent: async () => ({ ok: true }), loadContent: async () => ({ ok: true }),
  }, 'den-desk': { hasCapability: () => false, powerOn: vi.fn(), prepareForContent: async () => ({ ok: true }), loadContent: async () => ({ ok: true }) } })[id] ?? null;
  const gateway = {
    publishProgress: event => progress.push(event), screenSubscriberCount: () => 1, buildCommand: command => command,
    publishScreenCommand: (id, { params }) => {
      const page = screens.pageOf(screens.placeOf(id));
      calls.push(`load ${page} ${params.contentId}`);
      playing[page] = { ...film, currentItem: { contentId: params.contentId } };
    },
    awaitCommandAck: async () => ({ ok: true }),
  };
  service = new WakeAndLoadService({ clock, scheduler, logger, createDispatchId: () => `d-${++ids}`, contentRequiresCamera: () => false,
    deviceService: { get: deviceOf }, readinessPolicy: { isReady: async () => ({ ready: house.wall === 'on' }) },
    commandHandlerLivenessService: { isFresh: () => true, capabilitiesOf: id => words?.[screens.pageOf(screens.placeOf(id))] ?? null, lastGameWordsOf: () => null },
    games, sendPush: async push => pushed.push(push), screenGateway: gateway, deviceScreens: screens, sendScreens: new SendScreens({ screens, pairs, deviceOf, clock, scheduler, logger }) });
}
const send = (options = { sendKind: 'person' }, query = { play: 'plex:2' }) => service.execute('den', query, options);

describe('a send that means the screen that is off', () => {
  it('turns on that display alone, waits for it to be the main one, and plays there and nowhere else', async () => {
    await pairs.tick();
    playing['den-desk'] = film;
    const result = await send();
    expect(result).toMatchObject({ ok: true, deviceId: 'den', screen: { id: 'wall', name: 'Wall' } });
    expect(calls).toEqual(['on big', 'stop den-desk', 'clear den-desk', 'load den plex:2']);
    expect(Object.keys(playing)).toEqual(['den']);
    // Only a stop that names a move sends the page home. Any other leaves a stopped, black player there.
    expect(stops).toEqual([expect.objectContaining({ moveFrom: 'den-desk', moveTo: 'den' })]);
    expect(isMoveId(stops[0].moveId)).toBe(true);
    expect(JSON.stringify([result, progress])).not.toMatch(/den-desk|den~/);
  });

  it('leaves it to the next switch to take along what plays', async () => {
    await pairs.tick();
    await send();
    expect(screens.isClaimed('den~wall')).toBe(false);
  });

  it('waits for the picture, not only for the power', async () => {
    house.connected = false;
    await pairs.tick();
    const wait = pairs.tick.bind(pairs);
    pairs.tick = () => { if (now >= 60_000) house.connected = true; return wait(); };
    expect((await send()).ok).toBe(true);
    expect(now).toBeGreaterThanOrEqual(60_000);
    expect(calls.filter(call => call.startsWith('on'))).toEqual(['on big']);
  });

  it('goes straight on when it is the main one and on', async () => {
    house.wall = 'on';
    await pairs.tick();
    const before = now;
    expect((await send()).ok).toBe(true);
    expect([now - before, calls]).toEqual([0, ['load den plex:2']]);
  });

  it('plays nothing for a person when it does not come on, and names the other screen', async () => {
    switchedOn = () => ({ ok: false, verifyFailed: true, error: 'Display did not respond' });
    await pairs.tick();
    playing['den-desk'] = film;
    const result = await send({ sendKind: 'person', deferredRetry: false });
    expect(result).toMatchObject({ ok: false, failedStep: 'power', code: 'SCREEN_NOT_ON', error: 'Wall did not turn on',
      screen: { id: 'wall', name: 'Wall' }, otherScreens: [{ id: 'desk', name: 'Desk' }] });
    expect(calls).toEqual(['on big']);
    expect(playing['den-desk']).toBe(film);
    expect(progress.at(-1)).toMatchObject({ step: 'power', status: 'failed', code: 'SCREEN_NOT_ON' });
  });

  it('gives up when there is power and never a picture, within the time the device is given', async () => {
    house.connected = false;
    await pairs.tick();
    expect(await send()).toMatchObject({ ok: false, failedStep: 'power', code: 'SCREEN_NOT_ON' });
    expect(now).toBeLessThan(120_000);
  });

  it('loads an automatic send on the screen that is on, and says so in the log', async () => {
    switchedOn = () => ({ ok: false, error: 'Blocked' });
    await pairs.tick();
    expect(await send({ sendKind: 'scan' })).toMatchObject({ ok: true, screen: { id: 'desk' } });
    expect(calls).toEqual(['on big', 'load den-desk plex:2']);
    expect(warned).toContainEqual(['wake-and-load.screen.fell-back', expect.objectContaining({ deviceId: 'den', screen: 'wall', to: 'desk', reason: 'Blocked' })]);
  });

  it('plays an automatic send on the main screen when nobody can say whether that is on', async () => {
    house.wall = 'on';
    await pairs.tick();
    house.wall = 'unavailable';
    switchedOn = () => ({ ok: false, verifyFailed: true, error: 'Display did not respond' });
    await pairs.tick();
    expect(await send({ sendKind: 'scan' })).toMatchObject({ ok: true, screen: { id: 'wall' } });
    expect(calls).toEqual(['on big', 'load den plex:2']);
  });

  it('waits for the screen that takes over when the one it means has just gone off and does not come back', async () => {
    house.wall = 'on';
    await pairs.tick();
    house.wall = 'off';
    switchedOn = () => ({ ok: false, error: 'Blocked' });
    await pairs.tick();
    expect(await send({ sendKind: 'scan' })).toMatchObject({ ok: true, screen: { id: 'desk' } });
    expect(calls).toEqual(['on big', 'load den-desk plex:2']);
  });

  it('offers no screen that does not show what was sent', async () => {
    switchedOn = () => ({ ok: false, error: 'Blocked' });
    words = { 'den-desk': { load: ['play-now'], reading: [] }, den: { load: ['play-now', 'display'], reading: ['any'] } };
    await pairs.tick();
    expect(await send({ sendKind: 'person' }, { display: 'doc:one', page: 1 })).toMatchObject({ code: 'SCREEN_NOT_ON', otherScreens: [] });
  });

  it('plays an automatic send on the main screen when the one it means does not show such an item', async () => {
    words = { den: { load: ['play-now'], reading: [] }, 'den-desk': { load: ['play-now', 'display'], reading: ['any'] } };
    await pairs.tick();
    const document = { display: 'doc:one', page: 1 };
    expect(await send({ sendKind: 'person' }, document)).toMatchObject({ ok: false, failedStep: 'load' });
    expect(await send({ sendKind: 'scan' }, document)).toMatchObject({ ok: true, screen: { id: 'desk' } });
    expect(calls.filter(call => call.startsWith('load den-desk'))).toHaveLength(1);
    expect(warned).toContainEqual(['wake-and-load.screen.fell-back', expect.objectContaining({ to: 'desk', reason: 'This device does not show documents' })]);
    expect(calls.filter(call => call.startsWith('on'))).toEqual([]);
  });

  it('ends what the other screen was only starting', async () => {
    await pairs.tick();
    playing['den-desk'] = { ...film, state: 'loading' };
    await send();
    expect(calls).toEqual(['on big', 'stop den-desk', 'clear den-desk', 'load den plex:2']);
    expect(isMoveId(stops[0].moveId)).toBe(true);
  });

  it('does not warn about a screen that had nothing to let go of', async () => {
    await pairs.tick();
    stopAnswer = { ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'Nothing is playing on this screen' };
    expect((await send()).ok).toBe(true);
    expect(warned).toEqual([]);
  });

  it('takes a game back from the screen that did not come on, and asks again for the one it falls back to', async () => {
    const game = { contentId: 'retroarch:gb/sample', opensAs: 'app:game/gb/sample', title: 'Sample', catalogSystem: 'gameboy', systemLabel: 'Game Boy',
      library: { system: 'gb', gameId: 'sample' }, reportsAs: ['arcade:gb/sample'] };
    games = { describe: async () => game, admit: vi.fn(async () => ({ ok: true })), release: vi.fn() };
    const able = { load: ['play-now', 'display'], reading: [], games: ['gb:web'] };
    words = { den: able, 'den-desk': able };
    switchedOn = () => ({ ok: false, error: 'Blocked' });
    build();
    await pairs.tick();
    expect(await send({ sendKind: 'scan' }, { display: game.contentId, player: 'nobody' })).toMatchObject({ ok: true, screen: { id: 'desk' } });
    const [first, second] = games.admit.mock.calls.map(([asked]) => asked);
    expect([first.deviceId, screens.placeOf(second.deviceId)]).toEqual(['den~wall', 'den~desk']);
    expect(games.release.mock.calls).toEqual([[first.sendId]]);
    expect(second.sendId).not.toBe(first.sendId);
  });

  it('logs that the other screen did not let go', async () => {
    await pairs.tick();
    playing['den-desk'] = film;
    stopAnswer = { ok: false, error: 'No answer' };
    expect((await send()).ok).toBe(true);
    expect(warned).toContainEqual(['screen-pair.let_go_failed', expect.objectContaining({ error: 'No answer' })]);
  });

  it('a refused send leaves the second try of another alone', async () => {
    switchedOn = () => ({ ok: false, verifyFailed: true, error: 'Display did not respond' });
    await pairs.tick();
    await send({ sendKind: 'person', dispatchId: 'first' });
    held = [{ id: 'g', schema: 'game.session', contexts: [staysHere('g')] }];
    expect(await send({ sendKind: 'scan', dispatchId: 'second' }, { play: 'plex:9' })).toMatchObject({ code: 'SCREEN_HELD' });
    held = []; switchedOn = () => { house.wall = 'on'; return { ok: true, verified: true }; };
    await pass(50_000);
    expect(calls.at(-1)).toBe('load den plex:2');
  });

  it('an automatic send that no screen takes leaves the second try of another alone', async () => {
    words = { den: { load: ['play-now'], reading: [] }, 'den-desk': { load: ['play-now'], reading: [] } };
    switchedOn = () => ({ ok: false, verifyFailed: true, error: 'Display did not respond' });
    await pairs.tick();
    await send({ sendKind: 'person', dispatchId: 'first' });
    expect(await send({ sendKind: 'scan', dispatchId: 'second' }, { display: 'doc:one', page: 1 })).toMatchObject({ ok: false, failedStep: 'load' });
    switchedOn = () => { house.wall = 'on'; return { ok: true, verified: true }; };
    await pass(50_000);
    expect(calls.at(-1)).toBe('load den plex:2');
  });

  it('takes back a switching off only when a person sends, and its second try counts from the first', async () => {
    switchedOn = () => ({ ok: false, verifyFailed: true, error: 'Display did not respond' });
    await pairs.tick();
    await pass(1000);
    const first = now;
    await send({ sendKind: 'person' });
    await pass(50_000);
    expect(pushed).toHaveLength(1);
    const second = now;
    await send({ sendKind: 'scan' });
    expect(sinces).toEqual([undefined, first, second]);
  });

  it('takes back a waiting off when a person sends to the screen that is already lit, and only then', async () => {
    house.wall = 'on';
    await pairs.tick();
    await send({ sendKind: 'scan' });
    expect(kept).toEqual([]);
    await send({ sendKind: 'person' }, { play: 'plex:3' });
    expect([kept, calls]).toEqual([['big'], ['load den plex:2', 'load den plex:3']]);
  });

  it('tells nobody that the screen did not turn on when it was switched off before the second try', async () => {
    switchedOn = () => ({ ok: false, verifyFailed: true, error: 'Display did not respond' });
    await pairs.tick();
    await send();
    switchedOn = () => ({ ok: false, code: 'SWITCHED_OFF', error: 'Switched off meanwhile' });
    await pass(50_000);
    expect([calls, pushed]).toEqual([['on big', 'on big'], []]);
  });

  it('is not tried again when somebody switched the screen off meanwhile', async () => {
    switchedOn = () => ({ ok: false, error: 'Switched off meanwhile' });
    await pairs.tick();
    expect(await send()).toMatchObject({ ok: false, code: 'SCREEN_NOT_ON' });
    await pass(50_000);
    expect(calls).toEqual(['on big']);
  });

  it('refuses while the other screen is held, and turns nothing on', async () => {
    await pairs.tick();
    held = [{ id: 'g', schema: 'game.session', contexts: [staysHere('g')] }];
    for (const sendKind of ['person', 'scan']) {
      expect(await send({ sendKind })).toMatchObject({ ok: false, failedStep: 'load', code: 'SCREEN_HELD', error: 'A game is open on Desk. Try again when it is over.', otherScreens: [] });
    }
    expect(calls).toEqual([]);
  });

  it('stops waiting when something takes hold of the other screen meanwhile', async () => {
    await pairs.tick();
    switchedOn = () => { house.wall = 'on'; held = [{ id: 'g', schema: 'piano.studio', contexts: [staysHere('g')] }]; return { ok: true, verified: true }; };
    expect(await send()).toMatchObject({ ok: false, code: 'SCREEN_HELD', steps: { power: { ok: true } } });
    expect(calls).toEqual(['on big']);
  });

  it('stops waiting when it is cancelled, and leaves what played alone', async () => {
    house.connected = false;
    await pairs.tick();
    playing['den-desk'] = film;
    expect(await send({ sendKind: 'person', isCancelled: () => now > 5000 })).toMatchObject({ ok: false, cancelled: true, steps: { power: { ok: true } } });
    expect(calls).toEqual(['on big']);
    expect(screens.isClaimed('den~wall')).toBe(false);
  });
});

describe('which screen is meant', () => {
  it('is the device\'s main one without play_on, as ever', async () => {
    playOn = null; build();
    await pairs.tick();
    const result = await send();
    expect(calls).toEqual(['load den-desk plex:2']);
    expect(result).not.toHaveProperty('screen');
  });

  it('is the kind\'s own for an automatic send, and a send that says nothing counts as home automation', async () => {
    playOn = { screen: 'wall', automatic: { 'home-automation': 'current', ambience: 'desk' } }; build();
    await pairs.tick();
    await send({});
    await send({ sendKind: 'ambience' });
    expect(calls).toEqual(['load den-desk plex:2', 'load den-desk plex:2']);
    await send({ sendKind: 'scheduled' });
    expect(calls.slice(2)[0]).toBe('on big');
  });

  it('is the one the request names, whatever the settings say', async () => {
    playOn = { screen: 'current', automatic: {} }; build();
    await pairs.tick();
    await send({ sendKind: 'person', screen: 'wall' });
    expect(calls[0]).toBe('on big');
  });

  it('refuses a screen the device does not have', async () => {
    await pairs.tick();
    for (const screen of ['roof', 'den-desk', '', ['wall']]) expect(await send({ screen })).toMatchObject({ ok: false, failedStep: 'load', code: 'SCREEN_UNKNOWN' });
    expect(calls).toEqual([]);
  });

  it.each([
    ['add', { play: 'plex:2', op: 'add' }], ['next', { play: 'plex:2', op: 'play-next' }], ['next by its key', { 'play-next': 'plex:2' }], ['briefly', { play: 'plex:2', brief: '10' }],
    ['an item action that adds', { itemAction: JSON.stringify({ kind: 'add' }), play: 'plex:2' }],
  ])('stays with the running queue: %s', async (_, query) => {
    await pairs.tick();
    await send({ sendKind: 'person', screen: 'wall' }, query);
    expect(calls.filter(call => call.startsWith('on'))).toEqual([]);
  });

  it('is refused on the small screen while the big one is on, and never plays on the big one', async () => {
    house.wall = 'on';
    await pairs.tick();
    expect(await send({ sendKind: 'person', screen: 'desk' })).toMatchObject({ ok: false, failedStep: 'load', code: 'OTHER_SCREEN_ON',
      error: 'Wall is on, so everything plays there. Turn Wall off to use Desk.', screen: { id: 'desk', name: 'Desk' }, otherScreens: [{ id: 'wall', name: 'Wall' }] });
    expect(calls).toEqual([]);
  });

  it('is refused for a person on the small screen while the big one is on, also when the small one is the main one', async () => {
    await pairs.tick();
    held = [{ id: 'g', schema: 'game.session', contexts: [staysHere('g')] }];
    house.wall = 'on';
    await pairs.tick();
    expect(screens.mainOf('den')).toBe('den~desk');
    expect(await send({ sendKind: 'person', screen: 'desk' })).toMatchObject({ ok: false, code: 'OTHER_SCREEN_ON', otherScreens: [] });
    expect(calls).toEqual([]);
  });

  it('plays an automatic send for the small screen on the big one that is on, without switching anything', async () => {
    house.wall = 'on';
    await pairs.tick();
    expect(await send({ sendKind: 'scan', screen: 'desk' })).toMatchObject({ ok: true, screen: { id: 'wall' } });
    expect(calls).toEqual(['load den plex:2']);
    expect(warned).toContainEqual(['wake-and-load.screen.fell-back', expect.objectContaining({ screen: 'desk', to: 'wall', reason: 'Wall is on' })]);
  });

  it('refuses an automatic send for the small screen while the big one is held', async () => {
    house.wall = 'on'; heldBig = [{ id: 'g', schema: 'game.session', contexts: [staysHere('g')] }];
    await pairs.tick();
    expect(await send({ sendKind: 'scan', screen: 'desk' })).toMatchObject({ ok: false, code: 'SCREEN_HELD', error: 'A game is open on Wall. Try again when it is over.', otherScreens: [] });
    expect(calls).toEqual([]);
  });

  it('refuses a named screen, and ignores play_on, on a device whose screens the station does not switch', async () => {
    paired = false; build();
    expect(await send({ sendKind: 'person', screen: 'wall' })).toMatchObject({ ok: false, code: 'SCREEN_UNKNOWN' });
    expect(await send()).not.toHaveProperty('screen');
  });

  it('does not take a person\'s send as a repeat of an automatic one that plays elsewhere', async () => {
    playOn = { screen: 'wall', automatic: { 'home-automation': 'current' } }; build();
    await pairs.tick();
    const [automatic, person] = await Promise.all([send({}), send()]);
    expect(automatic).not.toHaveProperty('screen');
    expect(person).toMatchObject({ ok: true, screen: { id: 'wall' } });
    expect(calls.filter(call => call.startsWith('load'))).toEqual(['load den-desk plex:2', 'load den plex:2']);
  });

  it.each([['person', 'scan'], ['scan', 'person']])('ends a %s\'s and a %s\'s send of the same title each in its own way', async (...kinds) => {
    switchedOn = () => ({ ok: false, error: 'Blocked' });
    await pairs.tick();
    const answers = await Promise.all(kinds.map(sendKind => send({ sendKind })));
    expect(answers[kinds.indexOf('person')]).toMatchObject({ ok: false, code: 'SCREEN_NOT_ON' });
    expect(answers[kinds.indexOf('scan')]).toMatchObject({ ok: true, screen: { id: 'desk' } });
  });

  it('plays a person\'s send on the small screen while the big one has power and no picture', async () => {
    house.wall = 'on';
    await pairs.tick();
    house.connected = false;
    await pairs.tick();
    expect(await send({ sendKind: 'person', screen: 'desk' })).toMatchObject({ ok: true, screen: { id: 'desk' } });
    expect(calls).toEqual(['load den-desk plex:2']);
  });

  it.each(['person', 'scan'])('says that the small screen did not take over when the big one is off and stays the main one: %s', async (sendKind) => {
    house.wall = 'on';
    await pairs.tick();
    house.wall = 'off';
    await pairs.tick();
    pairs.tick = async () => {};
    expect(await send({ sendKind, screen: 'desk' })).toMatchObject({ ok: false, failedStep: 'power', code: 'SCREEN_NOT_ON', error: 'Desk did not take over from Wall', otherScreens: [] });
    expect(now).toBeLessThan(14_000);
    expect(calls).toEqual([]);
  });

  it('takes the same title for the same screen as a repeat, named or not', async () => {
    await pairs.tick();
    await Promise.all([send(), send({ sendKind: 'person', screen: 'wall' })]);
    expect(calls.filter(call => call.startsWith('load'))).toEqual(['load den plex:2']);
  });

  it('keeps the display on when a person sends the same title again after switching it off while it was coming on', async () => {
    const scripts = [];
    let isRunning = false, finish;
    const finished = new Promise(done => { finish = () => { isRunning = false; house.wall = 'on'; done(); }; });
    const gateway = {
      runScript: async id => { scripts.push(id); if (id === 'script.on') isRunning = true; else house.wall = 'off'; return { ok: true }; },
      getState: async id => ({ state: id === 'script.on' ? (isRunning ? 'on' : 'off') : house.wall }),
      waitForState: async id => { if (id === 'script.on') await finished; return { reached: id === 'script.on' || house.wall === 'on' }; },
    };
    control = new HomeAssistantDeviceAdapter({ offWaitsForOn: true, displays: { big: { on_script: 'script.on', off_script: 'script.off', state_sensor: 'sensor.big' } } },
      { gateway, logger: { info() {}, warn() {}, error() {} } });
    switchedOn = () => control.powerOn('big');
    await pairs.tick();
    const first = send();
    await pass(0);
    const off = control.powerOff('big');
    const again = send();
    await pass(0);
    finish();
    expect(await off).toMatchObject({ ok: false, error: 'Switched on again meanwhile' });
    expect([(await first).ok, (await again).ok]).toEqual([true, true]);
    expect([scripts, house.wall]).toEqual([['script.on'], 'on']);
    expect(calls.filter(call => call.startsWith('load'))).toEqual(['load den plex:2']);
  });

  it('a repeated automatic send takes back no switching off, and one for the small screen none of the big one', async () => {
    await pairs.tick();
    await Promise.all([send({ sendKind: 'scan' }), send({ sendKind: 'scan' })]);
    await Promise.all([send({ sendKind: 'person', screen: 'desk' }), send({ sendKind: 'person', screen: 'desk' })]);
    expect(kept).toEqual([]);
  });

  it('plays on the small screen once the big one, just switched off, has given up its place', async () => {
    house.wall = 'on';
    await pairs.tick();
    house.wall = 'off';
    await pairs.tick();
    expect(await send({ screen: 'desk' })).toMatchObject({ ok: true });
    expect(calls).toEqual(['load den-desk plex:2']);
  });

  it('does not take the same title for another screen as a repeated tap', async () => {
    await pairs.tick();
    const [first, second] = await Promise.all([send({ screen: 'desk' }, { queue: 'plex:2' }), send({ screen: 'wall' }, { queue: 'plex:2' })]);
    expect([first.screen.id, second.screen.id]).toEqual(['desk', 'wall']);
  });
});
