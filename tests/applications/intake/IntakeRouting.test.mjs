import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RouteNewIntakeSession } from "../../../__app_modules/media/media-library/server/application/intake/usecases/RouteNewIntakeSession.mjs";
import { MoveIntakeSession } from "../../../__app_modules/media/media-library/server/application/intake/usecases/MoveIntakeSession.mjs";
import { StopIntakeSession } from "../../../__app_modules/media/media-library/server/application/intake/usecases/StopIntakeSession.mjs";
import { IntakeRouteTable } from "../../../__app_modules/media/media-library/server/application/intake/IntakeRouteTable.mjs";
import { IntakeSessionRegistry } from "../../../__app_modules/media/media-library/server/application/intake/IntakeSessionRegistry.mjs";
import { IntakeContainer } from "../../../__app_modules/media/media-library/server/application/intake/IntakeContainer.mjs";
import { routeFor } from "../../../__app_modules/media/media-library/server/application/intake/intakeRouting.mjs";
import { stopIfShowing } from "../../../__app_modules/media/media-library/server/application/intake/usecases/stopIfShowing.mjs";
import { isIntakeScreenLoader } from "../../../__app_modules/media/media-library/server/application/intake/ports/IIntakeScreenLoader.mjs";
import { FakeAudioIntakeGateway } from "../../../__app_modules/media/media-library/server/application/intake/test/FakeAudioIntakeGateway.mjs";
import { ValidationError, EntityNotFoundError } from '#domains/core/errors/index.mjs';

const CONFIG = { sources: { 'kc-s24': { default_screen: 'office-tv' } } };
const makeLogger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function makeScreens({ known = ['office-tv', 'living-room'], loadResult = { ok: true } } = {}) {
  const showing = new Map();
  return {
    showing: vi.fn((screen) => showing.get(screen) ?? null),
    setShowing: (screen, id) => showing.set(screen, id),
    hasScreen: vi.fn((screen) => known.includes(screen)),
    load: vi.fn(async (screen, contentId) => {
      if (loadResult instanceof Error) throw loadResult;
      if (loadResult.ok) showing.set(screen, contentId);
      return loadResult;
    }),
    stop: vi.fn(async (screen) => { showing.delete(screen); return { ok: true }; }),
  };
}

const ev = (type, transport = 'playing', sourceId = 'kc-s24') => ({
  topic: 'intake:session',
  type: `intake.session.${type}`,
  data: type === 'ended' ? { sourceId } : { sourceId, transport },
});

describe('routeFor (media/intake.yml)', () => {
  it('reads default_screen', () => expect(routeFor(CONFIG, 'kc-s24')).toEqual({ screen: 'office-tv' }));
  it('no file → no-config', () => expect(routeFor(null, 'kc-s24')).toEqual({ screen: null, reason: 'no-config' }));
  it('no entry', () => expect(routeFor(CONFIG, 'pixel').reason).toBe('source-not-configured'));
  it('auto_route: false', () => expect(routeFor({ sources: { a: { default_screen: 'x', auto_route: false } } }, 'a').reason).toBe('auto-route-off'));
  it('no default_screen', () => expect(routeFor({ sources: { a: {} } }, 'a').reason).toBe('no-default-screen'));
});

