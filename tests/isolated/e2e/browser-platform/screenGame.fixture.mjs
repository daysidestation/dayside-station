import { randomUUID } from 'node:crypto';
import { createEmulatorCheckpointHarness } from '../../../_lib/emulatorCheckpointHarness.mjs';
import { createDisplayNames } from '../../../../__app_modules/games/emulator/server/application/displayNames.mjs';
import { createSentGames } from '../../../../__app_modules/games/emulator/server/application/sentGames.mjs';
import { buildCommandEnvelope } from '../../../../shared/contracts/media/envelopes.mjs';
import { SCREEN_COMMAND_TOPIC } from '../../../../shared/contracts/media/topics.mjs';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

export const CATALOG_ID = 'gb/sample-game-usa';
const GAME = { id: 'sample-game', system: 'gb', title: 'Sample Game', catalogId: CATALOG_ID, saveMode: 'battery', savesHere: true };
export const COVER = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#264653"/><circle cx="300" cy="260" r="150" fill="#e9c46a"/><rect y="430" width="600" height="170" fill="#2a9d8f"/></svg>`;

/** What the stand-in core counts: how many steps the player has taken. */
export const stepsIn = (bytes) => JSON.parse(Buffer.from(bytes).toString()).steps;
export const inGame = (steps) => Buffer.from(JSON.stringify({ steps }));
export const exact = (steps) => Buffer.from(JSON.stringify({ steps, moment: true }));
export const PEOPLE = { 'child-a': 'Child A', 'adult-a': 'Adult A' }, SCREENS = { 'office-tv': 'Office TV', 'den-tv': 'Den TV' };

/**
 * Stands in for EmulatorJS and a protected core, with the parts the console reaches into. It draws a field and
 * counts steps: a press of Arrow Right, or of right on a pad, is one step. A frame passes only while it plays.
 */
export const standInCore = () => {
  const w = window, core = 'gambatte';
  let steps = 0, frame = 0, lastRequest = 0, isAtMoment = false;
  const files = new Map(), MEMFS = {}, IDBFS = {};
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 576 });
  canvas.style.cssText = 'width:100%;height:100%;display:block';
  document.querySelector(w.EJS_player).append(canvas);
  const pen = canvas.getContext('2d');
  const bytes = (extra) => new TextEncoder().encode(JSON.stringify({ steps, ...extra }));
  const load = (path) => { steps = JSON.parse(new TextDecoder().decode(files.get(path))).steps; };
  const manager = {
    FS: { filesystems: { MEMFS, IDBFS }, lookupPath: () => ({ node: { mount: { mountpoint: '/', type: MEMFS } } }),
      unmount() {}, mkdirTree() {}, writeFile: (path, data) => files.set(path, new Uint8Array(data)), unlink: (path) => files.delete(path) },
    Module: { HEAPU8: new Uint8Array(64), _dayside_checkpoint_contract_version: () => 1, _dayside_enable_checkpoint_protection_v1: () => 1,
      _dayside_restore_last_request_v1: () => lastRequest, // Loading a moment puts the player back in it. The in-game save loaded after it goes into the cartridge only.
      cwrap: (name) => (path, request) => {
        const isMoment = name.includes('state');
        if (isMoment || !isAtMoment) load(path);
        isAtMoment = isMoment; w.__restored = [...(w.__restored ?? []), isMoment ? 'moment' : 'save']; lastRequest = request; return 1;
      } },
    getSaveFilePath: () => `/data/saves/stand-in/${w.EJS_gameUrl.name.replace(/\.rom$/, '')}.srm`,
    clearEJSResetTimer() {}, getState: () => bytes({ moment: true }), getSaveFile: () => bytes(), restart() { steps = 0; }, simulateInput() {},
    functions: { getFrameNum: () => frame, simulateInput() {}, setCheat() {}, resetCheat() {} },
  };
  const game = {
    ejs_version: 'stand-in', started: true, paused: false, volume: w.EJS_volume, gamepadSelection: [], gamepad: { gamepads: [] },
    config: { gameUrl: w.EJS_gameUrl.name, disableDatabases: true, filePaths: w.EJS_paths, shaders: {} },
    getCore: () => core, setVolume(value) { this.volume = value; }, pause() { this.paused = true; }, play() { this.paused = false; },
    gameManager: manager, Module: manager.Module,
  };
  w.EJS_emulator = game;
  w.addEventListener('keydown', (event) => { if (event.key === 'ArrowRight' && !game.paused) steps += 1; });
  let held = false;
  const draw = () => {
    if (!canvas.isConnected) return;
    const right = [...navigator.getGamepads()].some((pad) => pad?.buttons[15]?.pressed);
    if (right && !held && !game.paused) steps += 1;
    held = right;
    if (!game.paused) frame += 1;
    pen.fillStyle = '#9bbc0f'; pen.fillRect(0, 0, 640, 576);
    pen.fillStyle = '#306230'; pen.fillRect(0, 440, 640, 136);
    pen.fillStyle = '#0f380f'; pen.fillRect(40 + (steps * 30) % 520, 340, 70, 100);
    pen.font = 'bold 64px sans-serif'; pen.fillText(`STEP ${steps}`, 40, 110);
    requestAnimationFrame(draw);
  };
  draw();
  w.EJS_onGameStart();
};

