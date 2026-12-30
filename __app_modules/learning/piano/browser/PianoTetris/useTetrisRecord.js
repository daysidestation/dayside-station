import { useEffect, useMemo, useRef } from 'react';
import { isPersistentUser } from '../PianoKiosk/pianoUser.js';
import { createPianoGameClient } from '../game-platform/api/createPianoGameClient.js';

export const GAME_ID = 'tetris';

let runCounter = 0;
function newRunId() {
  runCounter += 1;
  return globalThis.crypto?.randomUUID?.() ?? `${GAME_ID}-${Date.now().toString(36)}-${runCounter}`;
}

/**
 * Files each finished game once, for the weekly Tetris contest. The game
 * belongs to whoever was playing when the first piece fell, whoever is picked
 * by the end. A guest's game, and one left before the stack reached the top,
 * is not filed.
 */
export function useTetrisRecord({ phase, score, linesCleared, level, learnerId, logger }) {
  const client = useMemo(() => createPianoGameClient(GAME_ID, { logger }), [logger]);
  const latest = useRef(null);
  latest.current = { score, linesCleared, level, learnerId };
  const run = useRef(null);

  useEffect(() => {
    if (phase === 'PLAYING') {
      run.current = { id: newRunId(), owner: latest.current.learnerId };
      return;
    }
    const finished = run.current;
    run.current = null;
    if (phase !== 'GAME_OVER' || !finished || !isPersistentUser(finished.owner)) return;
    const { score: points, linesCleared: lines, level: reached } = latest.current;
    const record = {
      game_id: finished.id, result: 'loss', completed: true, ranked: false,
      played_on: new Date().toISOString().slice(0, 10), score: points, lines, level: reached + 1,
    };
    Promise.resolve(client.saveGame(finished.owner, record)).then((response) => {
      if (response) logger.info('tetris.saved', { gameId: finished.id, score: points, lines });
      else logger.warn('tetris.save-failed', { gameId: finished.id, score: points, lines });
    });
  }, [phase, client, logger]);
}

export default useTetrisRecord;
