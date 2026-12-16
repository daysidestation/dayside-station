/**
 * Switch what the planner plans (Phase 10): `series` (the series files are the
 * source; the program is read from them and never written) or `program` (the
 * planner edits the program, which the series files follow). The cutover's
 * rollback, and its return, without a hand edit.
 *
 * To `series`: only once open dates are read from the series files and held
 * dates from the closed files (`materializer: series`, `held_reads: closed`),
 * and only after a last sync of every active series from the program, so
 * nothing the program says is left behind; a sync that fails leaves the
 * setting as it was (`sync_failed`).
 *
 * To `program` (the rollback): the program is no longer written under
 * `series`, so it is rebuilt first. Each active series' folder is backed up
 * (`_backups/pre-rollback-<date>/`), then the program the series files say
 * (SeriesProgramView's projection) is written as the program, one revision
 * on. The sync that follows under `program` finds the series as it is.
 *
 * Before either (after the last sync), each active series' own files, the
 * series file and its date folder, are archived and verified (`archive`): a
 * switch changes who writes them, so the state they were in is kept. An
 * archive that fails leaves the setting as it was.
 *
 * Then the setting is written (archived and logged) and every active
 * series' written lists are rewritten at once.
 *
 * Ports: `series.activeIds(householdId)`, `sync(ids)`, `settings.set(...)`,
 * `rewrite(ids)`, `archive(ids)`, `planner()`, `materializer()`, `heldReads()`, `project(ids)`
 * (the projection, read whatever the setting), `store` (the program store:
 * readProgram, writeProgram, backupSeries), `clock`.
 */
const VALUES = new Set(['series', 'program']);
const refuse = (code, message) => Object.assign(new Error(message), { code });

export class SwitchPlanner {
  constructor({ series, sync, settings, rewrite, archive, planner, materializer, heldReads, project, store, clock = () => new Date(), logger = console }) {
    const fns = [sync, rewrite, archive, planner, materializer, heldReads, project];
    if (typeof series?.activeIds !== 'function' || typeof settings?.set !== 'function' || fns.some((fn) => typeof fn !== 'function')
      || typeof store?.writeProgram !== 'function' || typeof store?.backupSeries !== 'function') {
      throw new Error('SwitchPlanner dependencies required');
    }
    Object.assign(this, { series, sync, settings, rewrite, archive, planner, materializer, heldReads, project, store, clock, logger });
  }

  async execute({ householdId, to, actor = null }) {
    if (!VALUES.has(to)) throw refuse('invalid_request', 'The planner plans the series or the program');
    const seriesIds = await this.series.activeIds(householdId);
    if (to === 'series') {
      if (this.materializer() !== 'series') throw refuse('materializer_legacy', 'Open dates are still read from the program');
      if (this.heldReads() !== 'closed') throw refuse('held_reads_legacy', 'Held meetings are still read from the old history');
      if (this.planner() !== 'series') {
        for (const seriesId of seriesIds) {
          try {
            await this.sync({ householdId, seriesId });
          } catch (error) {
            this.logger.warn?.('agenda.settings.switch_refused', { key: 'planner', to, seriesId, code: error.code ?? null, message: error.message });
            throw refuse('sync_failed', `The series files of ${seriesId} could not be brought in step with the program`);
          }
        }
      }
      await this.archiveAll(householdId, seriesIds, to);
    } else {
      await this.archiveAll(householdId, seriesIds, to);
      if (this.planner() === 'series') {
        for (const seriesId of seriesIds) await this.rebuildProgram({ householdId, seriesId, actor });
      }
    }
    await this.settings.set({ householdId, key: 'planner', value: to, actor });
    for (const seriesId of seriesIds) await this.rewrite({ householdId, seriesId });
    return { planner: to, series: seriesIds };
  }

  async archiveAll(householdId, seriesIds, to) {
    for (const seriesId of seriesIds) {
      const { archivedTo } = await this.archive({ householdId, seriesId });
      this.logger.info?.('agenda.planner.series_archived', { seriesId, to, archivedTo });
    }
  }

  /** The program the series files say, written as the program after a backup of the series folder. */
  async rebuildProgram({ householdId, seriesId, actor }) {
    const ids = { householdId, seriesId };
    const projected = await this.project(ids);
    if (!projected) return;
    const now = this.clock();
    // The store's own backup names (`pre-rollback-<date>`, `.1`, `.2` … when taken).
    const backup = await this.store.backupSeries(ids, { name: `pre-rollback-${now.toISOString().slice(0, 10)}`, now });
    const document = { ...projected.program, revision: projected.program.revision + 1 };
    await this.store.writeProgram({ ...ids, document });
    this.logger.warn?.('agenda.planner.program_rebuilt', { seriesId, revision: document.revision, backup: backup.name, diagnostics: projected.diagnostics.length, repaired: projected.repaired ?? [], actor });
  }
}
