/**
 * Phase 8 cutover: `agendas/config.yml` gets `materializer: series`, so the
 * planner and the screens read open dates from the series file and its date
 * files (written by the step before this one). The rest of the file, comments
 * included, is kept. Setting it back to `legacy` by hand is the rollback: the
 * program, the written lists and the held history are still written.
 */
const CONFIG = 'config.yml';

export default {
  id: '2026-12-16-materializer-series',
  describe: 'Read open dates from the series files (agenda.materializer: series)',
  async run(ctx) {
    if (!ctx.exists(CONFIG)) {
      ctx.skip(CONFIG, 'no_agenda_config');
      return { outcome: 'noop' };
    }
    ctx.setYamlKey(CONFIG, 'materializer', 'series');
    return { outcome: 'noop' };
  },
};
