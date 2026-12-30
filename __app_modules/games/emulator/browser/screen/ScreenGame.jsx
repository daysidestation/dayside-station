import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePresentation } from '../../../../../__capabilities/screen-host/browser/runtime.mjs';
import { DaysideMediaPath } from '../../../../../frontend/src/lib/api.mjs';
import GamePlayer from '../player/GamePlayer.jsx';
import { closeCheck, playerOf, screenGameHost } from './screenGameHost.js';
import './ScreenGame.scss';

/** How long a message stays before the screen goes back to what it was. */
export const MESSAGE_MS = 8000;

const MESSAGES = {
  missing: { title: 'This game is not on this server', detail: 'It may have been moved or taken out of the games folder.' },
  refused: { title: 'This screen cannot open games yet', detail: 'Sign in here, or send the game to a household screen.' },
  owned: { title: 'This game belongs to one person', detail: 'Its saved game is theirs. Send it with them as the player.' },
  failed: { title: 'The games could not be read', detail: 'The server did not answer. Send the game again in a moment.' },
};

function Message({ kind, leave }) {
  useEffect(() => {
    const id = setTimeout(leave, MESSAGE_MS);
    return () => clearTimeout(id);
  }, [leave]);
  return (
    <div className="screen-game__message" role="alert">
      <h1>{MESSAGES[kind].title}</h1>
      <p>{MESSAGES[kind].detail}</p>
      <button type="button" autoFocus onClick={leave}>Close</button>
    </div>
  );
}

const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

function problemWith(game, viewer) {
  if (!game) return 'missing';
  if (viewer?.admitted === false) return 'refused';
  if (game.saveOwner && !same(game.saveOwner, playerOf({ viewer, game }))) return 'owned';
  return null;
}

/** In place of the arcade: the one game, opened once, or the reason it does not open. */
function OneGame({ catalogId, library, viewer, onSelectGame, leave }) {
  const game = library.games.find((entry) => entry.catalogId === catalogId) ?? null;
  const problem = problemWith(game, viewer);
  const opened = useRef(false);
  useEffect(() => {
    if (problem || opened.current) return;
    opened.current = true;
    onSelectGame(game);
  }, [problem, game, onSelectGame]);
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
  const [ended, setEnded] = useState(false);
  const leave = useCallback(() => { void lifecycle.close(); }, [lifecycle]);
  useLayoutEffect(() => lifecycle.guard(closeCheck(() => barrier.current)), [lifecycle]);
  const holdUntilSaved = useCallback((save) => { barrier.current = save; }, []);
  // The id is read once: this page is one screen.
  const host = useMemo(() => screenGameHost({ leave: () => { setEnded(true); leave(); } }), [leave]);
  const onRead = useCallback((result) => { if (result?.failed) setFailed(true); }, []);
  const renderShell = useCallback(({ library, viewer, onSelectGame }) => (ended ? null : (
    <OneGame catalogId={catalogId} library={library} viewer={viewer} onSelectGame={onSelectGame} leave={leave} />
  )), [catalogId, ended, leave]);
  return (
    <div className="screen-game">
      {failed
        ? <Message kind="failed" leave={leave} />
        : <GamePlayer host={host} onMount={onRead} registerCloseGuard={holdUntilSaved} renderShell={renderShell} />}
    </div>
  );
}
