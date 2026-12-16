import { describe, expect, it } from 'vitest';
import { SwitchPlanner } from './SwitchPlanner.mjs';

function rig({ planner = 'program', materializer = 'series', heldReads = 'closed', syncFails = false } = {}) {
  const calls = [];
  const state = { planner };
  const program = { revision: 4, rows: {} };
  const use = new SwitchPlanner({
    series: { activeIds: async () => ['series-a'] },
    sync: async (ids) => { calls.push(['sync', ids.seriesId]); if (syncFails) throw Object.assign(new Error('stale'), { code: 'stale_version' }); },
    settings: { set: async ({ key, value }) => { calls.push(['set', key, value]); state.planner = value; } },
    rewrite: async (ids) => calls.push(['rewrite', ids.seriesId]),
    planner: () => state.planner,
    materializer: () => materializer,
    heldReads: () => heldReads,
    project: async () => ({ program, diagnostics: [] }),
    archive: async ({ seriesId }) => { calls.push(['archive', seriesId]); return { archivedTo: '_archive/planner-x' }; },
    store: {
      backupSeries: async (_ids, { name }) => { calls.push(['backup', name]); return { name }; },
      writeProgram: async ({ document }) => calls.push(['writeProgram', document.revision]),
    },
    clock: () => new Date('2030-01-03T12:00:00Z'),
    logger: { warn() {}, info() {} },
  });
  return { use, calls, state };
}

describe('SwitchPlanner', () => {
  it('to series: a last sync, then the setting, then the lists', async () => {
    const { use, calls } = rig();
    expect(await use.execute({ householdId: 'home', to: 'series' })).toEqual({ planner: 'series', series: ['series-a'] });
    expect(calls).toEqual([['sync', 'series-a'], ['archive', 'series-a'], ['set', 'planner', 'series'], ['rewrite', 'series-a']]);
  });

  it('to series is refused before the series files are read, or while held reads are legacy', async () => {
    await expect(rig({ materializer: 'legacy' }).use.execute({ householdId: 'home', to: 'series' })).rejects.toMatchObject({ code: 'materializer_legacy' });
    await expect(rig({ heldReads: 'legacy' }).use.execute({ householdId: 'home', to: 'series' })).rejects.toMatchObject({ code: 'held_reads_legacy' });
  });

  it('a failed last sync leaves the setting as it was', async () => {
    const { use, calls } = rig({ syncFails: true });
    await expect(use.execute({ householdId: 'home', to: 'series' })).rejects.toMatchObject({ code: 'sync_failed' });
    expect(calls).toEqual([['sync', 'series-a']]);
  });

  it('an archive that fails leaves the setting as it was', async () => {
    const { use, calls, state } = rig({ planner: 'series' });
    use.archive = async () => { throw Object.assign(new Error('copy differs'), { code: 'archive_mismatch' }); };
    await expect(use.execute({ householdId: 'home', to: 'program' })).rejects.toMatchObject({ code: 'archive_mismatch' });
    expect(state.planner).toBe('series');
    expect(calls).toEqual([]);
  });

  it('the rollback backs the folder up and writes the projected program one revision on, before the setting', async () => {
    const { use, calls } = rig({ planner: 'series' });
    await use.execute({ householdId: 'home', to: 'program' });
    expect(calls).toEqual([['archive', 'series-a'], ['backup', 'pre-rollback-2030-01-03'], ['writeProgram', 5], ['set', 'planner', 'program'], ['rewrite', 'series-a']]);
  });

  it('a rollback when the program already plans rebuilds nothing', async () => {
    const { use, calls } = rig({ planner: 'program' });
    await use.execute({ householdId: 'home', to: 'program' });
    expect(calls).toEqual([['archive', 'series-a'], ['set', 'planner', 'program'], ['rewrite', 'series-a']]);
  });
});
