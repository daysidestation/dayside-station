// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { FeatureFlags } from './FeatureFlags.mjs';
import { SchedulerOrchestrator } from '../scheduling/SchedulerOrchestrator.mjs';

const base = { pages: [], screenApps: [], admin: [], jobs: [], services: [], usedBy: [] };
const catalogue = [
  { ...base, id: 'economy', title: 'Economy', api: ['economy'], jobs: ['payday'] },
  { ...base, id: 'awards', title: 'Awards', api: ['economy/awards'] },
];
const logger = { info: vi.fn(), error: vi.fn() };
function setup(saved = {}) {
  const store = { saved, read: () => store.saved, write: off => { store.saved = off; } };
  return { store, flags: new FeatureFlags({ features: catalogue, store, clock: () => 0, logger }) };
}

describe('FeatureFlags', () => {
  it('has everything on until somebody switches it off', () => {
    const { flags } = setup();
    expect(flags.list().every(({ on }) => on)).toBe(true);
    expect(flags.blockedApi('/economy/wallet')).toBeNull();
    expect(flags.offForBrowser()).toEqual([]);
  });

  it('covers the whole app, or only the part with its own switch', () => {
    const { flags } = setup();
    flags.set('awards', false, 'parent');
    expect(flags.blockedApi('/economy/awards/today')?.id).toBe('awards');
    expect(flags.blockedApi('/economy/wallet')).toBeNull();
    flags.set('awards', true);
    flags.set('economy', false);
    expect(flags.blockedApi('/economy/awards')?.id).toBe('economy');
    expect(flags.blockedApi('/Economy/wallet')?.id).toBe('economy');
    expect(flags.blockedApi('/economy-other')).toBeNull();
    expect(flags.allowsJob('payday')).toBe(false);
    expect(flags.allowsJob('payday:2')).toBe(false);
    expect(flags.allowsJob('payday-other')).toBe(true);
    expect(flags.allowsJob('other')).toBe(true);
  });

  it('records who switched it off and when, and forgets that when it is back on', () => {
    const { flags, store } = setup();
    expect(flags.set('economy', false, 'parent')).toEqual({ id: 'economy', on: false, since: '1970-01-01T00:00:00.000Z', by: 'parent' });
    expect(store.saved).toHaveProperty('economy');
    flags.set('economy', true);
    expect(store.saved).toEqual({});
  });

  it('refuses an unknown feature and an unclear state', () => {
    const { flags } = setup();
    expect(() => flags.set('nothing', false)).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => flags.set('economy', 'off')).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('keeps the last known switches and refuses to overwrite a file it cannot read', () => {
    const { flags, store } = setup({ economy: { since: 'x', by: null } });
    store.read = () => { throw new Error('damaged'); };
    store.write = vi.fn();
    expect(() => flags.set('economy', true)).toThrow(expect.objectContaining({ status: 503 }));
    expect(store.write).not.toHaveBeenCalled();
    expect(flags.isOn('economy')).toBe(false);
  });

  it('keeps the scheduler from starting a switched-off job', async () => {
    const { flags } = setup({ economy: {} });
    const job = id => ({ id, enabled: true, options: {} });
    const orchestrator = new SchedulerOrchestrator({
      schedulerService: { checkDependencies: () => ({ satisfied: true }) }, timestampCodec: { format: String }, newExecutionId: () => 'one',
      scheduler: { withDeadline: work => work }, jobStore: { loadJobs: async () => [job('payday'), job('other')] },
      stateStore: { loadStates: async () => new Map(['payday', 'other'].map(id => [id, { needsToRun: () => true }])) },
      allowsJob: id => flags.allowsJob(id),
    });
    expect((await orchestrator.getJobsDueToRun(new Date(0))).map(due => due.job.id)).toEqual(['other']);
  });
});
