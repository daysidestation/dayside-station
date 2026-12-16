/**
 * Phase 10: the marker the legacy-file deletes wait on. Its ledger entry
 * records when this build (which reads only the series files) first ran;
 * each delete after it waits until a meeting has closed since then.
 */
import { MARKER_STEP } from './legacyRetirement.mjs';

export default {
  id: MARKER_STEP,
  describe: 'Record when the series files became the only source',
  async run() {
    return { outcome: 'done' };
  },
};
