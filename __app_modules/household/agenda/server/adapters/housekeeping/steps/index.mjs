/**
 * Housekeeping steps, in the order they run. Append only: a step's id is its
 * record. A step whose every household records it done (or noop) may have its
 * code deleted; its ledger entry stays, so it never runs again, and its
 * archive still expires by the date the entry carries. The one-way steps of
 * 2026-12-14 to 2026-12-30 went that way in Phase 10's PR 3.
 */
import capabilitiesIntoGameManifests from './2026-12-15-capabilities-into-game-manifests.mjs';
import seriesOptions from './2026-12-31-series-options.mjs';
import seriesOnlySince from './2026-12-31-series-only-since.mjs';
import removeWrittenLists from './2026-12-31-remove-written-lists.mjs';
import removeProgramFiles from './2026-12-31-remove-program-files.mjs';
import removeLegacyBackups from './2026-12-31-remove-legacy-backups.mjs';
import removeLegacyPurged from './2026-12-31-remove-legacy-purged.mjs';
import removeLegacySeriesFiles from './2026-12-31-remove-legacy-series-files.mjs';
import removeLegacySeriesFolder from './2026-12-31-remove-legacy-series-folder.mjs';
import declareGameCapabilities from './2026-12-16-declare-game-capabilities.mjs';

export const housekeepingSteps = Object.freeze([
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
  // Phase 11, PR B: every game manifest declares its capabilities (after the step above that wrote them).
  declareGameCapabilities,
]);