describe('RouteNewIntakeSession', () => {
  let screens, routes, logger, armed, route;
  beforeEach(() => {
    screens = makeScreens();
    routes = new IntakeRouteTable();
    logger = makeLogger();
    armed = true;
    route = new RouteNewIntakeSession({ screens, routes, getConfig: () => CONFIG, isArmed: () => armed, logger });
  });

  it('a session that starts playing loads on its default screen, once', async () => {
    expect(await route.handle(ev('started'))).toBe('loaded');
    expect(screens.load).toHaveBeenCalledWith('office-tv', 'intake:kc-s24');
    expect(routes.screenOf('kc-s24')).toBe('office-tv');
    expect(logger.info).toHaveBeenCalledWith('intake.route.loaded', { sourceId: 'kc-s24', screen: 'office-tv' });
    await route.handle(ev('progressed'));
    await route.handle(ev('changed'));
    expect(screens.load).toHaveBeenCalledTimes(1);
  });

  it('a session present before the first read is never routed (boot)', async () => {
    armed = false;
    expect(await route.handle(ev('started'))).toBe('skipped');
    expect(logger.info).toHaveBeenCalledWith('intake.route.skipped', { sourceId: 'kc-s24', reason: 'present-at-boot' });
    armed = true;
    await route.handle(ev('changed'));
    expect(screens.load).not.toHaveBeenCalled();
    // until it ends: the next session routes
    await route.handle(ev('ended'));
    expect(await route.handle(ev('started'))).toBe('loaded');
  });

  it('a session that starts paused routes on its first playing', async () => {
    expect(await route.handle(ev('started', 'paused'))).toBeNull();
    expect(screens.load).not.toHaveBeenCalled();
    expect(await route.handle(ev('changed', 'playing'))).toBe('loaded');
    expect(screens.load).toHaveBeenCalledTimes(1);
  });

  it('ended resets: the next session routes again', async () => {
    await route.handle(ev('started'));
    await route.handle(ev('ended'));
    expect(routes.screenOf('kc-s24')).toBeNull();
    await route.handle(ev('started'));
    expect(screens.load).toHaveBeenCalledTimes(2);
  });

  it('no config entry → skipped with a reason, once per session', async () => {
    expect(await route.handle(ev('started', 'playing', 'pixel'))).toBe('skipped');
    await route.handle(ev('changed', 'playing', 'pixel'));
    expect(logger.info.mock.calls.filter(([e]) => e === 'intake.route.skipped')).toEqual([
      ['intake.route.skipped', { sourceId: 'pixel', reason: 'source-not-configured' }],
    ]);
    expect(screens.load).not.toHaveBeenCalled();
  });

  it('a config read that throws counts as no config', async () => {
    route = new RouteNewIntakeSession({ screens, routes, getConfig: () => { throw new Error('x'); }, logger });
    expect(await route.handle(ev('started'))).toBe('skipped');
  });

  it('an unknown default screen is skipped (warn)', async () => {
    route = new RouteNewIntakeSession({ screens, routes, getConfig: () => ({ sources: { 'kc-s24': { default_screen: 'garage' } } }), logger });
    expect(await route.handle(ev('started'))).toBe('skipped');
    expect(logger.warn).toHaveBeenCalledWith('intake.route.skipped', expect.objectContaining({ reason: 'unknown-screen', screen: 'garage' }));
  });

  it('a refused load is logged, not thrown, and not retried this session', async () => {
    screens = makeScreens({ loadResult: { ok: false, error: 'Device not found' } });
    route = new RouteNewIntakeSession({ screens, routes, getConfig: () => CONFIG, logger });
    expect(await route.handle(ev('started'))).toBe('failed');
    expect(logger.warn).toHaveBeenCalledWith('intake.route.failed', { sourceId: 'kc-s24', screen: 'office-tv', error: 'Device not found' });
    await route.handle(ev('changed'));
    expect(screens.load).toHaveBeenCalledTimes(1);
    expect(routes.screenOf('kc-s24')).toBeNull();
  });

  it('a load that throws is logged as failed', async () => {
    screens = makeScreens({ loadResult: new Error('boom') });
    route = new RouteNewIntakeSession({ screens, routes, getConfig: () => CONFIG, logger });
    expect(await route.handle(ev('started'))).toBe('failed');
    expect(logger.warn).toHaveBeenCalledWith('intake.route.failed', expect.objectContaining({ error: 'boom' }));
  });

  it('ignores events without a source id', async () => {
    expect(await route.handle({ type: 'intake.session.started', data: {} })).toBeNull();
    expect(await route.handle(null)).toBeNull();
  });
});

