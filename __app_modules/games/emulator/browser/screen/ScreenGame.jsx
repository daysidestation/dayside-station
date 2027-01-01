import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { Skeleton } from '@/lib/ui/Skeleton.jsx';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePresentation } from '../../../../../__capabilities/screen-host/browser/runtime.mjs';
import { gameStartFailure } from '@shared-contracts/media/gameStartFailures.mjs';
import { DaysideMediaPath } from '../../../../../frontend/src/lib/api.mjs';
import { sendKeptSaves } from '../core/keptSaves.js';
import GamePlayer from '../player/GamePlayer.jsx';
import { closeCheck, playerOf, screenGameHost } from './screenGameHost.js';
import { ScreenGameActivity } from './ScreenGameActivity.jsx';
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
function Message({ retry, kind, words = gameStartFailure(kind) ?? MESSAGES[kind], leave }) {
  const { title, detail } = words;
  useEffect(() => {
    const id = setTimeout(leave, MESSAGE_MS);
    return () => clearTimeout(id);
  }, [leave]);
  return (
    <div className="screen-game__message" role="alert">
      <h1>{title}</h1>
      <p>{detail}</p>
      {retry && <button type="button" onClick={retry}>Retry</button>}
      <button type="button" autoFocus onClick={leave}>Close</button>
    </div>
  );
}

/** Said to whoever stopped the game from elsewhere, when its save did not reach the server. */
const KEPT = 'The save is still on that screen. It goes to the server later, by itself.';
const KEPT_UNTIL_SENT = 'The save is still on that screen. Send the game there again to save it on the server.';

const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

function problemWith(game, viewer) {
  if (!game) return 'NO_COPY';
  if (viewer?.admitted === false) return 'ROM_REFUSED';
  if (game.saveOwner && !same(game.saveOwner, playerOf({ viewer, game }))) return 'owned';
  return null;
}

function CoverShape() {
  return <div className="screen-game__cover" aria-hidden="true"><Skeleton height="100%" radius={0} /></div>;
}

/** In place of the arcade: the one game, opened once, or the reason it does not open. */
function OneGame({ timing, inputEnabled, catalogId, game, viewer, onSelectGame, onStartFailed, leave }) {
  const problem = problemWith(game, viewer);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (!problem) onSelectGame(game, null, true);
    else if (gameStartFailure(problem)) onStartFailed(problem, { catalogId, title: game?.title });
  }, [problem, game, catalogId, onSelectGame, onStartFailed]);
  if (problem) return <Message kind={problem} leave={leave} />;
  return (
    <div className="screen-game__opening">
      <div className="screen-game__art">
        {inputEnabled && <DataSlot timing={timing} name="game" outcome="loading" placeholder={CoverShape} />}
        {game.coverUrl && <img src={DaysideMediaPath(game.coverUrl)} alt="" />}
      </div>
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
  const [launch, setLaunch] = useState(null);
  const [phase, setPhase] = useState('paused');
  const why = useRef(null);
  const lastSave = useRef(null);
  // A close that is refused, for a save, leaves the game open: the next one has its own reason.
  const closeFor = useCallback(async (reason) => {
    why.current = reason;
    const result = await lifecycle.close();
    if (result === 'blocked') why.current = null;
    return result;
  }, [lifecycle]);
  const stop = useCallback(async () => {
    if (await closeFor('sender') === 'blocked') {
      return { ok: false, code: 'SAVE_FAILED', error: 'The game could not be saved, so it is still open' };
    }
    const { status, code } = lastSave.current ?? {};
    return status === 'deferred' ? { ok: true, note: code === 'game_not_sent' ? KEPT_UNTIL_SENT : KEPT } : undefined;
  }, [closeFor]);
  const leave = useCallback(() => { void lifecycle.close(); }, [lifecycle]);
  useLayoutEffect(() => lifecycle.guard(closeCheck(() => barrier.current)), [lifecycle]);
  const holdUntilSaved = useCallback((save) => {
    barrier.current = save && (async () => {
      lastSave.current = await save();
      if (lastSave.current?.status === 'deferred') void sendKeptSaves();
      return lastSave.current;
    });
  }, []);
  // The id is read once: this page is one screen.
  const host = useMemo(() => screenGameHost({
    leave: () => { setEnded(true); void closeFor('player'); },
    timeUp: () => { void closeFor('time-up'); },
    refused: setRefusal,
    launched: setLaunch,
    playState: setPhase,
    closing: () => why.current ?? (lifecycle.signal.aborted ? 'screen' : null),
  }), [closeFor, lifecycle]);
  const onRead = useCallback((result) => { if (result?.failed) setFailed(true); }, []);
  const findGame = useCallback(library => library.games.find(entry => entry.catalogId === catalogId), [catalogId]);
  const renderShell = useCallback(({ startTiming, inputEnabled, game, selectionKey, viewer, onSelectGame, onStartFailed }) => (ended ? null : (
    <OneGame timing={startTiming} inputEnabled={inputEnabled} key={selectionKey} catalogId={catalogId} game={game} viewer={viewer} onSelectGame={onSelectGame} onStartFailed={onStartFailed} leave={leave} />
  )), [catalogId, ended, leave]);
  return (
    <div className="screen-game">
      {failed || refusal
        ? <Message retry={failed || refusal?.retryable ? () => { setFailed(false); setRefusal(null); } : null} kind="failed" {...(refusal && { words: refusal })} leave={leave} />
        : <>
            {launch && <ScreenGameActivity launch={launch} phase={phase} stop={stop} />}
            <GamePlayer host={host} findGame={findGame} confirmUnsaved={false} onMount={onRead} registerCloseGuard={holdUntilSaved} placeholder={OpeningShape} renderShell={renderShell} />
          </>}
    </div>
  );
}
