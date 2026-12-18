import { describe, expect, it, vi } from 'vitest';
import { createLocationModule } from './composition.mjs';
import { createMemoryLocationStore } from './adapters/index.mjs';

function build({ publish = vi.fn(async () => {}), supervisors = () => ({ supervisors: [{ id: 'parent-a', tracker: 'person.parent_a' }] }), state = 'home' } = {}) {
  const tasks = [];
  const scheduler = { every: vi.fn((ms, task) => { tasks.push({ ms, task }); return () => {}; }), after: vi.fn(() => () => {}) };
  const memory = createMemoryLocationStore();
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
  const module = createLocationModule({
    httpClient: {}, getUserAuth: () => null, listUsers: () => [],
    haGateway: () => ({ getState: async () => ({ state }) }),
    scheduler, householdId: 'home', supervisors, publishSupervisorPresence: publish,
    adapters: { timeline: memory.timeline, store: memory.store }, logger,
  });
  return { module, tasks, publish, logger };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('location module: supervisor presence', () => {
  it('publishes at start and re-reads every 30 seconds in the data-owning copy', async () => {
    const { module, tasks, publish } = build();
    module.start({ watch: true });
    await flush();
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({
      claimTypeId: 'household.supervisor-home', subject: { kind: 'household', id: 'home' }, value: true,
    }));
    expect(tasks.some(({ ms }) => ms === 30_000)).toBe(true);
  });

  it('does not run in a copy that does not own the data', async () => {
    const { module, tasks, publish } = build();
    module.start({ watch: false });
    await flush();
    expect(publish).not.toHaveBeenCalled();
    expect(tasks.some(({ ms }) => ms === 30_000)).toBe(false);
  });

  it('is off, logged once, without supervisors (published as not required)', async () => {
    const { module, publish, logger } = build({ supervisors: () => null });
    module.start({ watch: true });
    await flush();
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ value: true }));
    expect(logger.info.mock.calls.map(([event]) => event)).toContain('location.supervisor-presence.off');
  });

  it('skips a tick while the previous run is still in flight', async () => {
    let release;
    const getState = vi.fn(() => new Promise(resolve => { release = resolve; }));
    const tasks = [];
    const scheduler = { every: (ms, task) => { tasks.push({ ms, task }); return () => {}; }, after: () => () => {} };
    const memory = createMemoryLocationStore();
    const module = createLocationModule({
      httpClient: {}, getUserAuth: () => null, listUsers: () => [],
      haGateway: () => ({ getState }), scheduler, householdId: 'home',
      supervisors: () => ({ supervisors: [{ id: 'parent-a', tracker: 'person.parent_a' }] }),
      publishSupervisorPresence: vi.fn(async () => {}),
      adapters: { timeline: memory.timeline, store: memory.store },
      logger: { info() {}, warn() {}, debug() {}, error() {} },
    });
    module.start({ watch: true });
    await flush();
    tasks.find(({ ms }) => ms === 30_000).task();
    await flush();
    expect(getState).toHaveBeenCalledTimes(1);
    release({ state: 'home' });
  });
});
