/** Housekeeping steps, in the order they run. Append only: a step's id is its record. */
import removeAcceptanceTestSeries from './2026-12-14-remove-acceptance-test-series.mjs';
import removeOrphanLaunchLedgers from './2026-12-14-remove-orphan-launch-ledgers.mjs';
import removeDeadRequestReceipts from './2026-12-14-remove-dead-request-receipts.mjs';
import removeDeleteme from './2026-12-14-remove-deleteme.mjs';
import retireSeriesMigration from './2026-12-14-retire-series-migration.mjs';

export const housekeepingSteps = Object.freeze([
  removeAcceptanceTestSeries,
  removeOrphanLaunchLedgers,
  removeDeadRequestReceipts,
  removeDeleteme,
  retireSeriesMigration,
]);
