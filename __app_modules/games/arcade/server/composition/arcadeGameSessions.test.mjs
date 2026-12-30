import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { DeviceLivenessService } from '#apps/devices/services/DeviceLivenessService.mjs';
import { DeviceSessionApiService } from '#apps/devices/services/DeviceSessionApiService.mjs';
import { createArcadeGameSessionTracking, buildBezelTable, isLoopbackUrl } from "./arcadeGameSessions.mjs";

const quiet = { info() {}, warn() {}, debug() {}, error() {} };
const httpClient = { get: async () => ({ status: 200, data: {} }), post: async () => ({ status: 200, data: {} }), delete: async () => ({ status: 200, data: {} }) };
const configService = {
  getHouseholdAuth: (ref) => (ref === 'dayside-android' ? { 'livingroom-tv': { token: 't' }, 'den-tv': { token: 'test-den' } } : null),
  getHouseholdPath: (rel) => `/tmp/test-data/${rel}`,
};
const gamesConfig = { launch: { package: 'com.example.emulator' } };

const metered = {
  arcade_session_observation: true,
  content_control: {
    provider: 'dayside-android', host: '10.20.30.9', port: 8780, auth_ref: 'dayside-android',
    fallback: { provider: 'adb', host: '10.20.30.9', port: 5555 },
  },
};
const notMetered = { content_control: { provider: 'dayside-android', host: '10.20.30.8', port: 8780, auth_ref: 'dayside-android' } };

// An ADB link to a kiosk that never answers: what an unreachable device looks
// like, and no real `adb` process is spawned against the fixture hosts.
const stalledAdbCalls = [];
const stalledAdb = (target) => {
  const pending = (command) => { stalledAdbCalls.push([target.host, command]); return new Promise(() => {}); };
  return { connect: pending, shell: pending, shellArgv: pending, amStart: pending, isProcessRunning: pending };
};

const build = (devices, over = {}) => createArcadeGameSessionTracking({
  devicesConfig: { devices }, gamesConfig, configService, eventBus: { broadcast() {} },
  httpClient, scheduler: { after: () => () => {} }, now: () => new Date().toISOString(),
  createAdbAdapter: stalledAdb, logger: quiet, ...over,
});

