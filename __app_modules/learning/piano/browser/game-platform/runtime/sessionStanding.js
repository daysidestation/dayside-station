/**
 * WHAT A SAVED BOARD GAME HAS ALREADY COST ITS PLAYER, kept beside the
 * checkpoint that `<namespace>:active:<user>` names: whether it is still
 * ranked, and (chess) the help it took. The checkpoint holds the moves alone,
 * so without this a reload turns an offline or over-helped game into a normal
 * one, and its win can take a weekly gem for good.
 *
 * One entry per player, for the session it names. A session it does not name
 * (a new game, or a checkpoint older than this) reads as null: nothing noted.
 */
export function createSessionStanding({ namespace, userId, logger = null, storage = window.localStorage }) {
  const key = `${namespace}:standing:${userId}`;
  return {
    read(sessionId) {
      if (!sessionId) return null;
      try {
        const kept = JSON.parse(storage.getItem(key));
        return kept?.session_id === sessionId ? kept : null;
      } catch { return null; } // unreadable: the same as none
    },
    /** A full store must not stop the game, so a failure is logged and play goes on. */
    write(sessionId, standing) {
      if (!sessionId) return;
      try {
        storage.setItem(key, JSON.stringify({ session_id: sessionId, ...standing }));
      } catch (error) {
        logger?.warn?.('game.standing.save-failed', { namespace, sessionId, error: error.message });
      }
    },
  };
}

export default createSessionStanding;