describe('auto-route overtaken by a hand Move/Stop while the screen wakes', () => {
  let screens, routes, registry, logger, route, releases;
  const release = () => releases.shift()?.();
  beforeEach(() => {
    releases = [];
    screens = makeScreens();
    // The default screen's load hangs until release() (a TV waking).
    const realLoad = screens.load.getMockImplementation();
    screens.load.mockImplementation((screen, contentId) => (screen === 'office-tv'
      ? new Promise((resolve) => { releases.push(() => resolve(realLoad(screen, contentId))); })
      : realLoad(screen, contentId)));
    routes = new IntakeRouteTable();
    registry = { get: () => ({}) };
    logger = makeLogger();
    route = new RouteNewIntakeSession({ screens, routes, getConfig: () => CONFIG, logger });
  });

  it('Move during the load: the move wins, the default screen is stopped again', async () => {
    const routing = route.handle(ev('started'));
    const move = new MoveIntakeSession({ registry, screens, routes, getConfig: () => CONFIG, logger });
    expect(await move.execute('kc-s24', 'living-room')).toEqual({ ok: true, screen: 'living-room', previous: null });
    release();
    expect(await routing).toBe('superseded');
    expect(routes.screenOf('kc-s24')).toBe('living-room');
    expect(screens.stop).toHaveBeenCalledWith('office-tv');
    expect(screens.stop).not.toHaveBeenCalledWith('living-room');
    expect(logger.info).toHaveBeenCalledWith('intake.route.superseded', expect.objectContaining({ sourceId: 'kc-s24', screen: 'office-tv', current: 'living-room' }));
  });

  it('Move to the default screen during the load: nothing is stopped', async () => {
    const routing = route.handle(ev('started'));
    const move = new MoveIntakeSession({ registry, screens, routes, getConfig: () => CONFIG, logger });
    const moving = move.execute('kc-s24', 'office-tv');
    release();
    release();
    await moving;
    expect(await routing).toBe('superseded');
    expect(routes.screenOf('kc-s24')).toBe('office-tv');
    expect(screens.stop).not.toHaveBeenCalled();
  });

  it('Stop during the load: the phone does not reappear on the default screen', async () => {
    const routing = route.handle(ev('started'));
    const send = { execute: vi.fn(async () => ({ ok: true })) };
    const stop = new StopIntakeSession({ registry, screens, routes, sendIntakeCommand: send, getConfig: () => CONFIG, logger });
    expect(await stop.execute('kc-s24')).toEqual({ ok: true, paused: true, screen: null });
    release();
    expect(await routing).toBe('superseded');
    expect(routes.screenOf('kc-s24')).toBeNull();
    expect(screens.stop).toHaveBeenCalledWith('office-tv');
  });

  it('without a hand move the landed load is recorded', async () => {
    const routing = route.handle(ev('started'));
    release();
    expect(await routing).toBe('loaded');
    expect(routes.screenOf('kc-s24')).toBe('office-tv');
  });
});

describe('stopIfShowing', () => {
  const logger = makeLogger();
  it('an unknown-state screen is stopped only when this process routed there', async () => {
    const screens = makeScreens();
    expect(await stopIfShowing(screens, 'office-tv', 'intake:kc-s24', logger, 'kc-s24')).toBe(false);
    expect(screens.stop).not.toHaveBeenCalled();
    expect(await stopIfShowing(screens, 'office-tv', 'intake:kc-s24', logger, 'kc-s24', { routed: true })).toBe(true);
    expect(screens.stop).toHaveBeenCalledWith('office-tv');
  });
  it('a screen showing this phone is stopped even if never routed', async () => {
    const screens = makeScreens();
    screens.setShowing('office-tv', 'intake:kc-s24');
    expect(await stopIfShowing(screens, 'office-tv', 'intake:kc-s24', logger, 'kc-s24')).toBe(true);
  });
  it('a screen showing other content is left alone even if routed', async () => {
    const screens = makeScreens();
    screens.setShowing('office-tv', 'plex:1');
    expect(await stopIfShowing(screens, 'office-tv', 'intake:kc-s24', logger, 'kc-s24', { routed: true })).toBe(false);
  });
});

