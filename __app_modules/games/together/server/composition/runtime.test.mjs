import { describe, expect, it, vi } from 'vitest';
import { createTogetherRuntime } from './runtime.mjs';

const logger = () => ({ info() {}, warn: vi.fn(), error: vi.fn(), child() { return this; } });

function setup() {
  const clock = { now: 1_000_000 };
  const tasks = [];
  const cancel = vi.fn();
  const scheduler = { every: (ms, task) => { tasks.push({ ms, task }); return cancel; } };
  const eventBus = { broadcast: vi.fn() };
  let n = 0;
  const closeHandlers = [];
  const houseScreens = () => ({
    devices: { listDevices: () => [{ id: 'kiosk', capabilities: { screen: true } }, { id: 'office-tv', capabilities: { screen: true } }] },
    displayPower: { isDisplayOn: async () => ({ state: 'on' }) },
    handlers: { isFresh: () => true },
  });
  const runtime = createTogetherRuntime({
    eventBus, houseScreens, scheduler, rootLogger: logger(), clock: () => clock.now, idFactory: () => `inv-${++n}`,
    readTogetherConfig: () => ({ screens: { kiosk: 'Piano', 'office-tv': 'Office' } }),
    games: { start: async () => ({ gameId: 'g' }) },
    server: { once: (_e, fn) => closeHandlers.push(fn) },
  });
  return { runtime, clock, tasks, eventBus, closeHandlers, cancel };
}

describe('createTogetherRuntime', () => {
  it('expires an invitation on its sweep and tells the screens', async () => {
    const { runtime, clock, tasks, eventBus } = setup();
    await runtime.service.invite({ title: 'chess', from: { screenId: 'kiosk', player: { id: 'm', name: 'Mother' } }, to: 'office-tv' });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].ms).toBeLessThanOrEqual(1000);
    clock.now += 120_000;
    eventBus.broadcast.mockClear();
    tasks[0].task();
    const events = eventBus.broadcast.mock.calls.filter(([topic]) => topic === 'game-together').map(([, p]) => p.event);
    expect(events).toContain('expired');
    expect(events.filter((e) => e === 'screen')).toHaveLength(2);
  });

  it('stops its sweep when the server closes', () => {
    const { closeHandlers, cancel } = setup();
    closeHandlers.forEach((fn) => fn());
    expect(cancel).toHaveBeenCalled();
  });
});
