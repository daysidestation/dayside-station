// Chess on three screens at home: a child at the piano offers a game, a visitor in any browser plays it, and a TV shows
// it. The pages are the built ones, each in a browser of its own. The referee, its routes, the event bus and its topic
// are the station's own, on a server the test stops and starts again. No device is touched.
import { once } from 'node:events';
import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { expect, test } from '@playwright/test';
import { WebSocketEventBus } from '../../../../__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs';
import { EventBusDeviceTransportGateway } from '../../../../__backend/src/1_adapters/devices/EventBusDeviceTransportGateway.mjs';
import { NodeApplicationScheduler } from '../../../../__backend/src/1_adapters/scheduling/NodeApplicationScheduler.mjs';
import { CommandHandlerLivenessService } from '../../../../__backend/src/3_applications/devices/services/CommandHandlerLivenessService.mjs';
import { ScreenContentTracker } from '../../../../__backend/src/3_applications/devices/services/ScreenContentTracker.mjs';
import { createLiveChessRuntime } from '../../../../__app_modules/games/chess/server/composition/runtime.mjs';
import { fenToPosition } from '../../../../__capabilities/gaming/portable/rulesets/chess/index.mjs';
import { shellAnswer } from './appShell.fixture.mjs';

const DIST = path.resolve(process.env.BROWSER_PLATFORM_DIST || 'frontend/dist');
const LIVE = '/api/v1/piano-games/chess/live';
const MOVE_LIMIT_MS = 2_000;
const AGREE_LIMIT_MS = 15_000;
const SCREENS = ['piano', 'laptop', 'tv'];
const quiet = { info() {}, warn() {}, error() {}, debug() {}, child: () => quiet };
const HOUSEHOLD = [{ id: 'alex', name: 'Alex', schoolLearner: true }];

const schoolDone = () => ({ items: [{
  capabilityId: 'piano.games', gateId: 'school.day-complete', subject: { kind: 'learner', id: 'alex' },
  period: { kind: 'interval', id: 'school-day:2026-12-15', startsAt: Date.now() - 1_000, endsAt: Date.now() + 86_400_000 },
  decision: 'granted', basisState: 'satisfied', degraded: false,
}] });
const TV = { screen: 'den-tv', layout: { children: [{ widget: 'clock', grow: 1 }] }, input: { type: 'keyboard' },
  websocket: { commands: true, guardrails: { device: 'den-tv' } } };
const picture = (id) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${id === 'alex' ? '#9cc4b2' : '#d9c39a'}"/><circle cx="20" cy="15" r="7" fill="#5a3d2b"/><path d="M6 40c0-22 28-22 28 0z" fill="#345"/></svg>`;

/** How long the result stays on a screen in these tests. At home it is a minute. */
const RESULT_MS = 2_000;

/**
 * What the station knows of its screens, for `houseScreens`. What a screen shows, and whether it takes commands, is
 * read by the station's own services from what the page sends. `open` stands in for the wake and load of a real TV.
 */
function screensOf(eventBus, open) {
  const gateway = new EventBusDeviceTransportGateway({ eventBus });
  const tracker = new ScreenContentTracker({ presenceGateway: gateway, logger: quiet });
  const handlers = new CommandHandlerLivenessService({ presenceGateway: gateway, logger: quiet });
  tracker.start();
  handlers.start();
  return {
    devices: { listDevices: () => [{ id: 'den-tv', name: 'Den TV', capabilities: { screen: true } }] },
    placeOf: (id) => id, tracker, handlers,
    displayPower: { isDisplayOn: async () => ({ state: 'on' }) },
    readingSessions: null, readingRooms: () => ({ known: true, rooms: null }),
    arcadeSessions: { findCurrentForDevice: async () => null, listTrackedDeviceIds: async () => [] },
    hasActiveCall: () => false,
    wakeAndLoad: { isLoading: () => false, execute: async (_id, { display }) => { await open(display); return { ok: true }; } },
    sessions: { input: async (id, { action, commandId }) => {
      gateway.publishScreenCommand(id, gateway.buildCommand({ targetDevice: id, command: 'input', commandId, params: { action } }));
      return { ok: true };
    } },
  };
}

