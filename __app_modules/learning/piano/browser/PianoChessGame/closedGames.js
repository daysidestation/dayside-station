import { gameIdsOf, stepsOf } from '../../../../games/chess/portable/resumeSlot.mjs';

const KEEP = 12;

/**
 * GAMES THAT ENDED ON THIS SCREEN, kept until the server has heard and for a
 * while after. The archive is what closes a game on the server, and it is one
 * request: when it alone fails, the server still offers the game as it stood a
 * few plies before the end, and a win can be played, and counted, twice.
 *
 * An entry holds the archive itself until the server says it is on file, so the
 * next launch can send it again (the server files a finished game once), and
 * the ids and steps of the game, so its old copy is known for what it is.
 */
export function createClosedGames({ userId, storage = window.localStorage, logger = null }) {
  const key = `gaming:piano-chess:closed:${userId}`;
  const read = () => {
    try {
      const kept = JSON.parse(storage.getItem(key));
      return Array.isArray(kept) ? kept.filter((entry) => Array.isArray(entry?.ids)) : [];
    } catch { return []; } // unreadable: the same as none
  };
  const write = (entries) => {
    try { storage.setItem(key, JSON.stringify(entries.slice(-KEEP))); } catch (error) {
      logger?.warn?.('chess.closed.save-failed', { userId, error: error.message });
    }
  };
  return {
    /** Call it before the archive is sent. */
    note(archive) {
      if (!archive?.game_id) return;
      write([...read().filter((entry) => entry.ids[0] !== archive.game_id), { ids: gameIdsOf(archive), steps: stepsOf(archive), archive }]);
    },
    /** The server has it on file. */
    received(gameId) {
      write(read().map((entry) => (entry.ids[0] === gameId ? { ids: entry.ids, steps: entry.steps } : entry)));
    },
    unsent: () => read().map((entry) => entry.archive).filter(Boolean),
    /**
     * Is this server copy a game that ended here? One continued elsewhere past
     * that point is not, nor is one the household pinned as it stood.
     */
    covers(record, { pinned = false } = {}) {
      const ids = gameIdsOf(record);
      const steps = stepsOf(record);
      return read().some((entry) => entry.ids.some((id) => ids.includes(id)) && (pinned ? entry.steps > steps : entry.steps >= steps));
    },
  };
}

export default createClosedGames;