/** A screen (`office-tv`) with a game sent to it, played against the real save server code. */
export async function screenGame(page, { sent = {}, game = {}, settings = { autosaveSeconds: 600 }, people = PEOPLE, start = { allowed: true } } = {}) {
  const sentGames = createSentGames();
  const send = (rest = {}) => sentGames.record({ sendId: randomUUID(), screenId: 'office-tv', system: 'gb', gameId: GAME.id, catalogId: CATALOG_ID,
    player: 'child-a', startedBy: 'adult-a', start: 'resume', ...rest });
  if (sent) send(sent);
  const library = { systems: { gb: { core: 'gb', label: 'Game Boy' } }, consoles: [{ system: 'gb', label: 'Game Boy' }], settings,
    input: { keyboard: {}, controllers: [] }, games: [{ ...GAME, id: 'other-game', title: 'Other Game', catalogId: 'gb/other-game-usa' }, { ...GAME, ...game }] };
  const server = createEmulatorCheckpointHarness({ gameId: GAME.id, user: 'child-a', caller: { screen: { id: 'office-tv' } }, sentGames, library, saveMode: game.saveMode === 'state' ? 'state' : 'battery',
    names: createDisplayNames({ personName: (id) => people[id] ?? id, deviceName: async (id) => SCREENS[id] ?? null }), now: () => savedAt ?? new Date() });
  /** Requests a test holds back, cuts, or answers with a status, by a word in "METHOD /path". */
  const gates = new Map();
  let savedAt = null;
  const saves = [];
  /** What the page told the play meter. */
  const reports = [];
  await page.addInitScript(() => {
    window.__DAYSIDE_DEVICE_ID = 'office-tv';
    window.__pads = [];
    navigator.getGamepads = () => window.__pads;
    window.__plugPad = () => { window.__pads = [{ id: 'Stand-in Pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) }]; };
  });
  const sockets = [];
  await page.routeWebSocket('**/*', (socket) => { sockets.push(socket); });
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    for (const [word, gate] of gates) if (`${request.method()} ${path}`.includes(word)) {
      const verdict = await gate();
      if (Number.isInteger(verdict)) return route.fulfill({ status: verdict, body: '' });
      if (verdict === 'cut') return route.abort('connectionfailed');
    }
    if (path.includes('/emulator/engine/loader.js')) return route.fulfill({ contentType: 'text/javascript', body: `(${standInCore})();` });
    if (path.includes('/emulator/engine/')) return route.fulfill({ contentType: 'application/octet-stream', body: 'core' });
    if (path.includes('/emulator/rom/')) return route.fulfill({ contentType: 'application/octet-stream', body: 'rom' });
    if (path.endsWith('/cover') || path.includes('/img/users/')) return route.fulfill({ contentType: 'image/svg+xml', body: COVER });
    if (/\/emulator\/games\/.+\/start$/.test(path)) return route.fulfill({ json: start });
    if (path.endsWith('/emulator/library') || path.includes('/emulator/checkpoint/')) {
      const answer = await server.fetchImpl(path + url.search, { method: request.method(), ...(request.postData() ? { body: request.postData() } : {}) });
      if (request.method() !== 'GET') saves.push({ path, status: answer.status, body: request.postDataJSON() });
      return route.fulfill({ status: answer.status, json: await answer.json() });
    }
    if (path.endsWith('/arcade-game-sessions/observations')) {
      const report = request.postDataJSON(); reports.push(report);
      if (report.observation.closed) sentGames.close({ deviceId: report.deviceId, ...report.observation.closed });
    }
    if (path === '/api/v1/screens/office-tv') return route.fulfill({ json: { screen: 'office-tv', layout: { children: [{ widget: 'clock', grow: 1 }] }, input: { type: 'keyboard' }, websocket: { commands: true, guardrails: { device: 'office-tv' } } } });
    if (isShellRead(path)) return route.fulfill({ json: shellAnswer(path) });
    return route.fulfill({ json: {} });
  });
  return {
    ...server, send, sentGames, gates, saves, reports,
    /** A command from the server to the screen, such as a press on the phone's remote or another item. */
    command: (command, params) => {
      const envelope = JSON.stringify({ topic: SCREEN_COMMAND_TOPIC('office-tv'), ...buildCommandEnvelope({ targetDevice: 'office-tv', command, params, commandId: randomUUID() }) });
      for (const socket of sockets) socket.send(envelope);
    },
    /** A save from before, made `at` a time: the in-game save at `battery` steps, and where the player stopped at `moment`. */
    async saved({ battery, moment, at = new Date(), by = 'child-a' }) {
      savedAt = at;
      const { head, provenance } = await server.service.read(server.key);
      return server.service.commit(server.key, { expectedRevision: head?.revision ?? null, captureId: randomUUID(), sessionId: randomUUID(), sequence: 1,
        provenance, snapshot: exact(moment), battery: battery === null ? null : inGame(battery), playedBy: { actor: by, deviceId: 'den-tv' } }).finally(() => { savedAt = null; });
    },
    /** One press on the pad, long enough for a poll to see it. The page lets go by itself: the press may close it. */
    async pad(button) {
      await page.evaluate((index) => {
        const held = window.__pads[0].buttons[index];
        Object.assign(held, { pressed: true, value: 1 });
        setTimeout(() => Object.assign(held, { pressed: false, value: 0 }), 80);
      }, button);
      await page.waitForTimeout(160);
    },
  };
}
