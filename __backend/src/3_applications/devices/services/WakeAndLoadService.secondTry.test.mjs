/**
 * A screen that did not come on is tried once more, 45 seconds later. What came to it in between is never replaced:
 * neither a newer send nor something started on the screen itself. The sender is told.
 */
import { describe, it, expect, vi } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const GAME = { contentId: 'retroarch:gb/sample-game', opensAs: 'app:game/gb/sample-game', title: 'Sample Game', catalogSystem: 'gameboy', systemLabel: 'Game Boy',
  library: { system: 'gb', gameId: 'sample-game' }, reportsAs: ['arcade:gb/sample-game'] };
const WORDS = { transport: ['play'], queue: [], config: [], input: [], load: ['play-now', 'display'], reading: [], games: ['gb:web'] };
const showing = (contentId, { state = 'playing', sessionId = 's1', queueRevision = 1, ...meta } = {}) => ({
  sessionId, state, currentItem: { contentId, format: 'video' }, meta: { ownerId: 'tv', playbackOwner: { ownerInstanceId: 'p', playbackRevision: 1, queueRevision }, ...meta } });

const FILM = { play: 'plex:1' };
const SENDS = [['a film', FILM], ['a game', { display: GAME.contentId, player: 'child-a' }]];

function build({ before = null } = {}) {
  let on = false; let now = before; const later = []; let ids = 0;
  const runtime = testApplicationRuntime();
  const device = { name: 'Den TV', notifyService: 'phone', hasCapability: (name) => name === 'deviceControl', defaultVolume: null,
    powerOn: vi.fn(async () => (on ? { ok: true, verified: true } : { ok: false, verifyFailed: true })),
    prepareForContent: vi.fn().mockResolvedValue({ ok: true }), loadContent: vi.fn().mockResolvedValue({ ok: true }) };
  const gateway = { publishProgress: vi.fn(), screenSubscriberCount: () => 1, buildCommand: vi.fn((x) => x), publishScreenCommand: vi.fn(),
    awaitCommandAck: vi.fn().mockResolvedValue({ ok: true }), canObserveDeviceState: () => true, subscribeDeviceState: () => () => {} };
  const games = { describe: vi.fn(async (id) => (id === GAME.contentId ? GAME : null)), admit: vi.fn(async () => ({ ok: true, player: 'child-a' })), release: vi.fn() };
  const sendPush = vi.fn().mockResolvedValue({});
  const svc = new WakeAndLoadService({ ...runtime, createDispatchId: () => `made-${++ids}`,
    scheduler: { ...runtime.scheduler, wait: async () => {}, withDeadline: (work) => work,
      after: (ms, task) => { const row = { ms, task }; later.push(row); return () => { later.splice(later.indexOf(row), 1); }; } },
    contentRequiresCamera: () => false, games, sendPush, deviceService: { get: () => device },
    deviceLivenessService: { getLastSnapshot: () => now && { online: true, snapshot: now } },
    readinessPolicy: { isReady: async () => ({ ready: on }) }, screenGateway: gateway,
    commandHandlerLivenessService: { isFresh: () => true, capabilitiesOf: () => WORDS, lastGameWordsOf: () => null },
    logger: { debug() {}, info() {}, warn() {}, error() {} } });
  return { svc, device, gateway, games, sendPush,
    comesOn: () => { on = true; }, shows: (snapshot) => { now = snapshot; },
    sent: () => gateway.publishScreenCommand.mock.calls.length + device.loadContent.mock.calls.length,
    failures: (id) => gateway.publishProgress.mock.calls.map(([event]) => event).filter((e) => e.dispatchId === id && e.step === 'load' && e.status === 'failed'),
    secondTry: () => Promise.all(later.splice(0).filter((row) => row.ms === 45_000).map((row) => row.task())) };
}
const send = (built, query, dispatchId, senderId = 'adult-a') => built.svc.execute('tv', { ...query }, { dispatchId, senderId });
const words = 'Something else was started on this screen, so this was not sent again';

describe.each(SENDS)('the second try of %s', (_name, query) => {
  it('goes ahead when nothing came between', async () => {
    const built = build();
    await send(built, query, 'd-1');
    expect(built.sent()).toBe(0);
    built.comesOn();
    await built.secondTry();
    expect(built.sent()).toBeGreaterThan(0);
  });

  it('gives up for what was started on the screen by hand, and says so', async () => {
    const built = build();
    await send(built, query, 'd-1');
    built.comesOn(); built.shows(showing('plex:77', { state: 'paused' }));
    built.device.powerOn.mockClear();
    await built.secondTry();
    expect(built.sent()).toBe(0);
    expect(built.device.powerOn).not.toHaveBeenCalled();
    expect(built.failures('d-1')).toEqual([expect.objectContaining({ error: words, code: 'NOT_SENT_AGAIN' })]);
    expect(built.sendPush).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: '📺 Den TV: not sent again', message: words }));
  });

  it('gives up for a newer send, also before the screen reports it', async () => {
    const built = build();
    await send(built, query, 'd-1');
    built.comesOn();
    await send(built, { play: 'plex:99' }, 'd-2', 'adult-b');
    const sent = built.sent();
    await built.secondTry();
    expect(built.sent()).toBe(sent);
    expect(built.failures('d-1')).toHaveLength(1);
  });

  it('waits for a newer send that is still on its way, and then gives up', async () => {
    const built = build();
    await send(built, query, 'd-1');
    built.comesOn();
    const newer = send(built, { play: 'plex:99' }, 'd-2', 'adult-b');
    await built.secondTry();
    expect((await newer).ok).toBe(true);
    expect(built.failures('d-1')).toHaveLength(1);
    expect(built.failures('d-2')).toEqual([]);
  });

  it('of two that failed only the newer one is tried again', async () => {
    const built = build();
    await send(built, query, 'd-1');
    await send(built, { play: 'plex:99' }, 'd-2');
    built.comesOn();
    await built.secondTry();
    expect(built.failures('d-1')).toHaveLength(1);
    expect(built.failures('d-2')).toEqual([]);
    expect(built.sent()).toBeGreaterThan(0);
  });

  it.each([
    ['what the screen showed before', showing('plex:5'), showing('plex:5')],
    ['the next item of what it showed before', showing('plex:5'), showing('plex:6')],
    ['the music of the room', null, showing('plex:7', { background: true })],
  ])('is not kept back by %s', async (_what, before, now) => {
    const built = build({ before });
    await send(built, query, 'd-1');
    built.comesOn(); built.shows(now);
    await built.secondTry();
    expect(built.sent()).toBeGreaterThan(0);
  });

  it('is not kept back by a send that was refused', async () => {
    const built = build();
    await send(built, query, 'd-1');
    built.comesOn();
    expect((await send(built, { display: 'retroarch:gb/unknown' }, 'd-2')).ok).toBe(false);
    await built.secondTry();
    expect(built.sent()).toBeGreaterThan(0);
  });
});

it('a game that is not sent again is taken back', async () => {
  const built = build();
  await send(built, SENDS[1][1], 'd-1');
  expect(built.games.release).not.toHaveBeenCalled();
  built.shows(showing('plex:77'));
  await built.secondTry();
  expect(built.games.release).toHaveBeenCalledExactlyOnceWith(built.games.admit.mock.calls[0][0].sendId);
});
