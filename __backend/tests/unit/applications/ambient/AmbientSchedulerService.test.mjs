// __backend/tests/unit/applications/ambient/AmbientSchedulerService.test.mjs
import { AmbientSchedulerService } from "../../../../../__app_modules/household/screens/server/application/ambient/AmbientSchedulerService.mjs";

const WIN = {
  key: 'am', name: 'am', days: [1], startMin: 420, endMin: 540,
  preset: 'impressionism', device: 'livingroom-tv',
};

function makeDeps({ idle = true } = {}) {
  const calls = { load: [], powerOff: [] };
  const powerOff = async () => { calls.powerOff.push(true); };
  return {
    calls,
    loadSchedule: async () => ({ windows: [WIN], warnings: [] }),
    // A fresh presence report showing the preset this schedule loads.
    tracker: { isPlaying: () => !idle, current: () => ({ scene: { kind: 'art', ref: 'art:impressionism' }, playing: !idle, active: false }) },
    wakeAndLoadService: { execute: async (device, query) => { calls.load.push({ device, query }); } },
    deviceService: { get: () => ({ powerOff }) },
    stateStore: (() => {
      let s = { owned: null, handled: {} };
      return { load: async () => s, save: async (next) => { s = next; }, peek: () => s };
    })(),
    scheduler: { every: () => () => {} },
    timeZone: 'America/Los_Angeles',
    logger: { info() {}, warn() {}, error() {} },
  };
}

// 2026-06-22T14:00:00Z === 07:00 Mon PDT (window start). 16:00Z === 09:00 (end).
const AT_START = new Date('2026-06-22T14:00:00Z');
const AT_END = new Date('2026-06-22T16:00:00Z');

describe('AmbientSchedulerService', () => {
  it('loads art at start when idle (after the first boot tick passes)', async () => {
    const deps = makeDeps({ idle: true });
    const svc = new AmbientSchedulerService(deps);
    // First tick is boot-catch-up: at start, marks handled without acting.
    const boot = await svc.runOnce(AT_START);
    expect(boot.actions[0].type).toBe('skip');
    expect(deps.calls.load).toEqual([]);
  });

  it('loads art at the start edge on a non-first tick when idle', async () => {
    const deps = makeDeps({ idle: true });
    const svc = new AmbientSchedulerService(deps);
    await svc.runOnce(new Date('2026-06-22T13:30:00Z')); // first tick, before start → nothing
    await svc.runOnce(AT_START);                          // start edge → load
    expect(deps.calls.load).toEqual([{ device: 'livingroom-tv', query: { display: 'art:impressionism' } }]);
    expect(deps.stateStore.peek().owned['livingroom-tv']).toMatchObject({ key: 'am' });
  });

  it('powers off at end when ambient owns the session and idle', async () => {
    const deps = makeDeps({ idle: true });
    const svc = new AmbientSchedulerService(deps);
    await svc.runOnce(new Date('2026-06-22T13:30:00Z')); // first tick
    await svc.runOnce(AT_START);                          // load + own
    await svc.runOnce(AT_END);                            // end → power off
    expect(deps.calls.powerOff).toEqual([true]);
    expect(deps.stateStore.peek().owned).toEqual({});
  });

  it('drops ownership if the load throws (never powers off a TV it did not turn on)', async () => {
    const deps = makeDeps({ idle: true });
    deps.wakeAndLoadService.execute = async () => { throw new Error('load failed'); };
    const svc = new AmbientSchedulerService(deps);
    await svc.runOnce(new Date('2026-06-22T13:30:00Z'));
    await svc.runOnce(AT_START);
    expect(deps.stateStore.peek().owned).toEqual({});
  });

  it('skips an overlapping tick while a previous runOnce is still in flight', async () => {
    const deps = makeDeps({ idle: true });

    // Set up a deferred: execute holds until we call release(), and signals when
    // it has been entered so we know the first tick is truly in-flight.
    let release;
    let resolveEntered;
    const held = new Promise((res) => { release = res; });
    const entered = new Promise((res) => { resolveEntered = res; });
    deps.wakeAndLoadService.execute = async (device, query) => {
      deps.calls.load.push({ device, query });
      resolveEntered(); // signal: first tick is now suspended inside execute
      await held;
    };

    const svc = new AmbientSchedulerService(deps);
    // Advance past first (boot) tick so the next AT_START tick fires a real load.
    await svc.runOnce(new Date('2026-06-22T13:30:00Z'));

    // Start the first runOnce — it will suspend inside execute() awaiting `held`.
    const first = svc.runOnce(AT_START);

    // Wait until execute has been called (first tick is truly in-flight).
    await entered;

    // Second call while first is in-flight — must return skipped immediately.
    const second = await svc.runOnce(AT_START);
    expect(second).toEqual({ actions: [], state: null, skipped: true });
    expect(deps.calls.load).toHaveLength(1); // execute only called once

    // Release the first tick and confirm it completes normally.
    release();
    const firstResult = await first;
    expect(firstResult.skipped).toBeUndefined();
  });
});

