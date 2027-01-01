import {
  DEFAULT_RESUME_MAX_DAYS, markAbandoned, recordIntoSlot, selectResumable, slotForUpdate,
} from '../../portable/resumeSlot.mjs';

/**
 * Which unfinished chess game a player picks up again.
 *
 * The server holds the answer, not the tablet: a reload, a cleared
 * localStorage, a crash or a deploy mid-game must never cost a child their
 * position. See `shared/gaming/rulesets/chess/resumeSlot.mjs` for the rules and
 * the incident this exists for.
 *
 * Writes for one player are serialised. Progress saves are debounced on the
 * client but a beacon on page-hide can land beside one, and a read-modify-write
 * on one file would otherwise lose the later of the two.
 *
 * `readSlot` is for offering a game and may answer a file it cannot read with
 * nothing. `readSlotForUpdate` feeds a save: it answers `{ found, value }`, where
 * `found: false` means there is no file, and throws when there is one it cannot
 * read. `record` and `abandon` throw when the slot on file cannot be used or the
 * new one was not written; the file is then as it was.
 */
export function createChessResumeService({
  readSlot, readSlotForUpdate, writeSlot, readConfig = async () => ({}), logger = null, now = () => new Date(),
}) {
  const queues = new Map();
  const serial = (userId, work) => {
    const run = (queues.get(userId) || Promise.resolve()).catch(() => {}).then(work);
    queues.set(userId, run);
    return run;
  };

  const loadSlot = async (userId) => {
    let entry;
    try { entry = await readSlotForUpdate(userId); } catch (cause) {
      throw new Error(`the unfinished games on file cannot be read (${cause.code ?? cause.name}); they were not changed`, { cause });
    }
    return slotForUpdate(entry);
  };
  const saveSlot = async (userId, slot) => {
    if (await writeSlot(userId, slot) === false) throw new Error('the unfinished game was not saved');
  };

  const maxDaysFor = async (userId) => {
    const config = await readConfig(userId);
    const raw = config?.resume_max_days;
    return raw === undefined || raw === null || raw === '' || !Number.isFinite(Number(raw))
      ? DEFAULT_RESUME_MAX_DAYS
      : Number(raw);
  };

  return {
    /** File a progress save or an archive. Guests have no profile and are not resumed. */
    record(record) {
      const userId = record?.user_id;
      if (!userId) return Promise.resolve({ applied: false, reason: 'guest' });
      return serial(userId, async () => {
        const result = recordIntoSlot(await loadSlot(userId), record, now());
        if (!result.applied) return { applied: false, reason: result.reason, state: result.state };
        await saveSlot(userId, result.slot);
        logger?.debug?.('chess.resume.recorded', {
          userId, gameId: record.game_id, state: result.state, plies: record.move_count ?? null,
        });
        return { applied: true, state: result.state };
      });
    },

    abandon(userId, gameId) {
      return serial(userId, async () => {
        const result = markAbandoned(await loadSlot(userId), gameId);
        if (result.applied) {
          await saveSlot(userId, result.slot);
          logger?.info?.('chess.resume.abandoned', { userId, gameId });
        }
        return { applied: result.applied };
      });
    },

    async resumable(userId) {
      const [slot, maxDays] = await Promise.all([readSlot(userId), maxDaysFor(userId)]);
      const pick = selectResumable(slot, { now: now(), maxDays });
      return { game: pick, window_days: maxDays };
    },
  };
}

export default createChessResumeService;
