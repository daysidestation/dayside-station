import { dirname } from 'node:path';
import { getLinkStatsIfPresent } from '#system/utils/FileIO.mjs';
import { STATE, isSupportedResumeSlot } from '../../../portable/resumeSlot.mjs';

const relative = 'apps/chess/resume';

// The portable reducer supplies the next set of games, including pruning.
// Only carry metadata forward on games it retained under the same identity.
function retainFields(before, next) {
  const games = { ...next.games };
  for (const [id, entry] of Object.entries(games)) {
    const prior = before?.games[id];
    if (!prior || prior === entry) continue;
    games[id] = { ...prior, ...entry, record: { ...prior.record, ...entry.record } };
    if (entry.state !== STATE.SUPERSEDED) delete games[id].superseded_by;
  }
  return { ...before, ...next, games };
}

export function createChessResumeStore({ dataService }) {
  const { user } = dataService;
  return {
    readSlot: userId => user.read(relative, userId),

    // Called inside the per-player queue. Keep the synchronous read, decision
    // and replacement together. The pin tool remains a separate offline writer.
    updateSlot(userId, change) {
      let before;
      try {
        const file = user.resolvePath(relative, userId);
        const entry = getLinkStatsIfPresent(file);
        if ((entry && !entry.isFile()) || getLinkStatsIfPresent(dirname(file))?.isSymbolicLink()
          || getLinkStatsIfPresent(file.replace(/\.yml$/, '.yaml'))) throw new Error('Conflicting slot path');
        const { found, value } = user.readStrictEntry(relative, userId);
        if (found !== Boolean(entry) || (found && !isSupportedResumeSlot(value, userId))) throw new Error('Invalid slot');
        before = found ? value : null;
      } catch {
        // A parser error can include a player's record.
        throw new Error('Cannot update chess resume. Restore one readable resume.yml for this player.');
      }
      const result = change(before);
      if (!result.applied) return result;
      if (!isSupportedResumeSlot(result.slot, userId)) throw new Error('Invalid chess resume update');
      const slot = retainFields(before, result.slot);
      const status = user.writeAtomicResult(relative, slot, userId);
      if (status === 'saved-unflushed') throw new Error('Chess resume replaced but directory flush failed. Verify the slot.');
      if (status !== 'saved') throw new Error('Chess resume save failed');
      return { ...result, slot };
    },
  };
}
