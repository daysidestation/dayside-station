import { describe, it, expect } from 'vitest';
import { RunHousekeeping } from './RunHousekeeping.mjs';

const recorder = () => { const calls = []; return { calls, info: (...a) => calls.push(['info', ...a]), error: (...a) => calls.push(['error', ...a]) }; };

describe('RunHousekeeping', () => {
  it('logs one agenda.housekeeping.pass with the counts', async () => {
    const logger = recorder();
    const port = { runPending: async ({ householdId }) => ({
      ran: householdId === 'h' ? [
        { stepId: 'a', outcome: 'done', archived: ['x', 'y'], deleted: ['x', 'y'], rewritten: [] },
        { stepId: 'b', outcome: 'noop', archived: [], deleted: [], rewritten: [] },
        { stepId: 'c', outcome: 'failed', archived: [], deleted: [], rewritten: [], code: 'archive_mismatch' },
        { stepId: 'd', outcome: 'pending', archived: [], deleted: [], rewritten: [] },
      ] : [],
      expired: ['old'],
    }) };
    await new RunHousekeeping({ housekeeping: port, logger }).execute({ householdId: 'h', reason: 'boot' });
    expect(logger.calls).toEqual([['info', 'agenda.housekeeping.pass', { reason: 'boot', steps: 4, done: 1, noop: 1, pending: 1, failed: 1, archived: 2, deleted: 2, rewritten: 0, expired: 1 }]]);
  });

  it('a pass with nothing to do logs nothing', async () => {
    const logger = recorder();
    await new RunHousekeeping({ housekeeping: { runPending: async () => ({ ran: [], expired: [] }) }, logger }).execute({ householdId: 'h' });
    expect(logger.calls).toEqual([]);
  });

  it('a port failure is logged and does not throw into the job', async () => {
    const logger = recorder();
    const port = { runPending: async () => { throw Object.assign(new Error('Invalid housekeeping ledger'), { code: 'invalid_document' }); } };
    await expect(new RunHousekeeping({ housekeeping: port, logger }).execute({ householdId: 'h', reason: 'daily' })).resolves.toBeNull();
    expect(logger.calls).toEqual([['error', 'agenda.housekeeping.pass_failed', { reason: 'daily', code: 'invalid_document', message: 'Invalid housekeeping ledger' }]]);
  });

  it('says whether a step is recorded done, and says no when the ledger cannot be read', async () => {
    const logger = { calls: [], info() {}, warn(...args) { this.calls.push(['warn', ...args]); }, error() {} };
    const port = { runPending: async () => ({ ran: [], expired: [] }), completed: async ({ stepId }) => stepId === 'a' };
    const run = new RunHousekeeping({ housekeeping: port, logger });
    expect(await run.completed({ householdId: 'h', stepId: 'a' })).toBe(true);
    expect(await run.completed({ householdId: 'h', stepId: 'b' })).toBe(false);
    const broken = new RunHousekeeping({ housekeeping: { runPending: port.runPending, completed: async () => { throw Object.assign(new Error('bad ledger'), { code: 'invalid_document' }); } }, logger });
    expect(await broken.completed({ householdId: 'h', stepId: 'a' })).toBe(false);
    expect(logger.calls[0][1]).toBe('agenda.housekeeping.ledger_unreadable');
  });
});

