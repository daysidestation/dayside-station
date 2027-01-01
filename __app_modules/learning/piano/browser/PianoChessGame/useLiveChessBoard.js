import { useCallback, useMemo, useRef } from 'react';
import { INITIAL_FEN } from "../../../../../__capabilities/gaming/portable/rulesets/chess/index.mjs";

/** A whole number from a game id: one deal seed for the game, the same on every screen. */
function seedFor(id) {
  let hash = 2166136261;
  for (const ch of String(id)) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) || 1;
}

/**
 * A live game's snapshot in the shape the chess screen projects from (the same
 * session shape the local authority hands it): the server's move list from the
 * standard start. The board is replayed, never trusted from a FEN.
 */
export function liveSessionFrom(game) {
  if (!game?.id) return null;
  return {
    header: { session_id: game.id, revision: game.revision ?? 0, seed: seedFor(game.id), status: game.state },
    state: {
      initial_fen: INITIAL_FEN,
      history: (game.moves || []).map((m) => ({
        from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}), logical_time: null,
      })),
      undone_history: [],
    },
  };
}

/**
 * The chess screen's authority for a live game: the server holds the board.
 * Not a checkpointed authority (nothing is stored on this screen, so there is
 * no resume to guard; see sessionResumeGuard.test.js), hence not named one.
 *
 * Same surface as useChessAuthority (`session`, `ready`, `move`, `takeback`,
 * `reset`, `abandon`), so the screen plays a live game with the board, chords
 * and rails it already has. A move goes to the server with the ply it was made
 * on and the server's answer is the board; a refusal throws, so the piece stays
 * in the player's hand exactly as a failed local commit does. A live game has
 * no takebacks and no reset: a new game is a new offer.
 */
export function useLiveChessBoard({ game, sendMove }) {
  // The screen lays its board out again for every new session, which puts a piece in the player's hand back. So the same
  // board read again, every few seconds, and a partner who only steps away must stay the same session.
  const board = game?.id ? JSON.stringify([game.id, game.state, (game.moves ?? []).map((m) => [m.from, m.to, m.promotion ?? null])]) : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `board` says everything of `game` that a board is laid out from
  const session = useMemo(() => liveSessionFrom(game), [board]);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const sendRef = useRef(sendMove);
  sendRef.current = sendMove;

  const move = useCallback(async (value) => {
    const ply = sessionRef.current?.state.history.length ?? 0;
    const body = { ply, from: value.from, to: value.to, ...(value.promotion ? { promotion: value.promotion } : {}) };
    const answer = await sendRef.current(body);
    if (answer?.error || !answer?.game) throw new Error(answer?.error || 'no_answer');
    return liveSessionFrom(answer.game);
  }, []);
  const refuse = useCallback(async () => { throw new Error('not in a live game'); }, []);
  const none = useCallback(async () => {}, []);

  return { session, ready: Boolean(session), move, takeback: refuse, reset: refuse, abandon: none, resumeInfo: null };
}

export default useLiveChessBoard;
