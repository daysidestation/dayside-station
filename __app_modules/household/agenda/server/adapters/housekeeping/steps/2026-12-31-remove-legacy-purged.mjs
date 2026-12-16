/**
 * Phase 10: the purged series of the legacy shape (`_purged/<name>/` holding a
 * `series.yml` or a `program.yml`). A purge now moves a series file and its
 * date folder into `_purged/<series>-<stamp>/`; those, and the folder itself,
 * stay. Waits for a meeting to close first.
 */
import { RETAIN, removeAfterWait } from './legacyRetirement.mjs';

const PURGED = '_purged';

export default {
  id: '2026-12-31-remove-legacy-purged',
  describe: 'Archive and delete the purged series of the legacy shape',
  retain: RETAIN,
  async run(ctx) {
    const legacy = ctx.list(PURGED)
      .filter((entry) => entry.directory)
      .map((entry) => `${PURGED}/${entry.name}`)
      .filter((rel) => ctx.exists(`${rel}/series.yml`) || ctx.exists(`${rel}/program.yml`));
    return removeAfterWait(ctx, legacy);
  },
};
