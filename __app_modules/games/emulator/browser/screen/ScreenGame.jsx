import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePresentation } from '../../../../../__capabilities/screen-host/browser/runtime.mjs';
import { gameStartFailure } from '@shared-contracts/media/gameStartFailures.mjs';
import { DaysideMediaPath } from '../../../../../frontend/src/lib/api.mjs';
import GamePlayer from '../player/GamePlayer.jsx';
import { closeCheck, playerOf, screenGameHost } from './screenGameHost.js';
import { OpeningShape } from './ScreenGameShape.jsx';
import './ScreenGame.scss';

/** How long a message stays before the screen goes back to what it was. */
export const MESSAGE_MS = 8000;

const MESSAGES = {
  owned: { title: 'This game belongs to one person', detail: 'Its saved game is theirs. Send it with them as the player.' },
  failed: { title: 'The games could not be read', detail: 'The server did not answer. Send the game again in a moment.' },
};

/**
 * @param {object} props
 * @param {string} [props.kind]  a code of gameStartFailures.mjs, or a kind above, which only this screen says
 * @param {{ title: string, detail: string }} [props.words]  the words themselves
 */
function Message({ kind, words = gameStartFailure(kind) ?? MESSAGES[kind], leave }) {
  const { title, detail } = words;
  useEffect(() => {
    const id = setTimeout(leave, MESSAGE_MS);
    return () => clearTimeout(id);
  }, [leave]);
  return (
    <div className="screen-game__message" role="alert">
      <h1>{title}</h1>
      <p>{detail}</p>
      <button type="button" autoFocus onClick={leave}>Close</button>
    </div>
  );
}

const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

function problemWith(game, viewer) {
  if (!game) return 'NO_COPY';
  if (viewer?.admitted === false) return 'ROM_REFUSED';
  if (game.saveOwner && !same(game.saveOwner, playerOf({ viewer, game }))) return 'owned';
  return null;
}

/** In place of the arcade: the one game, opened once, or the reason it does not open. */
function OneGame({ catalogId, library, viewer, onSelectGame, onStartFailed, leave }) {
  const game = library.games.find((entry) => entry.catalogId === catalogId) ?? null;
  const problem = problemWith(game, viewer);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (!problem) onSelectGame(game);
    else if (gameStartFailure(problem)) onStartFailed(problem, { catalogId, title: game?.title });
  }, [problem, game, catalogId, onSelectGame, onStartFailed]);
  if (problem) return <Message kind={problem} leave={leave} />;
  return (
    <div className="screen-game__opening">
      {game.coverUrl && <img src={DaysideMediaPath(game.coverUrl)} alt="" />}
      <h1>{game.title || game.id}</h1>
    </div>
  );
}

/**
 * ScreenGame: `app:game/<catalog id>`, one game on a screen for the player it was sent for.
 *
 * It hosts GamePlayer with no arcade around it, and holds the screen until the last save is answered: closing asks
 * the running game to save first, and stays when the save is refused, so the game keeps its message.
 *
 * @param {object} props
 * @param {string} props.game  the game's catalogue id
 */
export function ScreenGame({ game: catalogId }) {
  const { lifecycle } = usePresentation();
  const barrier = useRef(null);
  const [failed, setFailed] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const [ended, setEnded] = useState(false);
  const why = useRef(null);
  // A close that is refused, for a save, leaves the game open: the next one has its own reason.
  const closeFor = useCallback(async (reason) => {
    why.current = reason;
    if (await lifecycle.close() === 'blocked') why.current = null;
  }, [lifecycle]);
  const leave = useCallback(() => { void lifecycle.close(); }, [lifecycle]);
  useLayoutEffect(() => lifecycle.guard(closeCheck(() => barrier.current)), [lifecycle]);
  const holdUntilSaved = useCallback((save) => { barrier.current = save; }, []);
  // The id is read once: this page is one screen.
  const host = useMemo(() => screenGameHost({
    leave: () => { setEnded(true); void closeFor('player'); },
    timeUp: () => { void closeFor('time-up'); },
    refused: setRefusal,
    closing: () => why.current ?? (lifecycle.signal.aborted ? 'screen' : null),
  }), [closeFor, lifecycle]);
  const onRead = useCallback((result) => { if (result?.failed) setFailed(true); }, []);
  const renderShell = useCallback(({ library, viewer, onSelectGame, onStartFailed }) => (ended ? null : (
    <OneGame catalogId={catalogId} library={library} viewer={viewer} onSelectGame={onSelectGame} onStartFailed={onStartFailed} leave={leave} />
  )), [catalogId, ended, leave]);
  return (
    <div className="screen-game">
      {failed || refusal
        ? <Message kind="failed" {...(refusal && { words: refusal })} leave={leave} />
        : <GamePlayer host={host} onMount={onRead} registerCloseGuard={holdUntilSaved} placeholder={OpeningShape} renderShell={renderShell} />}
    </div>
  );
}
