/** Migration phases after which nothing guards, reads or rolls back the migration. */
const FINISHED = new Set(['complete', 'retired']);

/**
 * Retire the finished legacy-list -> series migration: drop the `migration:`
 * key from the agenda config (so the next boot registers no menu alias and no
 * ownership guard), then archive and delete `migrations/` (its manifests,
 * review files and the source backups taken when it ran). Refuses, touching
 * nothing, while any manifest is not finished; a malformed config fails
 * strictly and is not rewritten.
 */
export default {
  id: '2026-12-14-retire-series-migration',
  describe: 'Retire the finished series migration: config key, then migrations/',
  run(ctx) {
    const config = ctx.readYaml('config.yml');
    const manifests = ctx.list('migrations').filter((entry) => !entry.directory && entry.name.endsWith('.json'));
    for (const entry of manifests) {
      const phase = ctx.readJson(`migrations/${entry.name}`)?.phase;
      if (!FINISHED.has(phase)) {
        throw Object.assign(new Error('A migration is not finished'), { code: 'migration_unfinished', field: `migrations/${entry.name}` });
      }
    }
    if (config && Object.hasOwn(config, 'migration')) {
      if (!manifests.length) {
        throw Object.assign(new Error('Config names a migration with no manifest'), { code: 'migration_unfinished', field: 'config.yml' });
      }
      ctx.rewriteYaml('config.yml', (document) => {
        const { migration, ...rest } = document;
        return rest;
      });
    }
    const removed = ctx.exists('migrations') ? ctx.remove('migrations') : null;
    return { outcome: removed || config?.migration ? 'done' : 'noop' };
  },
};
