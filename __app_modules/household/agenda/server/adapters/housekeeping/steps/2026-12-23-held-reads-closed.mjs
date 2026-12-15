/**
 * Phase 9 held read switch: `agendas/config.yml` gets `held_reads: closed`, so
 * held values, held columns and cursors are read from the closed date files.
 * Runs after the reconcile once more (the step before it). The rest of the
 * file, comments included, is kept, and the file is archived first. The legacy
 * held history is still written (until Phase 10), so the admin action
 * `settings/held-reads` with `legacy` is the rollback, never a hand edit.
 */
const CONFIG = 'config.yml';

export default {
  id: '2026-12-23-held-reads-closed',
  describe: 'Read held values, held columns and cursors from the closed date files (agenda.held_reads: closed)',
  async run(ctx) {
    if (!ctx.exists(CONFIG)) {
      ctx.skip(CONFIG, 'no_agenda_config');
      return { outcome: 'noop' };
    }
    ctx.setYamlKey(CONFIG, 'held_reads', 'closed');
    return { outcome: 'noop' };
  },
};