/** The station. Like the real one it holds live games in memory only, so one that starts again has none. */
async function startStation(port = 0, { open = null } = {}) {
  const app = express();
  const server = createServer(app);
  const eventBus = new WebSocketEventBus({ path: '/ws', logger: quiet });
  const scheduler = new NodeApplicationScheduler();
  const house = open && screensOf(eventBus, open);
  const { service, screens, router } = createLiveChessRuntime({ eventBus, rootLogger: quiet, server, sealSecret: 'the station',
    isHousehold: (id) => ['alex', 'robin'].includes(id), ...(house && {
    houseScreens: () => house,
    scheduler: { after: (ms, run) => scheduler.after(Math.min(ms, RESULT_MS), run), wait: (ms) => scheduler.wait(ms),
      withDeadline: (work, limit) => scheduler.withDeadline(work, limit) },
  }) });
  app.use(express.json());
  app.use(LIVE, router);
  app.get('/api/v1/piano/users', (_req, res) => res.json({ users: HOUSEHOLD }));
  app.get('/api/v1/household/roster', (_req, res) => res.json({ users: HOUSEHOLD }));
  app.get('/api/v1/entitlements', (_req, res) => res.json(schoolDone()));
  app.get('/api/v1/piano-games/chess/config', (_req, res) => res.json({ addressing: { vocabulary: 'chords', shuffle: 'never' } }));
  app.get('/api/v1/piano/display-config', (_req, res) => res.json({ parsed: {}, householdTimezone: 'UTC' }));
  app.get('/api/v1/screens/den-tv', (_req, res) => res.json(TV));
  app.get('/api/v1/static/img/users/:id', (req, res) => res.type('svg').send(picture(req.params.id)));
  app.use('/api', (req, res) => {
    const known = shellAnswer(req.originalUrl.split('?')[0]);
    res.status(Object.keys(known).length ? 200 : 404).json(known);
  });
  app.use(express.static(DIST, { dotfiles: 'allow' }));
  app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: DIST, dotfiles: 'allow' }));
  await eventBus.start(server);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    chess: service,
    screens,
    port: server.address().port,
    async stop() {
      await eventBus.stop();
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

/** A MIDI keyboard plugged into the piano's browser. `strike` plays a chord on it. */
const plugInKeyboard = () => {
  const plug = (type) => {
    const port = { id: type, name: 'Test Keys', type, state: 'connected', connection: 'open', onmidimessage: null, send() {}, clear() {},
      open: async () => port, close: async () => port, addEventListener() {}, removeEventListener() {} };
    return port;
  };
  const input = plug('input');
  const say = (status, notes, velocity) => notes.forEach((note) => input.onmidimessage?.({ data: new Uint8Array([status, note, velocity]), timeStamp: performance.now() }));
  // Fingers stay on a chord for a moment, as a child's do.
  window.strike = async (notes) => {
    say(0x90, notes, 80);
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    say(0x80, notes, 0);
  };
  const access = { inputs: new Map([['input', input]]), outputs: new Map([['output', plug('output')]]), onstatechange: null, addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => access });
};

/** One screen in a browser of its own, with what it sent, what it last said it shows and the last state of the game that reached it. */
async function screen(browser, origin, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  const seen = { page, context, sent: [], game: null, loads: 0, shows: null };
  const hear = (game) => { if (game?.id) seen.game = game; };
  await page.route((url) => url.protocol.startsWith('http') && url.origin !== origin, (route) => route.abort());
  page.on('load', () => { seen.loads += 1; });
  page.on('request', (request) => {
    const at = new URL(request.url()).pathname;
    if (at.startsWith(LIVE) && request.method() !== 'GET') seen.sent.push(at.slice(LIVE.length).split('/')[2] ?? 'offer');
  });
  page.on('response', async (response) => {
    if (new URL(response.url()).pathname !== LIVE || response.request().method() !== 'GET') return;
    hear((await response.json().catch(() => null))?.games?.[0]);
  });
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      try { const said = JSON.parse(payload); if (said.topic === 'chess-live') hear(said.game); } catch { /* not ours */ }
    });
    socket.on('framesent', ({ payload }) => {
      try { const said = JSON.parse(payload); if (said.type === 'screen.presence') seen.shows = said.scene; } catch { /* not ours */ }
    });
  });
  return seen;
}

