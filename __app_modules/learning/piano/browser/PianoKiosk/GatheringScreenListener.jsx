import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { GATHERING_POLL_MS, useGathering, useGatheringOf } from '../../../../../__capabilities/gathering/browser/public.mjs';
import { useLivePresence } from '../../../../games/chess/browser/live.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { forgetGathering, isNewScreen, nameGame, useBoard, useDoor } from './gatheringGame.js';
import { usePianoKioskConfig } from './PianoConfig.jsx';
import { openPianoContent } from './pianoContentOpen.js';
import { usePianoMidi } from './PianoMidiContext.jsx';
import { usePianoPlayback } from './usePianoPlayback.js';
import { usePianoUser } from './PianoUserContext.jsx';

let cachedLogger;
const logger = () => (cachedLogger ||= getLogger().child({ component: 'piano-gathering' }));

/** The live chess game as the piano's own games know it. */
const LIVE_CHESS = 'chess-live';
/** The result of a game that is over stays open until somebody puts it away. Nobody is playing any more. */
const goesOn = ({ activity }) => activity.view.state !== 'over';

/**
 * Sends the piano where its gathering wants it: to the game, or to the score of a lesson.
 *
 * It follows the gathering that has the player in it. A browser that only shows the piano's page has no `deviceId`, and
 * follows nothing.
 */
export default function GatheringScreenListener({ deviceId }) {
  const { currentUser: person } = usePianoUser();
  const { id, read, lookAgain } = useGatheringOf({ person, screenId: deviceId, goesOn });
  return id ? <InGathering key={`${id} ${person}`} id={id} person={person} deviceId={deviceId} onRead={read} onOver={lookAgain} /> : null;
}

function InGathering({ id, person, deviceId, onRead, onOver }) {
  const { gathering, status, act, seen } = useGathering({ id, as: { person }, screenId: deviceId });
  const open = useOpenScreen();
  const door = useDoor();
  const board = useBoard();
  const screen = gathering?.screen ?? null;
  const chess = screen?.open === LIVE_CHESS ? screen : null;
  // A game that is over is not opened again. Its result stays where it is on the screen now.
  const over = Boolean(chess) && !goesOn(gathering);
  useEffect(() => { if (gathering) onRead(gathering); }, [gathering, onRead]);

  const { gameId = null, learnerId = null, paid = false } = (!over && chess) || {};
  useEffect(() => { nameGame(gameId ? { gameId, learnerId, paid } : null, id); }, [id, gameId, learnerId, paid]);
  useEffect(() => () => nameGame(null), []);

  // Each time an activity comes to the screen it has a new number. Whoever has gone somewhere else since stays there.
  useEffect(() => {
    if (!screen || over || !isNewScreen(id, screen.number)) return;
    logger().info('piano.gathering.screen', { gatheringId: id, open: screen.open, number: screen.number });
    open(screen);
  }, [id, screen, over, open]);

  // What the station does not know yet is said again with every read, so a message that got lost is no harm.
  // Another piano with the same player may say the opposite, so this one does not repeat itself faster than it reads.
  const saying = useRef(false);
  const said = useRef({ ready: null, at: 0 });
  useEffect(() => {
    const say = (ask) => {
      if (saying.current) return;
      saying.current = true;
      void ask().finally(() => { saying.current = false; });
    };
    if (!screen) return;
    const mine = gathering.attendees.find((each) => each.id === gathering.you.attendeeId);
    const ready = !chess || { open: true, locked: false }[door];
    const repeats = said.current.ready === ready && Date.now() - said.current.at < GATHERING_POLL_MS;
    if (ready !== undefined && mine.ready !== ready && !repeats && !saying.current) {
      said.current = { ready, at: Date.now() };
      say(() => seen({ ready }));
    } else if (chess && !chess.paid && board === chess.gameId) say(() => act({ type: 'paid' }));
  }, [gathering, screen, chess, door, board, act, seen]);

  // The board says itself that its player is there. Before it, at the lock or the exercise, this does, or chess would end the
  // game of somebody who stays away too long.
  const beat = useCallback((type) => act({ type }), [act]);
  const held = Boolean(gameId) && door !== null && board !== gameId && gathering.activity.view.state === 'playing';
  useLivePresence({ gameId, by: learnerId, active: held, act: beat });

  useEffect(() => {
    if (status !== 'over') return;
    forgetGathering(id);
    onOver();
  }, [id, status, onOver]);
  return null;
}

/** Opens what the gathering names. Whatever was playing is silent first, as with any other open from elsewhere. */
function useOpenScreen() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { basePath } = usePianoKioskConfig();
  const { setPlaying, setVideoActive } = usePianoPlayback();
  const { sendPanic } = usePianoMidi();
  const here = useRef(pathname);
  here.current = pathname;
  return useCallback((screen) => {
    const chess = `${basePath}/games/${LIVE_CHESS}`;
    // Already there, where the lock, the exercise or the board follows the gathering by itself.
    if (screen.open === LIVE_CHESS && here.current === chess) return;
    setPlaying(false);
    setVideoActive(false);
    sendPanic?.();
    if (screen.open === LIVE_CHESS) {
      navigate(chess, screen.paid ? { state: { paidMatch: { gameId: LIVE_CHESS, learnerId: screen.learnerId } } } : undefined);
    } else if (screen.open === 'score') {
      openPianoContent({ contentId: screen.contentId, basePath, navigate });
    } else {
      logger().warn('piano.gathering.screen-unknown', { open: screen.open });
    }
  }, [basePath, navigate, sendPanic, setPlaying, setVideoActive]);
}
