import { useContext, useMemo, useRef, useState } from 'react';
import { LiveMatch, PianoActivity, PianoContext, PianoGameLeave, usePianoActivity } from './PianoActivity.jsx';
import { getGameEntry } from './gameRegistry.js';

// Kiosk rematches remount the game. Direct launches can restart in place.
function GameRun({ gameId, phase, title }) {
  const [run, setRun] = useState({ number: 0, finished: false });
  const finished = phase === 'result';
  if (finished !== run.finished) setRun({ number: run.number + (finished ? 0 : 1), finished });
  return <GameEntry key={run.number} gameId={gameId} phase={phase} title={title} />;
}

function GameEntry({ gameId, phase, title }) {
  const game = useContext(LiveMatch);
  const leave = useContext(PianoGameLeave);
  // The host makes this function anew on every render; the report is the same for all of them.
  const leaving = useRef(leave);
  leaving.current = leave;
  const leavable = !!leave;
  // A game that is over has nothing left to lose.
  const controls = useMemo(() => leavable && [{ id: 'leave', label: 'Leave game', ...(phase !== 'result' && { confirm: true }), run: () => { leaving.current?.(); } }],
    [leavable, phase]);
  const turn = game?.state === 'playing' && ({w:'White',b:'Black'})[game.turn];
  usePianoActivity('game.session', useMemo(() => ({
    gameId, phase, title, platform: 'Piano', ...(turn && {turn}),
  }), [gameId, phase, title, turn]), title, game?.id, { stays: phase !== 'result', controls });
  return null;
}

export function PianoGameActivity({ gameId, phase }) {
  const { parentId } = useContext(PianoContext);
  const entry = getGameEntry(gameId);
  if (!entry?.label || entry.practice) return null;
  const game = ['countdown', 'playing', 'paused', 'result'].includes(phase)
    ? <GameRun key={gameId} gameId={gameId} title={entry.label} phase={phase} /> : null;
  return parentId ? game : <PianoActivity mode="games">{game}</PianoActivity>;
}