/** Every piece and its square, as a page shows them: `{ e2: 'wP', ... }`, or null while it has no whole board. */
const shown = (page) => page.evaluate(() => {
  const squares = [...document.querySelectorAll('[data-square]')];
  if (squares.length !== 64) return null;
  return Object.fromEntries(squares.map((square) => square.getAttribute('aria-label').split(' — ')).filter(([, piece]) => piece));
});
/** Waits until a page shows exactly this position, looking at every frame, and says when that was. */
async function shows(page, fen, timeout) {
  await page.waitForFunction((wanted) => {
    const squares = [...document.querySelectorAll('[data-square]')];
    return squares.length === 64 && squares.every((square) => {
      const [at, piece] = square.getAttribute('aria-label').split(' — ');
      return (piece ?? null) === (wanted[at] ?? null);
    });
  }, fenToPosition(fen), { timeout, polling: 'raf' });
  return Date.now();
}

/** The chord that names each square the child uses, as MIDI notes: the file is its root and the rank its quality. */
const CHORDS = {
  e2: [52, 55, 59], // E minor
  e4: [52, 56, 59, 66], // E add 9
  g1: [55, 59, 62], // G
  f3: [53, 58, 60], // F sus 4
  f1: [53, 57, 60], // F
  b5: [47, 51, 54, 57], // B 7
};
const at = (page, square) => page.locator(`[data-square="${square}"]`);

/** Each makes the move as its player does, and answers when its last act began. */
const moves = {
  /** A chord counts when the keys come up. Struck twice it picks the piece up, and the other square's chord puts it down. */
  async piano(page, from, to) {
    const strike = async (square) => {
      const began = Date.now();
      await page.evaluate((keys) => window.strike(keys), CHORDS[square]);
      return began;
    };
    await strike(from);
    await expect(page.locator('[data-armed-at]')).toBeVisible();
    await strike(from);
    await expect(at(page, from)).toHaveClass(/chess-board__square--selected/);
    // The games are read again every few seconds. The piece stays in the child's hand, however long they think.
    await page.waitForResponse((answer) => new URL(answer.url()).pathname === LIVE && answer.request().method() === 'GET');
    await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }));
    await expect(at(page, from)).toHaveClass(/chess-board__square--selected/);
    return strike(to);
  },
  async laptop(page, from, to) {
    await at(page, from).click();
    const made = Date.now();
    await at(page, to).click();
    return made;
  },
};

/** The card about a visitor takes no answer in its first moment, so the child presses until it is gone. */
// Answers the visitor named on the card. A retry waits for that name to go, not the button: after a no, the next
// visitor's card shows the same button, and clicking it again would answer them too.
async function sayAtPiano(page, answer, visitor) {
  const button = page.getByRole('button', { name: answer, exact: true });
  const card = page.getByText(`${visitor} wants to play`);
  await expect(async () => {
    if (await card.isVisible()) await button.click({ timeout: 1_000 });
    await expect(card).toBeHidden({ timeout: 300 });
  }).toPass({ timeout: 10_000 });
}

let station;
let house;
test.afterEach(async () => {
  for (const { context } of Object.values(house ?? {})) await context.close();
  await station?.stop();
  house = null;
  station = null;
});