describe('arcade-game-session wiring is opt-in per device', () => {
  it('keeps push-ingress recording available when no polled device declares it', async () => {
    const r = build({ 'art-panel': notMetered, 'office-pc': notMetered });
    expect(r.trackers).toHaveLength(0);
    expect(r.sessions).not.toBeNull();
    expect(r.recordObservation).not.toBeNull();
    await expect(r.start()).resolves.not.toThrow();
  });

  it('settles a silent browser-only session and broadcasts its ending', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dayside-browser-session-monitor-'));
    const events = [];
    let clock = '2026-09-12T20:00:00.000Z';
    try {
      const r = createArcadeGameSessionTracking({
        devicesConfig: {},
        gamesConfig,
        configService: {
          getHouseholdPath: (relative) => path.join(root, relative),
          getHouseholdAuth: () => null,
        },
        eventBus: { broadcast: (topic, payload) => events.push([topic, payload]) },
        httpClient,
        scheduler: { after: () => () => {} },
        now: () => clock,
        newSessionId: () => 'ps_browser_only',
        logger: quiet,
      });
      await r.recordObservation.execute({
        deviceId: 'fitness-console',
        surface: 'browser-emulator',
        observation: {
          state: 'playing', loaded: true, loadId: 'launch-browser-1',
          observedAt: clock, confidenceMs: 0,
          content: { contentId: 'arcade:gb/test' },
        },
      });

      clock = '2026-09-12T20:01:01.000Z';
      await r.sessionMonitor.sweep();

      expect(await r.sessions.findOpenForDevice('fitness-console')).toBeNull();
      expect(events).toContainEqual([
        'arcade-game-sessions', expect.objectContaining({
          event: 'arcade.session.ended', sessionId: 'ps_browser_only', reason: 'lost',
        }),
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('watches only the declared devices', () => {
    const r = build({ 'art-panel': notMetered, 'livingroom-tv': metered });
    expect(r.trackers).toHaveLength(1);
  });

  it('refuses to meter when no launch package is configured', () => {
    // Without knowing which package is the emulator, "what is in the
    // foreground" cannot distinguish a game from anything else on screen.
    const r = build({ 'livingroom-tv': metered }, { gamesConfig: {} });
    expect(r.trackers).toHaveLength(0);
    expect(r.sessions).not.toBeNull();
    expect(r.recordObservation).not.toBeNull();
  });

  it('starts and stops every tracker it built', async () => {
    const r = build({ 'livingroom-tv': metered, 'other-tv': metered });
    expect(r.trackers).toHaveLength(2);
    stalledAdbCalls.length = 0;
    // Boot awaits start(); a kiosk whose ADB never answers must not hold it.
    await r.start();
    // The device-log read did go out, and is still waiting on the dead link.
    await vi.waitFor(() => expect(stalledAdbCalls.length).toBeGreaterThan(0));
    const unsettled = Symbol('unsettled');
    expect(await Promise.race([r.deviceReconciliation.then(() => 'settled'), Promise.resolve(unsettled)])).toBe(unsettled);
    expect(r.trackers.every((t) => t.isRunning)).toBe(true);
    r.stop();
    expect(r.trackers.some((t) => t.isRunning)).toBe(false);
  });

  it('tolerates a device with no ADB fallback — degraded, not broken', () => {
    const noAdb = { arcade_session_observation: true, content_control: { provider: 'dayside-android', host: '10.20.30.9', port: 8780, auth_ref: 'dayside-android' } };
    const r = build({ 'livingroom-tv': noAdb });
    expect(r.trackers).toHaveLength(1);
  });

  it('records and broadcasts a hand-started unidentified game through the composed tracker', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dayside-play-composition-'));
    const events = [];
    try {
      const r = createArcadeGameSessionTracking({
        devicesConfig: {
          'livingroom-tv': {
            arcade_session_observation: true,
            content_control: { provider: 'dayside-android', host: '10.20.30.9', port: 8780, auth_ref: 'dayside-android' },
          },
        },
        gamesConfig,
        gamesCatalog: null,
        configService: {
          getHouseholdPath: (relative) => path.join(root, relative),
          getHouseholdAuth: configService.getHouseholdAuth,
        },
        eventBus: { broadcast: (topic, payload) => events.push([topic, payload]) },
        httpClient: {
          get: async () => ({ status: 200, data: { ok: true, foreground: 'com.example.emulator' } }),
          post: async () => ({ status: 200, data: { ok: true } }),
          delete: async () => ({ status: 200, data: { ok: true } }),
        },
        scheduler: { after: () => () => {} },
        now: () => '2026-09-12T20:00:00.000Z',
        newSessionId: () => 'ps_hand_started',
        logger: quiet,
      });

      await r.trackers[0].tick();

      expect((await r.sessions.findOpenForDevice('livingroom-tv'))?.toSnapshot()).toMatchObject({
        id: 'ps_hand_started', content: null, status: 'active',
      });
      expect(events).toContainEqual([
        'arcade-game-sessions', expect.objectContaining({
          event: 'arcade.session.started', deviceId: 'livingroom-tv', contentId: null,
        }),
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('accepts a bare device map without a `devices` wrapper', () => {
    const r = createArcadeGameSessionTracking({
      devicesConfig: { 'livingroom-tv': metered }, gamesConfig, configService,
      eventBus: { broadcast() {} }, httpClient,
      scheduler: { after: () => () => {} }, now: () => new Date().toISOString(), logger: quiet,
    });
    expect(r.trackers).toHaveLength(1);
  });
});

describe('catalog content resolver', () => {
  const catalog = {
    games: {
      gb: [{ id: 'super-mario-land', rom: '/Games/GB/SML.gb', title: 'Super Mario Land' }],
      snes: [{ id: 'bomberman-2', rom: '/Games/SNES/SB2.sfc', title: 'Super Bomberman 2' }],
    },
  };

  it('maps a device ROM path back to a content id AND its system', async () => {
    const { buildContentResolver } = await import("./arcadeGameSessions.mjs");
    const resolve = buildContentResolver(catalog, { consoles: { snes: { label: 'Super Nintendo', core: 'snes9x.so' } } });
    expect(resolve('/Games/SNES/SB2.sfc')).toEqual({
      contentId: 'arcade:snes/bomberman-2', title: 'Super Bomberman 2',
      console: 'snes', consoleLabel: 'Super Nintendo', core: 'snes9x.so',
    });
  });

  it('separates systems that share a core', async () => {
    // gambatte serves Game Boy AND Game Boy Color; they need different on-screen
    // treatment, so the system must not be inferred from the core.
    const { buildContentResolver } = await import("./arcadeGameSessions.mjs");
    const resolve = buildContentResolver(
      { games: { gb: [{ id: 'a', rom: '/g/a.gb' }], gbc: [{ id: 'b', rom: '/g/b.gbc' }] } },
      { consoles: { gb: { core: 'gambatte.so' }, gbc: { core: 'gambatte.so' } } },
    );
    expect(resolve('/g/a.gb').console).toBe('gb');
    expect(resolve('/g/b.gbc').console).toBe('gbc');
    expect(resolve('/g/a.gb').core).toBe(resolve('/g/b.gbc').core);
  });

  it('returns null for a ROM the catalog does not know', async () => {
    const { buildContentResolver } = await import("./arcadeGameSessions.mjs");
    expect(buildContentResolver(catalog)('/Games/GB/unknown.gb')).toBeNull();
  });

  it('tolerates a missing or empty catalog', async () => {
    const { buildContentResolver } = await import("./arcadeGameSessions.mjs");
    expect(buildContentResolver(null)('/anything')).toBeNull();
    expect(buildContentResolver({ games: {} })('/anything')).toBeNull();
  });

  it('skips catalog entries with no rom path', async () => {
    const { buildContentResolver } = await import("./arcadeGameSessions.mjs");
    const resolve = buildContentResolver({ games: { gb: [{ id: 'x', title: 'X' }] } });
    expect(resolve(undefined)).toBeNull();
  });
});

describe('overlay is a separate declaration from metering', () => {
  const meteredOnly = {
    arcade_session_observation: true,
    content_control: { provider: 'dayside-android', host: '10.20.30.9', port: 8780, auth_ref: 'dayside-android', fallback: { provider: 'adb', host: '10.20.30.9' } },
  };
  const meteredWithOverlay = { ...meteredOnly, arcade_session_overlay: true };

  it('builds trackers without an overlay when no device declares one', () => {
    const r = build({ 'livingroom-tv': meteredOnly }, { daysideHost: 'https://host' });
    expect(r.trackers).toHaveLength(1);
  });

  it('still meters when a host for the film is unknown', () => {
    // No daysideHost means no URL can be built; metering must not depend on it.
    const r = build({ 'livingroom-tv': meteredWithOverlay }, { daysideHost: null });
    expect(r.trackers).toHaveLength(1);
  });

  it('never arms a film whose host is a loopback address: it would load on the device itself', async () => {
    const warn = [];
    const logger = { ...quiet, warn: (event, data) => warn.push([event, data]) };
    const posts = [];
    const recording = {
      get: async () => ({ status: 200, data: { ok: true } }),
      post: async (url, body) => { posts.push([url, body]); return { status: 200, data: { ok: true } }; },
      delete: async () => ({ status: 200, data: { ok: true } }),
    };
    for (const host of ['http://localhost:3111', 'http://127.0.0.1:3111', 'http://[::1]:3111']) {
      posts.length = 0; warn.length = 0;
      const r = build({ 'livingroom-tv': meteredWithOverlay }, { daysideHost: host, logger, httpClient: recording });
      expect(r.trackers).toHaveLength(1); // metering does not depend on the film
      await r.start();
      r.stop();
      expect(posts.filter(([url]) => url.endsWith('/kiosk/overlay'))).toEqual([]);
      expect(warn).toContainEqual(['arcade.overlay.loopback_host', { devices: ['livingroom-tv'], host }]);
    }
  });

  it('recognises loopback addresses and nothing else', () => {
    for (const url of ['http://localhost:3111', 'http://LOCALHOST', 'http://127.0.0.1', 'http://127.1.2.3:80', 'http://[::1]:3111', 'http://0.0.0.0:3111']) {
      expect(isLoopbackUrl(url), url).toBe(true);
    }
    for (const url of ['https://host', 'http://192.0.2.5:3111', 'http://app-container:3111', 'https://app.example.test', '', null, 'not a url']) {
      expect(isLoopbackUrl(url), String(url)).toBe(false);
    }
  });

  it('starts cleanly with an overlay-declared device', async () => {
    const r = build({ 'livingroom-tv': meteredWithOverlay }, { daysideHost: 'https://host' });
    await expect(r.start()).resolves.not.toThrow();
    r.stop();
  });
});

describe('bezel table', () => {
  const CONSOLES = {
    gb: {
      label: 'Game Boy',
      bezel: {
        source: 'gameboy_animated_border',
        screen: [0.2896, 0.1065, 0.4182, 0.6713],
        zones: [{ name: 'bottom', box: [0, 0.7889, 1, 0.2111], toast: [0.525, 0.7889, 0.2188, 0.1111], orientation: 'wide' }],
      },
    },
    nes: {
      label: 'Nintendo',
      bezel: {
        screen: [0.126, 0.0167, 0.7479, 0.9667],
        zones: [{ name: 'right', box: [0.8802, 0, 0.1198, 1], toast: [0.8802, 0.7926, 0.1198, 0.2028], orientation: 'stacked' }],
      },
    },
  };

  it('parses every console that declares geometry', () => {
    const table = buildBezelTable({ consoles: CONSOLES });
    expect([...table.keys()].sort()).toEqual(['gb', 'nes']);
    expect(table.get('gb').zones[0].name).toBe('bottom');
    expect(table.get('nes').zones[0].orientation).toBe('stacked');
  });

  it('skips a console with no bezel without inventing one', () => {
    const table = buildBezelTable({ consoles: { ...CONSOLES, n64: { label: 'Nintendo 64' } } });
    expect(table.has('n64')).toBe(false);
  });

  // Losing the countdown's position must never cost us the meter: one bad
  // measurement is named and dropped, the rest still load.
  it('drops a console whose geometry is wrong and keeps the others', () => {
    const warnings = [];
    const table = buildBezelTable({
      consoles: {
        ...CONSOLES,
        snes: { label: 'Super Nintendo', bezel: { screen: [0.1, 0.1, 0.8, 0.8], zones: [{ name: 'over', box: [0, 0, 1, 1] }] } },
      },
    }, { warn: (event, data) => warnings.push({ event, ...data }) });

    expect(table.has('snes')).toBe(false);
    expect(table.has('gb')).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].event).toBe('arcade.bezel.invalid');
    expect(warnings[0].system).toBe('snes');
  });

  it('is empty, not broken, when nothing declares geometry', () => {
    expect(buildBezelTable(null).size).toBe(0);
    expect(buildBezelTable({ consoles: {} }).size).toBe(0);
  });
});

describe('devices on the Android kiosk app', () => {
  it('skips a dayside-android device with no host instead of failing the whole build', async () => {
    const warn = [];
    const logger = { ...quiet, warn: (event, data) => warn.push([event, data]) };
    let r;
    expect(() => {
      r = build(
        {
          'typo-tv': { arcade_session_observation: true, arcade_session_overlay: true, content_control: { provider: 'dayside-android', auth_ref: 'dayside-android' } },
          'den-tv': metered,
        },
        { daysideHost: 'https://host', logger },
      );
    }).not.toThrow();

    expect(r.trackers).toHaveLength(1);
    expect(warn).toContainEqual(['arcade.kiosk.unconfigured', { deviceId: 'typo-tv', provider: 'dayside-android' }]);
    await expect(r.start()).resolves.not.toThrow();
    r.stop();
  });

  it('arms the countdown through the web overlay and clears it at startup', async () => {
    const posts = [];
    const recording = {
      get: async () => ({ status: 200, data: { ok: true } }),
      post: async (url, body) => { posts.push([url, body]); return { status: 200, data: { ok: true, shown: Boolean(body?.url), kind: body?.url ? 'web' : 'none' } }; },
      delete: async () => ({ status: 200, data: { ok: true } }),
    };
    const r = build(
      {
        'livingroom-tv': { ...metered, arcade_session_overlay: true },
        'den-tv': { ...metered, content_control: { ...metered.content_control, host: '10.20.30.7' }, arcade_session_overlay: true },
      },
      { httpClient: recording, daysideHost: 'https://host' },
    );

    expect(r.trackers).toHaveLength(2);
    // Startup clears any overlay left on a device with no open session.
    await r.start();
    r.stop();
    expect(posts).toContainEqual(['http://10.20.30.9:8780/kiosk/overlay', { url: '' }]);
    expect(posts).toContainEqual(['http://10.20.30.7:8780/kiosk/overlay', { url: '' }]);
  });
});

describe('the arcade\'s own play windows', () => {
  it('are read in the household\'s timezone and do not bind a parent', async () => {
    // Never open: a window on every day that ends as it starts.
    const shut = { ...gamesConfig, arcade_session_policy: { windows: [{ from: '00:00', to: '00:00' }] } };
    const timezoneFor = vi.fn(() => 'Asia/Tokyo');
    const r = build({ tv: metered }, { gamesConfig: shut, timezoneFor, isParent: id => id === 'adult-a' });
    expect((await r.checkEligibility.execute({ userId: 'child-a' })).reasons).toEqual(['outside_play_window']);
    expect((await r.checkEligibility.execute({ userId: 'adult-a' })).allowed).toBe(true);
    expect(timezoneFor).toHaveBeenCalled();
  });
});

describe('launch eligibility asks the grant source for paid time', () => {
  const noTime = { forSession: async () => null, mayStart: async () => ({ allowed: false, reason: 'no_play_time' }) };
  const downAdb = () => { const fail = async () => { throw new Error('unreachable'); }; return { connect: fail, shell: fail, shellArgv: fail, amStart: fail, isProcessRunning: fail }; };
  it('refuses a start on a metered device with enforcement enabled and no paid time', async () => {
    const r = build({ tv: metered }, { gamesConfig: { ...gamesConfig, arcade_sessions: { mode: 'enabled' } }, grants: noTime, createAdbAdapter: downAdb });
    expect(await r.checkEligibility.execute({ deviceId: 'tv' })).toMatchObject({ allowed: false, reasons: ['no_play_time'] });
    expect((await r.checkEligibility.execute({ deviceId: 'office-pc' })).allowed).toBe(true);
  });
  it('does not ask while enforcement is observe-only', async () => {
    const r = build({ tv: metered }, { grants: noTime, createAdbAdapter: downAdb });
    expect((await r.checkEligibility.execute({ deviceId: 'tv' })).allowed).toBe(true);
  });
});

describe('a game sent to a screen', () => {
  const inHouse = async (over, run) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dayside-arcade-payer-'));
    try {
      return await run(build({}, { configService: { ...configService, getHouseholdPath: (relative) => path.join(root, relative), getUserDir: (id) => path.join(root, 'users', id) }, ...over }));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  };
  const at = (seconds) => new Date(Date.parse('2030-01-05T18:00:00.000Z') + seconds * 1000).toISOString();
  const play = (r, seconds, over = {}) => r.recordObservation.execute({
    deviceId: 'office-tv', surface: 'browser-emulator', userId: 'child-a', ...over,
    observation: { state: 'playing', loaded: true, loadId: 'load-1', observedAt: at(seconds), confidenceMs: 0, content: { contentId: 'arcade:gb/sample', title: 'Sample' } },
  });

  it('is charged to the sender, while the screen shows the player', async () => {
    const activityService = { acceptsPublisher: () => true, open: () => ({}), replace: vi.fn(), close() {} };
    const sendFor = vi.fn(() => ({ startedBy: 'adult-a', player: 'child-a' }));
    await inHouse({ sendFor, activityService }, async (r) => {
      const { session } = await play(r, 0);
      expect(session.toSnapshot()).toMatchObject({ userId: 'adult-a', participants: ['child-a'] });
      expect(sendFor).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'office-tv', contentId: 'arcade:gb/sample' }));
      expect(await r.summariseArcadeGameUsage.execute({ since: at(-60), until: at(60) })).toMatchObject({ byUser: [{ key: 'adult-a' }] });
      r.stop();
    });
    const [{ activities }] = activityService.replace.mock.calls.at(-1).slice(2);
    expect(activities[0].audience.people).toEqual([{ id: 'child-a', role: 'player' }]);
  });

  it('is told apart from a launch on the same device: each surface has its own record', async () => {
    await inHouse({ sendFor: () => ({ startedBy: 'adult-a', player: 'child-a' }) }, async (r) => {
      r.recordLaunch({ deviceId: 'office-tv', contentId: 'arcade:gb/sample', startedBy: 'child-b' });
      expect((await play(r, 0, { surface: 'console-emulator', userId: null })).session.toSnapshot()).toMatchObject({ userId: 'child-b', participants: [] });
      r.recordLaunch({ deviceId: 'den-tv', contentId: 'arcade:gb/sample', startedBy: 'child-b' });
      expect((await play(r, 0, { deviceId: 'den-tv' })).session.userId).toBe('adult-a');
      r.stop();
    });
  });

  it('that is closed ends the session and is told on', async () => {
    const onClosed = vi.fn();
    await inHouse({ sendFor: () => ({ startedBy: 'adult-a', player: 'child-a' }), onClosed }, async (r) => {
      await play(r, 0);
      const closed = { sendId: 'send-1', why: 'player' };
      await r.recordObservation.execute({ deviceId: 'office-tv', surface: 'browser-emulator',
        observation: { state: 'paused', loaded: false, loadId: 'load-1', observedAt: at(5), confidenceMs: 0, closed } });
      expect(await r.sessions.findOpenForDevice('office-tv')).toBeNull();
      expect(onClosed).toHaveBeenCalledWith({ deviceId: 'office-tv', ...closed });
      r.stop();
    });
  });

  it('has no limit when a parent sent it, whatever their profile says, and a child\'s time is counted', async () => {
    for (const [sender, limited] of [['adult-a', false], ['child-b', true]]) {
      const events = [];
      await inHouse({
        gamesConfig: { ...gamesConfig, arcade_sessions: { mode: 'enabled' } }, eventBus: { broadcast: (_topic, payload) => events.push(payload) },
        sendFor: () => ({ startedBy: sender, player: 'child-a' }), profileFor: async () => null, isParent: (id) => id === 'adult-a',
      }, async (r) => {
        await r.grantArcadeGameTime.execute({ userId: sender, minutes: 1 });
        for (const seconds of [0, 20, 40]) await play(r, seconds);
        r.stop();
      });
      expect([sender, events.some((payload) => Number.isFinite(payload.remainingMs))]).toEqual([sender, limited]);
    }
  });
});

describe('a screen with a game waiting on its card', () => {
  const root = () => fs.mkdtempSync(path.join(os.tmpdir(), 'arcade-open-'));
  const game = { contentId: 'arcade:gb/sample-game', title: 'Sample Game' };
  let dir;
  let house;
  beforeEach(() => {
    vi.useFakeTimers();
    dir = root();
    const bus = new WebSocketEventBus({ logger: quiet });
    const topic = 'device-state:den-tv';
    const liveness = new DeviceLivenessService({
      logger: quiet,
      scheduler: { after: (ms, task) => { const t = setTimeout(task, ms); return () => clearTimeout(t); } },
      presenceGateway: {
        subscribeDeviceStates: (listener) => bus.subscribe(topic, (payload) => listener({ ...payload, topic })),
        publishDeviceState: (state) => bus.broadcast(topic, state),
      },
    });
    liveness.start();
    const devices = new DeviceSessionApiService({ sessionControl: { getSnapshot: (id) => liveness.getLastSnapshot(id) }, logger: quiet });
    const tracking = build({}, { eventBus: bus, configService: { ...configService, getHouseholdPath: (rel) => path.join(dir, rel) } });
    house = {
      tracking,
      busy: () => devices.busyWith('den-tv'),
      heard: () => { const last = liveness.getLastSnapshot('den-tv'); return { online: last.online, state: last.snapshot.state }; },
      report: (over = {}) => tracking.recordObservation.execute({ deviceId: 'den-tv', surface: 'browser-emulator', observation: {
        state: 'paused', loaded: true, opened: true, loadId: 'load-1', observedAt: new Date().toISOString(), content: game, ...over,
      } }),
      // What the screen's own page sends every five seconds.
      idleBeat: () => bus.broadcast(topic, { deviceId: 'den-tv', reason: 'heartbeat', snapshot: { sessionId: 'screen', state: 'idle', currentItem: null, meta: {} } }),
      stop: () => { tracking.stop(); liveness.stop(); },
    };
  });
  afterEach(() => { house.stop(); vi.useRealTimers(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('is busy with that game for as long as the card is up, and nothing is billed', async () => {
    await house.report({ opened: false });
    expect(house.busy()).toBeNull();
    for (let i = 0; i < 12; i += 1) {
      const result = await house.report();
      expect(result).toMatchObject({ session: null, started: false });
      vi.advanceTimersByTime(5000); house.idleBeat();
      vi.advanceTimersByTime(5000); house.idleBeat();
      expect(house.busy()).toEqual({ title: 'Sample Game', contentId: 'arcade:gb/sample-game', state: 'paused' });
    }
    expect(await house.tracking.sessions.listOpen()).toEqual([]);
    await house.report({ loaded: false });
    expect(house.busy()).toBeNull();
  });

  it('is free again when the page is reloaded without closing the game', async () => {
    await house.report();
    vi.advanceTimersByTime(14_000); house.idleBeat();
    expect(house.busy()).not.toBeNull();
    vi.advanceTimersByTime(1_000); house.idleBeat();
    expect(house.busy()).toBeNull();
  });

  it('is free again when the page is gone for good, and when it comes back late', async () => {
    await house.report();
    vi.advanceTimersByTime(44_999);
    expect(house.busy()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(house.busy()).toBeNull();
    // The offline notice repeats the last snapshot; it must not hold back a screen that is there again.
    house.idleBeat();
    expect(house.heard()).toEqual({ online: true, state: 'idle' });
    await house.report();
    vi.advanceTimersByTime(30_000); // past the "not heard lately" notice, which repeats it too
    house.idleBeat();
    expect(house.heard()).toEqual({ online: true, state: 'idle' });
  });

  it('is busy again when it lost its connection with the card up and came back', async () => {
    await house.report();
    vi.advanceTimersByTime(60_000);
    expect(house.busy()).toBeNull();
    await house.report();
    expect(house.busy()).toMatchObject({ contentId: 'arcade:gb/sample-game' });
  });
});
