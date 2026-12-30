import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket } from 'ws';
import { deviceResolver } from '../../../../__backend/src/4_api/middleware/deviceResolver.mjs';
import { createDeviceRouter } from '../../../../__backend/src/4_api/v1/routers/device.mjs';
import { WebSocketEventBus } from '../../../../__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs';
import { WebSocketContentAdapter } from '../../../../__backend/src/1_adapters/devices/WebSocketContentAdapter.mjs';
import { EventBusDeviceTransportGateway } from '../../../../__backend/src/1_adapters/devices/EventBusDeviceTransportGateway.mjs';
import { CommandHandlerLivenessService } from '../../../../__backend/src/3_applications/devices/services/CommandHandlerLivenessService.mjs';
import { DeviceContentDispatchService } from '../../../../__backend/src/3_applications/devices/services/DeviceContentDispatchService.mjs';
import { DeviceLivenessService } from '../../../../__backend/src/3_applications/devices/services/DeviceLivenessService.mjs';
import { DeviceSessionApiService } from '../../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs';
import { DeviceStartStatusService } from '../../../../__backend/src/3_applications/devices/services/DeviceStartStatusService.mjs';
import { DispatchIdempotencyService } from '../../../../__backend/src/3_applications/devices/services/DispatchIdempotencyService.mjs';
import { DeviceFleetControlService } from '../../../../__backend/src/3_applications/devices/services/DeviceFleetControlService.mjs';
import { SessionControlService } from '../../../../__backend/src/3_applications/devices/services/SessionControlService.mjs';
import { WakeAndLoadService } from '../../../../__backend/src/3_applications/devices/services/WakeAndLoadService.mjs';
import { registerClientIngress } from '../../../../__backend/src/5_composition/modules/clientIngress.mjs';
import { createLaunch } from '../../../../__backend/src/5_composition/modules/launch.mjs';
import { LaunchOrders } from '../../../../__capabilities/device-dispatch/server/application/LaunchOrders.mjs';
import { createArcadeGameSessionsRouter } from '../../../../__app_modules/games/arcade/server/api/arcadeGameSessions.mjs';
import { createArcadeGameSessionTracking } from '../../../../__app_modules/games/arcade/server/composition/arcadeGameSessions.mjs';
import { FilesystemEmulatorCheckpointRepository } from '../../../../__app_modules/games/emulator/server/adapters/FilesystemEmulatorCheckpointRepository.mjs';
import { createStartForMember } from '../../../../__app_modules/games/emulator/server/application/startForMember.mjs';
import { createEmulatorRuntime, createGameSending } from '../../../../__app_modules/games/emulator/server/composition/runtime.mjs';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';
import { FILM, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';
import { COVER, PEOPLE as TWO, exact, inGame, standInCore } from './screenGame.fixture.mjs';

export const SAMPLE = 'gb/sample-game-usa', OTHER = 'gb/other-game-usa', UNSAVED = 'gb/unsaved-game-usa';
const PEOPLE = { ...TWO, 'child-b': 'Child B' };
const AGES = { 'adult-a': 'adult', 'child-a': 'child', 'child-b': 'child' };
/** The attic's is away until a test needs a third. */
const SCREENS = { 'office-tv': 'Office TV', 'den-tv': 'Den TV', 'attic-tv': 'Attic TV' };
const GAMES = { [SAMPLE]: ['sample-game', 'Sample Game', 'battery'], [OTHER]: ['other-game', 'Other Game', 'battery'], [UNSAVED]: ['unsaved-game', 'Unsaved Game', 'none'] };
/** A film that plays: 22 seconds of colour, for the made-up one of the household. */
const CLIP = fileURLToPath(new URL('../../../_fixtures/media/video/school-checkpoint.webm', import.meta.url));
/** The part of it that was asked for: without parts a browser cannot go to a place in it. */
const part = (range) => {
  const clip = fs.readFileSync(CLIP), from = Number(/^bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0);
  return { status: 206, contentType: 'video/webm', body: clip.subarray(from),
    headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${clip.length - 1}/${clip.length}` } };
};
const quiet = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet };
const scheduler = {
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  after: (ms, run) => { const timer = setTimeout(run, ms); timer.unref(); return () => clearTimeout(timer); },
  withDeadline: (promise) => promise,
};

/** The media folder of a made-up household: three Game Boy games, and the parts of a core the save server reads. */
function mediaFolder() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'send-game-'));
  const write = (file, text) => { const at = path.join(root, 'emulation', file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
  write('gb/gameboy.yml', JSON.stringify({ system: 'gb', label: 'Game Boy', core: { ejs_core: 'gb' },
    games: Object.entries(GAMES).map(([catalogId, [id, title, saveMode]]) => ({ id, title, catalog_id: catalogId, save_mode: saveMode, rom: `roms/${id}.gb` })) }));
  write('settings.yml', JSON.stringify({ autosaveSeconds: 600 }));
  for (const [id] of Object.values(GAMES)) write(`gb/roms/${id}.gb`, id);
  write('_engine/cores/gambatte-wasm.protected-v1.data', 'core');
  return root;
}

/**
 * The part of the station that sends a game: the device routes with the wake-and-load, the emulator, the play meter and
 * the bus, composed as app.mjs composes them, on a random port of this machine. No backend runs, and no device is known
 * but the two pages a test opens. Who asks is said by the page's own route (`x-test-who`), in place of a sign-in.
 */
async function startStation() {
  const mediaDir = mediaFolder(), dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'send-game-data-'));
  /** games.yml, as far as a test sets it (`playHours`). */
  const games = {};
  const configService = {
    getMediaDir: () => mediaDir, getHouseholdPath: (relative) => path.join(dataDir, relative), getHouseholdAuth: () => null,
    reloadHouseholdAppConfig: (_household, app) => (app === 'games' ? games : null), getHouseholdAppConfig: () => null, getHouseholdTimezone: () => 'UTC', getDeviceConfig: () => null,
  };
  const eventBus = new WebSocketEventBus({ logger: quiet });
  registerClientIngress({ eventBus, logger: quiet });
  const gateway = new EventBusDeviceTransportGateway({ eventBus });
  const liveness = new DeviceLivenessService({ presenceGateway: gateway, logger: quiet, scheduler, offlineTimeoutMs: 60_000 });
  liveness.start();
  eventBus.setLivenessService(liveness);
  const handlers = new CommandHandlerLivenessService({ presenceGateway: gateway, logger: quiet });
  handlers.start();
  const startStatus = new DeviceStartStatusService({ progressGateway: gateway, logger: quiet });
  startStatus.start();
  eventBus.setStartStatusService(startStatus);
  const sessionControl = new SessionControlService({ transportGateway: gateway, livenessService: liveness, logger: quiet });
  sessionControl.setHandlerLiveness(handlers);

  const isMember = (id) => Object.hasOwn(PEOPLE, id);
  const rule = createStartForMember({ members: () => Object.keys(PEOPLE), isMember, ageClassOf: (id) => AGES[id], rolesOf: () => [],
    isGuardian: (adult, child) => adult === 'adult-a' && AGES[child] === 'child' });
  const gamePlayers = { ...rule, memberForLogin: () => null };
  let launch, arcade, wakeAndLoad;
  const emulator = createEmulatorRuntime({
    configService, rootLogger: quiet, eventBus, ticketSecret: 'made-up', mayStartFor: rule.mayStartFor, startableBy: rule.startableBy,
    personName: (id) => PEOPLE[id] ?? id, deviceName: async (id) => SCREENS[id] ?? null, fromHome: () => true, isPairedScreen: () => false,
    startCheck: (req, start) => launch.startCheck(req, start), wasPlaying: (play) => arcade.wasPlaying(play),
  });
  arcade = createArcadeGameSessionTracking({
    activityService: liveness.activityService, devicesConfig: {}, gamesConfig: {}, configService, eventBus,
    httpClient: { get() { throw new Error('No device in a test'); }, post() { throw new Error('No device in a test'); } },
    isParent: rule.isParent, sendFor: emulator.sentGames.sendFor, onClosed: emulator.sentGames.close, onSeen: emulator.sentGames.seen,
    onStartFailed: (failed) => wakeAndLoad.startFailed(failed), logger: quiet,
  });
  const contentCatalog = {
    resolve: (id) => (GAMES[id.replace(/^retroarch:/, '')] ? id : null),
    getItem: async (id) => ({ title: GAMES[id.replace(/^retroarch:/, '')][1], metadata: { console: 'gb', parentTitle: 'Game Boy' } }),
  };
  launch = createLaunch({ householdId: 'home', configService, contentCatalog, deviceLauncher: { canLaunch: async () => false, launch: async () => {} }, prepareLaunch: null,
    parentalSupervision: { enabled: false }, gamePlayers, arcade, launchOrders: new LaunchOrders({ newId: randomUUID }), rootLogger: quiet });
  /** Screens that were turned off, as it happened. */
  const off = [];
  const receivers = new Map(Object.keys(SCREENS).map((id) => {
    const content = new WebSocketContentAdapter({ deviceId: id, topic: `homeline:${id}` }, { wsBus: eventBus, logger: quiet });
    return [id, {
      screenPath: `/screen/${id}`, defaultVolume: null, hasCapability: () => false,
      powerOn: async () => ({ ok: true, skipped: 'no_device_control' }),
      powerOff: async () => { off.push(id); return { ok: true }; },
      prepareForContent: async (options) => ({ ...(await content.prepareForContent(options)), coldRestart: false, cameraSkipped: true }),
      loadContent: (_path, query) => content.load(_path, query),
    }];
  }));
  wakeAndLoad = new WakeAndLoadService({
    contentRequiresCamera: () => false, deviceService: { get: (id) => receivers.get(id) ?? null }, sessionControlService: sessionControl,
    readinessPolicy: { isReady: async () => ({ ready: true }) }, screenGateway: gateway, commandHandlerLivenessService: handlers,
    deviceLivenessService: liveness, clock: { now: () => Date.now() }, createDispatchId: randomUUID, scheduler, logger: quiet,
    games: createGameSending({ configService, contentCatalog, players: rule, sentGames: emulator.sentGames,
      authorizeStart: (start) => launch.launchService.authorizeStart(start), pageOf: (id) => id, logger: quiet }),
  });
  const known = (id) => (SCREENS[id] ? { id, content_control: { type: 'websocket' }, fleet: true } : null);
  /** Screens that are out of the household's list for a while. */
  const away = new Set(['attic-tv']);
  const here = () => Object.entries(SCREENS).filter(([id]) => !away.has(id));
  const configuration = () => ({ devices: Object.fromEntries(here().map(([id, name]) => [id, { name, type: 'tv', fleet: true, content_control: { type: 'websocket' }, screen_path: `/screen/${id}` }])) });
  const unavailable = { configured: () => false };
  const power = new DeviceFleetControlService({ devices: { get: (id) => receivers.get(id) ?? null }, configuration: null, callControl: { hasActive: () => false }, logger: quiet,
    activities: liveness.activityService, sessions: sessionControl, newCommandId: randomUUID });
  const router = createDeviceRouter({
    activityService: liveness.activityService, logger: quiet,
    fleetService: { configuration, powerOff: (id, options) => power.powerOff(id, options), state: async () => ({ kind: 'not_found' }), list: () => here().map(([id, name]) => ({ id, name, fleet: true })) },
    dispatchService: new DeviceContentDispatchService({ wakeAndLoad, configuration: { device: known }, logger: quiet,
      idempotency: new DispatchIdempotencyService({ clock: { now: () => Date.now() }, logger: quiet }) }),
    presenceService: unavailable, screenService: unavailable, recoveryService: unavailable, startStatusService: startStatus,
    sessionService: new DeviceSessionApiService({ sessionControl, logger: quiet }), senderOf: launch.senderOf,
  });

  /** Load requests as they came: what a page asked the station to send. */
  const loads = [];
  const app = express().use(express.json({ limit: '20mb' }), deviceResolver(), (req, _res, next) => {
    const [kind, id] = (req.get('x-test-who') ?? '').split(':');
    req.openAtHome = true;
    if (kind === 'member') req.user = { sub: id };
    if (kind === 'screen') req.screen = { id };
    req.activityAccess = async (deviceId) => (kind === 'screen' && req.method === 'POST'
      ? { deviceId: deviceId === id ? id : null, connectionId: id }
      : { policyRevision: 1, fullQueue: true, canControl: () => true, canView: () => true, canViewItem: () => true });
    if (/^\/api\/v1\/device\/[^/]+\/load/.test(req.path)) loads.push({ screen: req.path.split('/')[4], ...req.query, ...req.body });
    next();
  });
  app.get('/api/v1/media/screens', (_req, res) => res.json({ screens: here().map(([id, name]) => {
    const capabilities = handlers.capabilitiesOf(id);
    return { id: `fleet:${id}`, name, room: name.replace(' TV', ''), ...(capabilities && { capabilities }) };
  }) }));
  app.use('/api/v1/device', router);
  app.use('/api/v1/emulator', emulator.router);
  app.use('/api/v1/arcade-game-sessions', createArcadeGameSessionsRouter({ recordObservation: arcade.recordObservation, sessions: arcade.sessions, logger: quiet }));
  const server = createServer(app);
  await eventBus.start(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const saves = new FilesystemEmulatorCheckpointRepository({ emulationDir: path.join(mediaDir, 'emulation') });
  return {
    url: `http://127.0.0.1:${port}`, socketUrl: `ws://127.0.0.1:${port}/ws`, loads, away, off, saves, handlers, liveness,
    /** The household's play hours from now on: `schedule` of games.yml. */
    playHours(schedule) { games.schedule = schedule; },
    async stop() {
      arcade.stop(); startStatus.stop(); handlers.stop(); liveness.stop(); await eventBus.stop();
      server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
      for (const dir of [mediaDir, dataDir]) fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** The paths the station answers itself. Everything else of a page is the made-up household's. */
const STATION = /^\/api\/v1\/(device\/|emulator\/|arcade-game-sessions\/|media\/screens$)/;

/** One station, and the pages of the household that talk to it: a member's Library, and the screens. */
export async function sendGameHouse() {
  const station = await startStation();
  /** Requests a test holds back, by a word in "METHOD /path". */
  const gates = new Map();
  const bridges = new Set();
  /** Places in a film or a song that a TV wrote down (`play/log`). */
  const reports = [];

  async function toStation(page, who) {
    await page.routeWebSocket('**/ws', (socket) => {
      const upstream = new WebSocket(station.socketUrl), early = [];
      bridges.add(upstream);
      upstream.on('open', () => { for (const text of early.splice(0)) upstream.send(text); });
      upstream.on('message', (data) => socket.send(data.toString()));
      upstream.on('error', () => {});
      upstream.on('close', () => { bridges.delete(upstream); socket.close().catch(() => {}); });
      socket.onMessage((text) => (upstream.readyState === WebSocket.OPEN ? upstream.send(text) : early.push(text)));
      socket.onClose(() => upstream.close());
    });
    await page.route((url) => STATION.test(url.pathname), async (route) => {
      const request = route.request(), url = new URL(request.url());
      for (const [word, gate] of gates) if (`${request.method()} ${url.pathname}`.includes(word)) await gate();
      if (url.pathname.endsWith('/emulator/engine/loader.js')) return route.fulfill({ contentType: 'text/javascript', body: `(${standInCore})();` });
      try {
        const response = await fetch(station.url + url.pathname + url.search, { method: request.method(), body: request.postDataBuffer() ?? undefined,
          headers: { ...(request.postData() !== null && { 'content-type': 'application/json' }), 'x-test-who': who,
            ...(request.headers()['x-dayside-device'] && { 'x-dayside-device': request.headers()['x-dayside-device'] }) } });
        await route.fulfill({ status: response.status, contentType: response.headers.get('content-type') ?? 'application/json', body: Buffer.from(await response.arrayBuffer()) });
      } catch { await route.abort('connectionfailed').catch(() => { /* the page has gone */ }); }
    });
    await page.route(/\/img\/users\/|\/cover$/, (route) => route.fulfill({ contentType: 'image/svg+xml', body: COVER }));
  }

  return {
    ...station, gates, reports,
    /** The save of a member's game as the server holds it now, or null. */
    save: (gameId = 'sample-game', user = 'child-a') => station.saves.read({ system: 'gb', gameId, user }),
    /** A save from before, made on the member's own device: the in-game save at `battery` steps, and where they stopped. */
    async saved({ battery, moment, gameId = 'sample-game', user = 'child-a' }) {
      const at = `${station.url}/api/v1/emulator/checkpoint/gb/${gameId}?user=${user}`, headers = { 'x-test-who': `member:${user}`, 'x-dayside-device': `browser:${user}`, 'content-type': 'application/json' };
      const { head, provenance } = await (await fetch(at, { headers })).json();
      const answer = await fetch(at, { method: 'PUT', headers, body: JSON.stringify({ expectedRevision: head?.revision ?? null, captureId: randomUUID(), sessionId: randomUUID(), sequence: 1,
        provenance, snapshot: exact(moment).toString('base64'), battery: inGame(battery).toString('base64') }) });
      if (!answer.ok) throw new Error(`The save was refused: ${await answer.text()}`);
    },
    /** A TV: its page is open, and it says by itself what it runs. */
    async screen(page, id = 'office-tv') {
      await page.addInitScript((deviceId) => { window.__DAYSIDE_DEVICE_ID = deviceId; }, id);
      await page.route('**/api/**', (route) => {
        const at = new URL(route.request().url()).pathname;
        if (at === `/api/v1/screens/${id}`) return route.fulfill({ json: { screen: id, layout: { children: [{ widget: 'clock', grow: 1 }] }, input: { type: 'keyboard' },
          websocket: { commands: true, publishState: true, guardrails: { device: id } } } });
        return route.fulfill({ json: isShellRead(at) ? shellAnswer(at) : {} });
      });
      const film = { id: FILM.contentId, contentId: FILM.contentId, title: FILM.title, format: 'video', mediaType: 'video', mediaUrl: '/film.webm', duration: 22 };
      await page.route((url) => decodeURIComponent(url.pathname) === `/api/v1/play/${FILM.contentId}`, (route) => route.fulfill({ json: film }));
      await page.route((url) => decodeURIComponent(url.pathname) === `/api/v1/queue/${FILM.contentId}`, (route) => route.fulfill({ json: { items: [film] } }));
      await page.route('**/film.webm*', (route) => route.fulfill(part(route.request().headers().range)));
      await page.route('**/api/v1/play/log', (route) => { reports.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
      await toStation(page, `screen:${id}`);
      await page.goto(`/screen/${id}`);
    },
    /** A member's own phone or computer, on the page of a game, or of the item `at`. `aim`: the screens it plays on;
     *  `partway`: what the household has halfway. */
    async library(page, { who = 'adult-a', game = SAMPLE, aim = null, partway = [], at = `retroarch:${game}`, origin }) {
      if (aim) await page.addInitScript((ids) => localStorage.setItem('media-app.cast-target', JSON.stringify({ mode: 'fork', targetIds: ids, here: false })), [aim].flat());
      await serveHousehold(page, origin, { signedIn: true, firstUseCard: false, playing: false });
      await page.route('**/api/v1/media/household/carry-on*', (route) => route.fulfill({ json: { degraded: false, items: partway, nowOn: [] } }));
      const user = { sub: who, username: who };
      await page.route('**/api/v1/auth/context', (route) => route.fulfill({ json: { needsSetup: false, browserAccess: { signedIn: true, apps: [], user }, user } }));
      await page.route('**/api/v1/info/retroarch/**', (route) => {
        const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/retroarch/')[1]);
        const [gameId, title, saveMode] = GAMES[id];
        return route.fulfill({ json: { id: `retroarch:${id}`, contentId: `retroarch:${id}`, source: 'retroarch', title, type: 'game', itemType: 'leaf', format: 'game', capabilities: ['launchable'],
          metadata: { type: 'game', parentTitle: 'Game Boy', runtimes: ['library'], library: { system: 'gb', gameId, saves: saveMode !== 'none' } } } });
      });
      await toStation(page, `member:${who}`);
      await page.goto(`/library?view=detail&contentId=${encodeURIComponent(at)}`);
    },
    async stop() { for (const bridge of bridges) bridge.terminate(); await station.stop(); },
  };
}