test('a child at the piano, a visitor in a browser and a TV see one game, also after the station starts again', async ({ browser }, info) => {
  test.setTimeout(150_000);
  const timings = {};
  station = await startStation();
  const { port } = station;
  const origin = `http://127.0.0.1:${port}`;
  house = {
    piano: await screen(browser, origin, { width: 1280, height: 800 }),
    laptop: await screen(browser, origin, { width: 1280, height: 800 }),
    tv: await screen(browser, origin, { width: 1920, height: 1080 }),
  };
  const { piano, laptop, tv } = house;
  const everywhere = (fen, timeout) => Promise.all(SCREENS.map((name) => shows(house[name].page, fen, timeout)));

  // The child offers a game at the piano, and a visitor finds it and gives a name.
  await piano.page.addInitScript(plugInKeyboard);
  await piano.page.goto(`${origin}/piano/games/chess-live?user=alex`);
  await expect(piano.page.getByText('Waiting for a friend')).toBeVisible({ timeout: 30_000 });
  await laptop.page.goto(`${origin}/chess/friends`);
  await laptop.page.getByRole('link', { name: 'Play' }).click();
  await laptop.page.getByLabel('What is your name?').fill('Sam');
  await laptop.page.getByRole('button', { name: 'Play' }).click();
  // The visitor is only asking until the child says yes.
  await expect(laptop.page.getByText('Asking Alex')).toBeVisible();
  await expect(piano.page.getByText('Sam wants to play')).toBeVisible();
  expect(station.chess.list()).toMatchObject([{ state: 'open', guest: null, asking: [{ name: 'Sam' }] }]);
  await sayAtPiano(piano.page, 'Yes', 'Sam');
  await expect.poll(() => station.chess.list()).toMatchObject([{ state: 'playing', host: { id: 'alex', visitor: false }, guest: { name: 'Sam', visitor: true } }]);
  const { id, guest } = station.chess.list()[0];
  const watching = `${origin}/screen/den-tv?display=app:chess-watch/${id}`;
  await tv.page.goto(watching);
  await everywhere(station.chess.get(id).fen, 30_000);

  /** One move, and how long after the last chord or tap began each of the other screens showed the whole new position. */
  async function play(by, from, to, name) {
    const before = station.chess.get(id);
    for (const { page } of Object.values(house)) expect(await shown(page)).toEqual(fenToPosition(before.fen));
    const others = SCREENS.filter((screenName) => screenName !== by);
    const expected = { ...fenToPosition(before.fen) };
    expected[to] = expected[from];
    delete expected[from];
    const made = await moves[by](house[by].page, from, to);
    await expect.poll(() => station.chess.get(id).moves.at(-1), { timeout: 10_000 }).toMatchObject({ ply: before.moves.length, from, to });
    const { fen } = station.chess.get(id);
    expect(fenToPosition(fen)).toEqual(expected);
    const times = await Promise.all(others.map(async (screenName) => [screenName, await shows(house[screenName].page, fen, 10_000) - made]));
    await shows(house[by].page, fen, 10_000);
    timings[name] = Object.fromEntries(times);
    for (const [screenName, ms] of times) expect.soft(ms, `${name} on the ${screenName}`).toBeLessThan(MOVE_LIMIT_MS);
  }
  await play('piano', 'e2', 'e4', '1 e4');
  await play('laptop', 'e7', 'e5', '1 e5');
  await play('piano', 'g1', 'f3', '2 Nf3');
  await play('laptop', 'b8', 'c6', '2 Nc6');
  const four = station.chess.get(id);

  // The station stops and starts again without the game, and the piano hands it back.
  const loaded = SCREENS.map((name) => house[name].loads);
  const stopped = Date.now();
  await station.stop();
  station = await startStation(port);
  const back = Date.now();
  expect(station.chess.list()).toEqual([]);
  // A page keeps its last board while the game is gone, so the board alone proves nothing: each must have heard of the
  // game that was handed back, which has a later start than the one before it.
  const agrees = (name) => expect.poll(async () => {
    const { page, game } = house[name];
    return { heard: game?.createdAt > four.createdAt && game.fen, shown: await shown(page) };
  }, { timeout: 30_000, intervals: [50] }).toEqual({ heard: four.fen, shown: fenToPosition(four.fen) });
  await Promise.all(SCREENS.map(agrees));
  timings.restart = { sinceStopped: Date.now() - stopped, sinceBack: Date.now() - back };
  expect(timings.restart.sinceStopped).toBeLessThan(AGREE_LIMIT_MS);
  expect(station.chess.list()).toHaveLength(1);
  expect(station.chess.get(id)).toMatchObject({ state: 'playing', guest: { id: guest.id, name: 'Sam', visitor: true } });
  expect(station.chess.get(id).moves).toEqual(four.moves);
  for (const name of SCREENS) {
    const shot = info.outputPath(`three-${name}.png`);
    await house[name].page.screenshot({ path: shot });
    await info.attach(`three-${name}`, { path: shot, contentType: 'image/png' });
  }

  await play('piano', 'f1', 'b5', '3 Bb5');
  await play('laptop', 'a7', 'a6', '3 a6');
  expect(SCREENS.map((name) => house[name].loads)).toEqual(loaded);

  // One person joined, once, from the laptop. The TV asked for nothing but to look.
  expect(tv.sent).toEqual([]);
  expect(laptop.sent.filter((action) => action === 'join')).toHaveLength(1);
  expect(piano.sent).not.toContain('join');
  await info.attach('timings', { body: JSON.stringify(timings, null, 1), contentType: 'application/json' });
  console.log(`three screens, ms: ${JSON.stringify(timings)}`);
});

