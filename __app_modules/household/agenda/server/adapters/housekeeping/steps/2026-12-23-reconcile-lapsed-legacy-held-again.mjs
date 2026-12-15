/**
 * Phase 9, just before the held read switch: the reconcile of
 * `2026-12-21-reconcile-lapsed-legacy-held` once more, over the same code
 * (a step id runs only once). Every date the legacy held history holds whose
 * date file lapsed or is missing is written held, so no legacy-held date is
 * left fileless when the catch-up floor goes and held reads move to the date
 * files (`2026-12-23-held-reads-closed`, after this step). Closing waits for it.
 */
import reconcile from './2026-12-21-reconcile-lapsed-legacy-held.mjs';

export default {
  id: '2026-12-23-reconcile-lapsed-legacy-held-again',
  describe: `${reconcile.describe} (again, just before the held read switch)`,
  run: (ctx) => reconcile.run(ctx),
};