describe('MoveIntakeSession', () => {
  let screens, routes, registry, logger, move;
  beforeEach(() => {
    screens = makeScreens();
    routes = new IntakeRouteTable();
    registry = { get: vi.fn((id) => (id === 'kc-s24' ? {} : null)) };
    logger = makeLogger();
    move = new MoveIntakeSession({ registry, screens, routes, getConfig: () => CONFIG, logger });
  });

  it('loads the new screen, stops the old one, remembers the new one', async () => {
    routes.setScreen('kc-s24', 'office-tv');
    screens.setShowing('office-tv', 'intake:kc-s24');
    expect(await move.execute('kc-s24', 'living-room')).toEqual({ ok: true, screen: 'living-room', previous: 'office-tv' });
    expect(screens.load).toHaveBeenCalledWith('living-room', 'intake:kc-s24');
    expect(screens.stop).toHaveBeenCalledWith('office-tv');
    expect(routes.screenOf('kc-s24')).toBe('living-room');
    expect(routes.isSettled('kc-s24')).toBe(true);
    expect(logger.info).toHaveBeenCalledWith('intake.move', expect.objectContaining({ sourceId: 'kc-s24', screen: 'living-room', previous: 'office-tv', stoppedPrevious: true }));
  });

  it('leaves the old screen alone when it shows something else now', async () => {
    routes.setScreen('kc-s24', 'office-tv');
    screens.setShowing('office-tv', 'plex:123');
    await move.execute('kc-s24', 'living-room');
    expect(screens.stop).not.toHaveBeenCalled();
  });

  it('with nothing routed, stops the default screen only if it shows this phone', async () => {
    screens.setShowing('office-tv', 'intake:kc-s24');
    expect((await move.execute('kc-s24', 'living-room')).previous).toBe('office-tv');
    expect(screens.stop).toHaveBeenCalledWith('office-tv');
  });

  it('with nothing routed and the default screen idle, stops nothing', async () => {
    expect((await move.execute('kc-s24', 'living-room')).previous).toBeNull();
    expect(screens.stop).not.toHaveBeenCalled();
  });

  it('moving to the same screen reloads and stops nothing', async () => {
    routes.setScreen('kc-s24', 'office-tv');
    await move.execute('kc-s24', 'office-tv');
    expect(screens.stop).not.toHaveBeenCalled();
  });

  it('a missing or unknown screen is a ValidationError', async () => {
    await expect(move.execute('kc-s24', '')).rejects.toBeInstanceOf(ValidationError);
    await expect(move.execute('kc-s24', undefined)).rejects.toBeInstanceOf(ValidationError);
    await expect(move.execute('kc-s24', 'garage')).rejects.toBeInstanceOf(ValidationError);
    expect(screens.load).not.toHaveBeenCalled();
  });

  it('an unknown session is EntityNotFoundError', async () => {
    await expect(move.execute('pixel', 'office-tv')).rejects.toBeInstanceOf(EntityNotFoundError);
  });

  it('a refused load keeps the old route and stops nothing', async () => {
    screens = makeScreens({ loadResult: { ok: false, error: 'offline' } });
    move = new MoveIntakeSession({ registry, screens, routes, logger });
    routes.setScreen('kc-s24', 'office-tv');
    expect(await move.execute('kc-s24', 'living-room')).toEqual({ ok: false, screen: 'living-room', previous: 'office-tv', error: 'offline' });
    expect(screens.stop).not.toHaveBeenCalled();
    expect(routes.screenOf('kc-s24')).toBe('office-tv');
  });

  it('a failed stop of the old screen is logged; the move still lands', async () => {
    routes.setScreen('kc-s24', 'office-tv');
    screens.stop.mockRejectedValueOnce(new Error('offline'));
    expect((await move.execute('kc-s24', 'living-room')).ok).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith('intake.screen.stop_failed', expect.objectContaining({ screen: 'office-tv' }));
  });
});