test('a visitor who closes the page stops asking, one who hears no is out, and the next one is told when the game starts', async ({ browser }) => {
  station = await startStation();
  const origin = `http://127.0.0.1:${station.port}`;
  const size = { width: 1280, height: 800 };
  house = { piano: await screen(browser, origin, size), sam: await screen(browser, origin, size), jo: await screen(browser, origin, size) };
  const { piano, sam, jo } = house;
  await piano.page.goto(`${origin}/piano/games/chess-live?user=alex`);
  await expect(piano.page.getByText('Waiting for a friend')).toBeVisible({ timeout: 30_000 });
  const { id } = station.chess.list()[0];
  const asking = () => station.chess.get(id).asking.map(({ name }) => name);
  const ask = async ({ page }, name) => {
    await page.goto(`${origin}/chess/friends/${id}`);
    await page.getByLabel('What is your name?').fill(name);
    await page.getByRole('button', { name: 'Play' }).click();
    await expect(page.getByText('Asking Alex')).toBeVisible();
  };
  await ask(sam, 'Sam');
  await ask(jo, 'Jo');
  expect(asking()).toEqual(['Sam', 'Jo']);
  await sam.page.reload();
  await expect.poll(asking).toEqual(['Jo']);
  await sam.page.getByRole('button', { name: 'Join' }).click();
  await expect.poll(asking).toEqual(['Jo', 'Sam']);

  await expect(piano.page.getByText('Jo wants to play')).toBeVisible();
  await sayAtPiano(piano.page, 'No', 'Jo');
  await expect(jo.page.getByText('Not this time')).toBeVisible();
  await expect(piano.page.getByText('Sam wants to play')).toBeVisible();
  await station.chess.join(id, { player: { id: 'robin', name: 'Robin' } });
  await expect(sam.page.getByText('The game has started with Robin. You can watch.')).toBeVisible();
  await expect(sam.page.locator('[data-square]')).toHaveCount(64);
  expect(station.chess.get(id)).toMatchObject({ state: 'playing', guest: { id: 'robin' }, asking: [] });
});

