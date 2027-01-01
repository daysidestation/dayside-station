import { gameIdsOf, stepsOf } from '../../../../games/chess/portable/resumeSlot.mjs';

const KEEP = 12;
/**
 * How many results may wait for the ladder, KEEP or not. Below the 147 results the
 * ladder itself remembers, so that late ones cannot push out all it holds.
 */
const KEEP_RESULTS = 100;

const withoutArchive = ({ ids, steps, result }) => ({ ids, steps, result });

/**
 * GAMES THAT ENDED ON THIS SCREEN, kept until the server has heard and for a
 * while after. The archive is what closes a game on the server, and it is one
 * request: when it alone fails, the server still offers the game as it stood a
 * few plies before the end, and a win can be played, and counted, twice.
 *
 * An entry holds the archive, and the result for the ladder, each until the
 * server says it has it, so the next launch can send it again (the server files
 * and counts a finished game once), and the ids and steps of the game, so its
 * old copy is known for what it is.
 *
 * The newest KEEP games are kept whole. An older one is kept only while the ladder
 * has not taken its result, and then without its archive, which is the large part.
 */
export function createClosedGames({ userId, storage = window.localStorage, logger = null }) {
  const key = `gaming:piano-chess:closed:${userId}`;
  const read = () => {
    try {
      const kept = JSON.parse(storage.getItem(key));
      return Array.isArray(kept) ? kept.filter((entry) => Array.isArray(entry?.ids)) : [];
    } catch { return []; } // unreadable: the same as none
  };
  const trim = (entries) => {
    const newest = entries.slice(-KEEP);
    const waiting = entries.slice(0, -KEEP).filter((entry) => entry.result);
    const room = KEEP_RESULTS - newest.filter((entry) => entry.result).length;
    const lost = waiting.slice(0, -room);
    if (lost.length) logger?.warn?.('chess.closed.results-dropped', { userId, gameIds: lost.map((entry) => entry.ids[0]) });
    return [
      ...waiting.slice(-room).map(withoutArchive),
      ...newest,
    ];
  };
  const write = (entries) => {
    const kept = trim(entries);
    const save = (list) => storage.setItem(key, JSON.stringify(list));
    try { save(kept); } catch (full) {
      // The archives are nearly all of it. A result is small, and is not on file anywhere else.
      try {
        save(kept.map(withoutArchive));
        logger?.warn?.('chess.closed.archives-dropped', { userId, error: full.message });
      } catch (error) {
        logger?.warn?.('chess.closed.save-failed', { userId, error: error.message });
      }
    }
  };
  /** One entry a game: the archive and the result are noted, and received, each on its own. */
  const put = (gameId, facts) => {
    const entries = read();
    const known = entries.find((entry) => entry.ids[0] === gameId) ?? { ids: [gameId], steps: 0 };
    write([...entries.filter((entry) => entry !== known), { ...known, ...facts }]);
  };
  const drop = (gameId, field) => write(read().map((entry) => (entry.ids[0] === gameId ? { ...entry, [field]: undefined } : entry)));
  return {
    /** Call it before the archive is sent. */
    note(archive) {
      if (archive?.game_id) put(archive.game_id, { ids: gameIdsOf(archive), steps: stepsOf(archive), archive });
    },
    /** Call it before the result is sent to the ladder. */
    noteResult(result) {
      if (result?.game_id) put(result.game_id, { result });
    },
    /** The server has the archive on file. */
    received: (gameId) => drop(gameId, 'archive'),
    /** The ladder has the result. */
    resultReceived: (gameId) => drop(gameId, 'result'),
    /** @returns {Array<{archive: object|null, result: object|null}>} what the server has not said it has, oldest first */
    unsent: () => read().filter((entry) => entry.archive || entry.result)
      .map(({ archive = null, result = null }) => ({ archive, result })),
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
