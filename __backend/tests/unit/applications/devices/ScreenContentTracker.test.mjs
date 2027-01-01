// __backend/tests/unit/applications/devices/ScreenContentTracker.test.mjs
import { ScreenContentTracker } from '#apps/devices/services/ScreenContentTracker.mjs';

function fakeClock(start = 1000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

/**
 * The tracker takes its feed from a PRESENCE GATEWAY, not from a raw event bus.
 *
 * That is the whole shape of this class now: the gateway owns which messages
 * are `screen.presence` at all, and the tracker only decides what a presence
 * means. An earlier version subscribed to `eventBus.onClientMessage` and
 * filtered on `type` itself; this suite tested that version long after it was
 * gone, so every case here failed on the constructor guard.
 */
function fakeGateway() {
  const gateway = {
    handler: null,
    subscribeScreenPresence(fn) { gateway.handler = fn; },
  };
  return gateway;
}

const silent = { info() {}, warn() {}, error() {}, debug() {} };

const build = (over = {}) => new ScreenContentTracker({
  presenceGateway: fakeGateway(), clock: fakeClock(), logger: silent, ...over,
});

describe('a screen that went quiet', () => {
  const connected = () => {
    const clock = fakeClock();
    let gone;
    const tracker = build({ clock, presenceGateway: { ...fakeGateway(), subscribeScreenDisconnections(fn) { gone = fn; } } });
    tracker.start();
    return { tracker, clock, drop: id => gone(id), say: (scene, clientId = 'one') =>
      tracker.record({ clientId, deviceId: 'tv', active: scene.kind !== 'home', playing: false, scene }) };
  };

  it.each([
    ['home', { kind: 'home', ready: true }, true],
    ['art nobody chose', { kind: 'art', ready: true }, true],
    ['chosen art', { kind: 'art', ref: 'art:quiet', ready: true }, false],
    ['a film', { kind: 'media', ready: true }, false],
  ])('was last idle or not: %s', (_what, scene, idle) => {
    const { tracker, clock, say } = connected();
    expect(tracker.lastSaidIdle('tv')).toBe(false);
    say(scene);
    clock.advance(600_000);
    expect(tracker.lastSaidIdle('tv')).toBe(idle);
    expect(tracker.current('tv')).toBeNull();
  });

  it('is not known to be idle once its socket is gone, and only its own socket counts', () => {
    const { tracker, drop, say } = connected();
    say({ kind: 'home', ready: true });
    say({ kind: 'home', ready: true }, 'two');
    drop('one');
    expect(tracker.lastSaidIdle('tv')).toBe(true);
    drop('two');
    expect(tracker.lastSaidIdle('tv')).toBe(false);
  });

  it('keeps its owner when a page says the same again on a new socket', () => {
    const { tracker, say, drop } = connected();
    say({ kind: 'media', ref: 'film', ready: true });
    const before = tracker.ownerGeneration('tv');
    say({ kind: 'media', ref: 'film', ready: true }, 'two');
    drop('one');
    expect(tracker.ownerGeneration('tv')).toBe(before);
    say({ kind: 'home', ready: true }, 'two');
    drop('two');
    say({ kind: 'home', ready: true }, 'three');
    expect(tracker.ownerGeneration('tv')).toBe(before);
  });
});

describe('ScreenContentTracker', () => {
  it('requires a presence gateway — a tracker with no feed would report silence as calm', () => {
    expect(() => new ScreenContentTracker({ clock: fakeClock(), logger: silent }))
      .toThrow(/requires presenceGateway/);
  });

  it('reports not-playing for an unknown device', () => {
    expect(build().isPlaying('livingroom-tv')).toBe(false);
  });

  it('reports playing after a playing:true presence message', () => {
    const tracker = build();
    tracker.record({ deviceId: 'livingroom-tv', active: true, playing: true });
    expect(tracker.isPlaying('livingroom-tv')).toBe(true);
  });

  it('reports not-playing when the latest message has playing:false (art/screensaver)', () => {
    const tracker = build();
    tracker.record({ deviceId: 'livingroom-tv', active: true, playing: false });
    expect(tracker.isPlaying('livingroom-tv')).toBe(false);
  });

  it('treats a stale heartbeat (older than TTL) as not-playing', () => {
    const clock = fakeClock();
    const tracker = build({ clock, ttlMs: 15000 });
    tracker.record({ deviceId: 'livingroom-tv', playing: true });
    clock.advance(15001);
    expect(tracker.isPlaying('livingroom-tv')).toBe(false);
  });

  it('holds a heartbeat that is exactly at the TTL — the edge belongs to the live side', () => {
    const clock = fakeClock();
    const tracker = build({ clock, ttlMs: 15000 });
    tracker.record({ deviceId: 'livingroom-tv', playing: true });
    clock.advance(15000);
    expect(tracker.isPlaying('livingroom-tv')).toBe(true);
  });

  it('ignores a message with no deviceId — there is nothing to file it under', () => {
    const tracker = build();
    tracker.record({ playing: true });
    tracker.record(null);
    expect(tracker.isPlaying(undefined)).toBe(false);
  });

  it('start() subscribes to the gateway, and what arrives there is what it tracks', () => {
    const presenceGateway = fakeGateway();
    const tracker = new ScreenContentTracker({ presenceGateway, clock: fakeClock(), logger: silent });
    tracker.start();
    presenceGateway.handler({ deviceId: 'd', playing: true });
    expect(tracker.isPlaying('d')).toBe(true);
  });
});

it('expires a paused occupied scene without calling it home', () => {
  const clock = fakeClock(); const tracker = build({clock});
  const scene = {kind:'media',ready:true,paused:true};
  tracker.record({deviceId:'tv',active:true,playing:false,scene});
  expect(tracker.current('tv')).toMatchObject({scene,active:true,playing:false});
  clock.advance(15001);
  expect(tracker.current('tv')).toBeNull();
});

it('clears only the disconnected client’s presence', () => {
  let onDisconnect;
  const presenceGateway = fakeGateway();
  presenceGateway.subscribeScreenDisconnections = fn => {onDisconnect=fn;};
  const tracker = build({presenceGateway}); tracker.start();
  presenceGateway.handler({clientId:'a',deviceId:'tv',active:true,playing:false});
  presenceGateway.handler({clientId:'b',deviceId:'other',active:true,playing:true});
  onDisconnect('a');
  expect(tracker.current('tv')).toBeNull();
  expect(tracker.current('other')).toMatchObject({active:true,playing:true,scene:null});
});

it('remembers intervening owners while allowing home and boot screensaver', () => {
  const clock = fakeClock(); const tracker = build({clock});
  const record = scene => tracker.record({deviceId:'tv',active:true,playing:false,scene});
  record({kind:'home',ready:true}); record({kind:'art',ready:true});
  expect(tracker.ownerGeneration('tv')).toBe(0);
  record({kind:'media',ready:true});
  record({kind:'media',ready:true,paused:true});
  record({kind:'home',ready:true});
  expect(tracker.ownerGeneration('tv')).toBe(1);
  clock.advance(15001);
  expect(tracker.current('tv')).toBeNull();
  expect(tracker.ownerGeneration('tv')).toBe(1);
  record({kind:'art',ref:'art:manual',ready:true});
  expect(tracker.ownerGeneration('tv')).toBe(2);
});

it('records a replacement of an active scene with the same reference', () => {
  const tracker=build();
  tracker.record({deviceId:'tv',active:true,scene:{kind:'active',ref:'art:quiet',visitId:'one',ready:true}});
  const before=tracker.ownerGeneration('tv');
  tracker.record({deviceId:'tv',active:true,scene:{kind:'active',ref:'art:quiet',visitId:'two',ready:true}});
  expect(tracker.ownerGeneration('tv')).toBeGreaterThan(before);
});