/** A game two moves in, for a screen that only watches it. */
async function gameUnderWay(options) {
  station = await startStation(0, options);
  const { chess, port } = station;
  const key = 'piano-key-0123456789';
  const { id } = await chess.offer({ host: { id: 'alex', name: 'Alex' }, key });
  await chess.join(id, { player: { id: 'visitor-1', name: 'Sam', visitor: true } });
  await chess.answer(id, { key, visitor: 'visitor-1', yes: true });
  await chess.move(id, { by: 'alex', ply: 0, from: 'e2', to: 'e4' });
  await chess.move(id, { by: 'visitor-1', ply: 1, from: 'e7', to: 'e5' });
  return { id, origin: `http://127.0.0.1:${port}`, fen: chess.get(id).fen };
}

test('somebody watching in a browser who loads the page again sees the same game and does not join it', async ({ browser }) => {
  const { id, origin, fen } = await gameUnderWay();
  house = { watcher: await screen(browser, origin, { width: 1280, height: 800 }) };
  const { page, sent } = house.watcher;
  await page.goto(`${origin}/chess/friends/${id}`);
  await shows(page, fen, 30_000);
  await page.reload();
  await shows(page, fen, 30_000);
  await expect(page.getByText('Sam', { exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/chess/friends/${id}`);
  expect(sent).toEqual([]);
  expect(station.chess.list()).toMatchObject([{ id, guest: { id: 'visitor-1' } }]);
});

const AT_HOME = { kind: 'home', ready: true };

test('the station learns from the TV itself that the board is up, and sends it home after the game', async ({ browser }) => {
  let tv = null;
  const { id, origin, fen } = await gameUnderWay({ open: (display) => tv.page.goto(`${origin}/screen/den-tv?display=${display}`) });
  tv = await screen(browser, origin, { width: 1920, height: 1080 });
  house = { tv };
  const stands = async () => (await station.screens.list(id))[0].state;
  await tv.page.goto(`${origin}/screen/den-tv`);
  await expect.poll(() => tv.shows, { timeout: 30_000 }).toEqual(AT_HOME);
  // Free only once the page is known to take commands.
  await expect.poll(() => station.screens.show(id, { screenId: 'den-tv' }).then(() => 'taken', ({ code }) => code), { timeout: 30_000 }).toBe('taken');
  await expect.poll(stands, { timeout: 30_000 }).toBe('open');
  expect(tv.shows).toEqual({ kind: 'other', ready: true, app: { id: 'chess-watch', sessionId: id, title: 'Chess' } });
  await shows(tv.page, fen, 10_000);

  await station.chess.resign(id, { by: 'alex' });
  await expect(tv.page.locator('[data-square]')).toHaveCount(64);
  await expect.poll(() => tv.shows, { timeout: 30_000 }).toEqual(AT_HOME);
  await expect(tv.page.locator('[data-square]')).toHaveCount(0);
  await expect.poll(stands).toBeNull();
  expect(tv.sent).toEqual([]);
});

// A known fault of the screen, not of the game: a screen opens what it was sent once and takes it out of its address,
// so a reload ends at its home. The last line says exactly that, so any other failure turns this red.
test('a TV that loads its page again goes to its own home and joins nothing', async ({ browser }) => {
  const { id, origin, fen } = await gameUnderWay();
  house = { tv: await screen(browser, origin, { width: 1920, height: 1080 }) };
  const { tv } = house;
  await tv.page.goto(`${origin}/screen/den-tv?display=app:chess-watch/${id}`);
  await shows(tv.page, fen, 30_000);
  tv.shows = null;
  await tv.page.reload();
  await expect.poll(() => tv.shows, { timeout: 30_000 }).not.toBeNull();
  const back = await shows(tv.page, fen, 10_000).then(() => true, () => false);
  expect(tv.sent).toEqual([]);
  expect(station.chess.list()).toMatchObject([{ id, guest: { id: 'visitor-1' } }]);
  // The fault as it is: at home, with the screen's own page. When the board comes back this turns red: then expect `back`.
  expect({ back, shows: tv.shows, at: new URL(tv.page.url()).pathname }).toEqual({ back: false, shows: AT_HOME, at: '/screen/den-tv' });
});
