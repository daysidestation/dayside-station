import { describe, it, expect, vi } from 'vitest';
import { registerOccasionsJob, OCCASIONS_JOB_ID } from './occasions-job.mjs';

describe('registerOccasionsJob', () => {
  it('registers the nightly rebuild, declares its job, and rebuilds after boot only when stale', async () => {
    const handlers = new Map();
    const mediaExecutor = { register: (id, fn) => handlers.set(id, fn) };
    const occasions = { rebuild: vi.fn(async () => ({ rebuilt: true })), rebuildIfStale: vi.fn(async () => ({ rebuilt: false })) };
    let boot = null;
    const { jobStore } = registerOccasionsJob({ occasions, mediaExecutor, householdId: 'h1', logger: {}, setTimer: (fn) => { boot = fn; return null; } });
    const [job] = await jobStore.loadJobs();
    expect(job).toMatchObject({ id: OCCASIONS_JOB_ID, schedule: '20 3 * * *' });
    expect(await jobStore.getJob(OCCASIONS_JOB_ID)).toBe(job);
    await handlers.get(OCCASIONS_JOB_ID)();
    expect(occasions.rebuild).toHaveBeenCalledWith({ householdId: 'h1' });
    boot();
    expect(occasions.rebuildIfStale).toHaveBeenCalledWith({ householdId: 'h1' });
  });

  it('fails the run when the gateway failed, not when there is none', async () => {
    const run = async (result) => {
      const handlers = new Map();
      registerOccasionsJob({ occasions: { rebuild: async () => result, rebuildIfStale: async () => result },
        mediaExecutor: { register: (id, fn) => handlers.set(id, fn) }, householdId: 'h1', logger: {}, setTimer: () => null });
      return handlers.get(OCCASIONS_JOB_ID)();
    };
    await expect(run({ rebuilt: false, reason: 'gateway-failed' })).rejects.toThrow('gateway failed');
    await expect(run({ rebuilt: false, reason: 'no-gateway' })).resolves.toMatchObject({ reason: 'no-gateway' });
  });
});