describe('StopIntakeSession', () => {
  let screens, routes, registry, logger, send, stop;
  beforeEach(() => {
    screens = makeScreens();
    routes = new IntakeRouteTable();
    registry = { get: vi.fn((id) => (id === 'kc-s24' ? {} : null)) };
    logger = makeLogger();
    send = { execute: vi.fn(async () => ({ ok: true })) };
    stop = new StopIntakeSession({ registry, screens, routes, sendIntakeCommand: send, getConfig: () => CONFIG, logger });
  });

  it('pauses the phone and stops its screen', async () => {
    routes.setScreen('kc-s24', 'office-tv');
    expect(await stop.execute('kc-s24')).toEqual({ ok: true, paused: true, screen: 'office-tv' });
    expect(send.execute).toHaveBeenCalledWith('kc-s24', 'pause');
    expect(screens.stop).toHaveBeenCalledWith('office-tv');
    expect(routes.screenOf('kc-s24')).toBeNull();
    expect(routes.isSettled('kc-s24')).toBe(true);
    expect(logger.info).toHaveBeenCalledWith('intake.stop', { sourceId: 'kc-s24', screen: 'office-tv', paused: true, stoppedScreen: true });
  });

  it('a refused pause still stops the screen', async () => {
    routes.setScreen('kc-s24', 'office-tv');
    send.execute.mockRejectedValueOnce(new Error('refused'));
    expect(await stop.execute('kc-s24')).toEqual({ ok: true, paused: false, screen: 'office-tv' });
    expect(screens.stop).toHaveBeenCalledWith('office-tv');
    expect(logger.warn).toHaveBeenCalledWith('intake.stop.pause_failed', expect.objectContaining({ error: 'refused' }));
  });

  it('with nothing routed, stops the default screen only when it shows this phone', async () => {
    expect((await stop.execute('kc-s24')).screen).toBeNull();
    expect(screens.stop).not.toHaveBeenCalled();
    screens.setShowing('office-tv', 'intake:kc-s24');
    expect((await stop.execute('kc-s24')).screen).toBe('office-tv');
    expect(screens.stop).toHaveBeenCalledWith('office-tv');
  });

  it('an unknown session is EntityNotFoundError and pauses nothing', async () => {
    await expect(stop.execute('pixel')).rejects.toBeInstanceOf(EntityNotFoundError);
    expect(send.execute).not.toHaveBeenCalled();
  });
});

describe('IntakeContainer routing (real observer)', () => {
  const playing = (status = 'playing') => ({
    id: 'kc-s24', name: 'KC S24', connected: true,
    observation: { status, positionMs: 0, sampledAt: 1000, track: { title: 'Song', artist: 'A', album: 'B', durationMs: 1000 } },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  let gateway, published, screens, deps;
  beforeEach(() => {
    gateway = new FakeAudioIntakeGateway();
    published = [];
    screens = makeScreens();
    deps = {
      gateway,
      eventPublisher: { publish: (e) => published.push(e) },
      scheduler: { wait: () => new Promise(() => {}) },
      logger: makeLogger(),
      clock: () => 1000,
      screens,
      getRoutingConfig: () => CONFIG,
    };
  });

  it('the screens port is checked', () => {
    expect(isIntakeScreenLoader(screens)).toBe(true);
    expect(() => new IntakeContainer({ ...deps, screens: {} })).toThrow(/IIntakeScreenLoader/);
  });

  it('without screens there is no routing and move/stop are null', () => {
    const c = new IntakeContainer({ ...deps, screens: null });
    expect(c.routeNewIntakeSession).toBeNull();
    expect(c.moveIntakeSession).toBeNull();
    expect(c.stopIntakeSession).toBeNull();
  });

  it('a phone already playing at the first read is not routed; one that starts later is', async () => {
    const c = new IntakeContainer(deps);
    gateway.setSources([playing()]);
    await c.observer.tick();
    await settle();
    expect(published.map((e) => e.type)).toEqual(['intake.session.started']);
    expect(screens.load).not.toHaveBeenCalled();

    gateway.setSources([]);
    await c.observer.tick();
    gateway.setSources([playing()]);
    await c.observer.tick();
    await settle();
    expect(screens.load).toHaveBeenCalledWith('office-tv', 'intake:kc-s24');
    expect(c.routes.screenOf('kc-s24')).toBe('office-tv');
    expect(c.moveIntakeSession).toBe(c.moveIntakeSession);
  });

  it('sessions that come back after a hub outage are not routed', async () => {
    const c = new IntakeContainer(deps);
    gateway.setSources([]);
    await c.observer.tick();
    expect(c.observer.hasObserved).toBe(true);
    gateway.setError(new Error('down'));
    await c.observer.tick(); await c.observer.tick(); await c.observer.tick();
    expect(c.observer.hasObserved).toBe(false);
    gateway.setError(null);
    gateway.setSources([playing()]);
    await c.observer.tick();
    await settle();
    expect(screens.load).not.toHaveBeenCalled();
  });

  it('a bus publish that throws still routes', async () => {
    const c = new IntakeContainer({ ...deps, eventPublisher: { publish: () => { throw new Error('bus'); } } });
    gateway.setSources([]);
    await c.observer.tick();
    gateway.setSources([playing()]);
    await c.observer.tick();
    await settle();
    expect(screens.load).toHaveBeenCalledTimes(1);
  });
});
