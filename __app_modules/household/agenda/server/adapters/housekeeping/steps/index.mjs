/** Housekeeping steps, in the order they run. Append only: a step's id is its record. */
import removeAcceptanceTestSeries from './2026-12-14-remove-acceptance-test-series.mjs';
import removeOrphanLaunchLedgers from './2026-12-14-remove-orphan-launch-ledgers.mjs';
import removeDeadRequestReceipts from './2026-12-14-remove-dead-request-receipts.mjs';
import removeDeleteme from './2026-12-14-remove-deleteme.mjs';
import retireSeriesMigration from './2026-12-14-retire-series-migration.mjs';
import rosterRefsToParticipantRefs from './2026-12-15-roster-refs-to-participant-refs.mjs';
import movePeopleOutOfDefinitions from './2026-12-15-move-people-out-of-game-rules.mjs';
import anonymousSlotsToGuests from './2026-12-15-anonymous-slots-to-guests.mjs';
import stripPresentationLists from './2026-12-15-strip-presentation-lists-from-game-rules.mjs';
import backfillClosedOccurrences from './2026-12-15-backfill-closed-occurrences.mjs';
import writeSeriesFromProgram from './2026-12-16-write-series-from-program.mjs';
import materializerSeries from './2026-12-16-materializer-series.mjs';
import reconcileLapsedLegacyHeld from './2026-12-21-reconcile-lapsed-legacy-held.mjs';
import removeRuntimeLaunchLedgers from './2026-12-22-remove-runtime-launch-ledgers.mjs';
import reconcileLapsedLegacyHeldAgain from './2026-12-23-reconcile-lapsed-legacy-held-again.mjs';
import heldReadsClosed from './2026-12-23-held-reads-closed.mjs';
import plannerSeries from './2026-12-30-planner-series.mjs';
import capabilitiesIntoGameManifests from './2026-12-15-capabilities-into-game-manifests.mjs';
import seriesOptions from './2026-12-31-series-options.mjs';
import seriesOnlySince from './2026-12-31-series-only-since.mjs';
import removeWrittenLists from './2026-12-31-remove-written-lists.mjs';
import removeProgramFiles from './2026-12-31-remove-program-files.mjs';
import removeLegacyBackups from './2026-12-31-remove-legacy-backups.mjs';
import removeLegacyPurged from './2026-12-31-remove-legacy-purged.mjs';
import removeLegacySeriesFiles from './2026-12-31-remove-legacy-series-files.mjs';
import removeLegacySeriesFolder from './2026-12-31-remove-legacy-series-folder.mjs';

export const housekeepingSteps = Object.freeze([
  removeAcceptanceTestSeries,
  removeOrphanLaunchLedgers,
  removeDeadRequestReceipts,
  removeDeleteme,
  retireSeriesMigration,
  rosterRefsToParticipantRefs,
  movePeopleOutOfDefinitions,
  anonymousSlotsToGuests,
  stripPresentationLists,
  backfillClosedOccurrences,
  writeSeriesFromProgram,
  materializerSeries,
  reconcileLapsedLegacyHeld,
  removeRuntimeLaunchLedgers,
  reconcileLapsedLegacyHeldAgain,
  heldReadsClosed,
  plannerSeries,
  capabilitiesIntoGameManifests,
  // Phase 10, PR 2: the legacy files go, archived first, once a meeting has closed on this build.
  seriesOptions,
  seriesOnlySince,
  removeWrittenLists,
  removeProgramFiles,
  removeLegacyBackups,
  removeLegacyPurged,
  removeLegacySeriesFiles,
  removeLegacySeriesFolder,
]);