/** AUD03 / L18.4 through the service, with fake screens only. */
describe('AUD03: the tick powers off only a screen that still shows the schedule\'s own session', () => {
  const BEFORE = new Date('2026-06-22T13:30:00Z');
  const AFTER_END = new Date('2026-06-22T16:05:00Z');

  function wire({ windows = [WIN], scenes = {}, load } = {}) {
    const calls = { load: [], powerOff: [] };
    let s = { owned: null, handled: {} };
    const deps = {
      loadSchedule: async () => ({ windows, warnings: [] }),
      // `scenes[device]` undefined models presence that has expired.
      tracker: {
        isPlaying: () => false,
        current: (device) => (scenes[device] ? { scene: scenes[device], playing: false, active: false } : null),
      },
      wakeAndLoadService: { execute: load ?? (async (device, query) => { calls.load.push({ device, query }); return { ok: true }; }) },
      deviceService: { get: (device) => ({ powerOff: async () => { calls.powerOff.push(device); } }) },
      stateStore: { load: async () => s, save: async (next) => { s = next; }, peek: () => s },
      scheduler: { every: () => () => {} },
      timeZone: 'America/Los_Angeles',
      logger: { info() {}, warn() {}, error() {} },
    };
    return { svc: new AmbientSchedulerService(deps), calls, scenes, peek: deps.stateStore.peek };
  }

  it('an idle non-boot tick that first sees the window after its end does not load and does not power off', async () => {
    const { svc, calls } = wire();
    await svc.runOnce(BEFORE);
    const { actions } = await svc.runOnce(AFTER_END);
    expect(calls.load).toEqual([]);
    expect(calls.powerOff).toEqual([]);
    expect(actions.some(a => a.type === 'load' || a.type === 'powerOff')).toBe(false);
  });

  it('a load that throws leaves no ownership, so the end has no power-off', async () => {
    const { svc, calls, peek } = wire({ load: async () => { throw new Error('load failed'); } });
    await svc.runOnce(BEFORE);
    await svc.runOnce(AT_START);
    expect(peek().owned).toEqual({});
    const { actions } = await svc.runOnce(AT_END);
    expect(actions.some(a => a.type === 'powerOff')).toBe(false);
    expect(calls.powerOff).toEqual([]);
  });

  it('a load that answers ok: false leaves no ownership either', async () => {
    const { svc, calls, peek } = wire({ load: async () => ({ ok: false, error: 'Device not found' }) });
    await svc.runOnce(BEFORE);
    await svc.runOnce(AT_START);
    expect(peek().owned).toEqual({});
    await svc.runOnce(AT_END);
    expect(calls.powerOff).toEqual([]);
  });

  it('stale presence at the end: no power-off', async () => {
    const { svc, calls } = wire();
    await svc.runOnce(BEFORE);
    await svc.runOnce(AT_START);
    await svc.runOnce(AT_END);
    expect(calls.load).toHaveLength(1);
    expect(calls.powerOff).toEqual([]);
  });

  it('a replacement scene at the end: no power-off', async () => {
    const { svc, calls, scenes } = wire();
    await svc.runOnce(BEFORE);
    await svc.runOnce(AT_START);
    scenes['livingroom-tv'] = { kind: 'art', ref: 'art:another-preset' };
    await svc.runOnce(AT_END);
    expect(calls.powerOff).toEqual([]);
  });

  it('the schedule\'s own scene still showing at the end: power off that screen only', async () => {
    const other = { ...WIN, key: 'pm', device: 'second-screen', preset: 'harbor', endMin: 600 };
    const { svc, calls, scenes } = wire({ windows: [WIN, other] });
    await svc.runOnce(BEFORE);
    await svc.runOnce(AT_START);
    scenes['livingroom-tv'] = { kind: 'art', ref: 'art:impressionism' };
    scenes['second-screen'] = { kind: 'art', ref: 'art:harbor' };
    await svc.runOnce(AT_END);
    expect(calls.load.map(l => l.device)).toEqual(['livingroom-tv', 'second-screen']);
    expect(calls.powerOff).toEqual(['livingroom-tv']);
  });
});

