import { describe, expect, it, vi } from 'vitest';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { createKioskLockWatch } from './kioskLockWatch.mjs';

const kiosk = { name: 'Hall', expected_lock: 'owner', content_control: { provider: 'dayside-android' } };
const open = { answer: { locked: false } };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function build({ devices = { hall: kiosk }, read = async () => open, prod = true, files = {}, push = async () => ({ ok: true }) } = {}) {
  const state = { now: Date.parse('2026-12-24T12:00:00Z'), tick: null };
  const real = new NodeApplicationScheduler();
  const deps = {
    isDocker: prod, enableScheduler: true, readDevices: () => devices, clock: () => state.now,
    gateway: { readLockdown: vi.fn(read) }, sendPush: vi.fn(push),
    scheduler: { every: vi.fn((ms, task) => { state.tick = task; return () => {}; }), withDeadline: (...a) => real.withDeadline(...a) },
    dataService: { household: { read: path => files[path] ?? null, write: vi.fn((path, value) => { files[path] = structuredClone(value); }) } },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
  const watch = createKioskLockWatch(deps);
  return { watch, deps, files, async round() { state.now += 300_000; await state.tick(); } };
}

describe('kiosk lock watch', () => {
  it('asks and writes nothing outside production, and Admin says so', async () => {
    const { watch, deps, files } = build({ prod: false });
    await settle();
    expect(deps.scheduler.every).not.toHaveBeenCalled();
    expect(deps.gateway.readLockdown).not.toHaveBeenCalled();
    expect(files).toEqual({});
    expect(watch.describe('hall')).toMatchObject({ state: 'not-watched' });
  });

  it('watches only kiosks with expected_lock', async () => {
    const { watch, deps } = build({ devices: { hall: kiosk, tablet: { content_control: kiosk.content_control }, lamp: { expected_lock: 'owner' } } });
    await settle();
    expect(deps.gateway.readLockdown.mock.calls).toEqual([['hall']]);
    expect(watch.describe('tablet')).toEqual({ state: 'not-watched', text: null, fix: null, since: null, checkedAt: null });
    expect(watch.describe('lamp')).toBeNull();
    expect(watch.describe('nobody')).toBeNull();
  });

  it('pushes on the third result, once, also across a restart', async () => {
    const first = build();
    await settle();
    await first.round();
    expect(first.deps.sendPush).not.toHaveBeenCalled();
    const second = build({ files: first.files });
    await settle();
    expect(second.deps.sendPush).toHaveBeenCalledTimes(1);
    expect(second.watch.describe('hall')).toMatchObject({ state: 'not-locked', since: '2026-12-24T12:00:00.000Z' });
    const third = build({ files: second.files });
    await settle();
    await third.round();
    expect(third.deps.sendPush).not.toHaveBeenCalled();
  });

  it('asks one kiosk again on request, so Admin shows a change at once', async () => {
    let answer = open;
    const { watch, deps } = build({ devices: { hall: kiosk, den: kiosk }, read: async () => answer });
    await settle();
    expect(watch.describe('hall').state).toBe('not-locked');
    answer = { answer: { locked: true, mode: 'owner', deviceOwner: true, watcher: 'running', lockTaskActive: true, kioskInForeground: true } };
    await watch.recheck('hall');
    expect(watch.describe('hall').state).toBe('locked');
    expect(watch.describe('den').state).toBe('not-locked');
    const asked = deps.gateway.readLockdown.mock.calls.length;
    await watch.recheck('nobody');
    expect(deps.gateway.readLockdown).toHaveBeenCalledTimes(asked);
  });

  it('asks nothing again outside production', async () => {
    const { watch, deps } = build({ prod: false });
    await watch.recheck('hall');
    expect(deps.gateway.readLockdown).not.toHaveBeenCalled();
  });

  it('sends a refused or failed push again', async () => {
    const answers = [async () => ({ ok: false }), async () => { throw new Error('down'); }, async () => ({ ok: true })];
    const { round, deps } = build({ push: () => answers.shift()() });
    await settle();
    for (let i = 0; i < 6; i += 1) await round();
    expect(deps.sendPush).toHaveBeenCalledTimes(3);
  });

  it('a kiosk that never answers holds up nobody and is not asked twice at once', async () => {
    const { watch, deps, round } = build({ devices: { stuck: kiosk, hall: kiosk },
      read: id => (id === 'stuck' ? new Promise(() => {}) : Promise.resolve(open)) });
    await settle();
    expect(watch.describe('hall').state).toBe('not-locked');
    round();
    await settle();
    expect(deps.gateway.readLockdown.mock.calls.filter(([id]) => id === 'stuck')).toHaveLength(1);
    expect(deps.gateway.readLockdown.mock.calls.filter(([id]) => id === 'hall')).toHaveLength(2);
    expect(watch.describe('stuck')).toMatchObject({ state: 'unknown', text: 'Not checked yet.' });
  });

  it('writes only when something other than the time changed', async () => {
    const { round, deps } = build();
    await settle();
    for (let i = 0; i < 10; i += 1) await round();
    // Three counts, then the push.
    expect(deps.dataService.household.write).toHaveBeenCalledTimes(4);
  });
});
