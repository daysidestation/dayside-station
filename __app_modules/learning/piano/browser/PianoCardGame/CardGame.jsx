import { useMemo } from 'react';
import { PianoGameActivity } from '../PianoGameActivity.jsx';
import GamingRuntime from "../../../../../__capabilities/gaming/browser/platform/runtime/GamingRuntime.jsx";
import { GAMING_PRESENTERS } from "../../../../../frontend/src/composition/gaming/presenterRegistry.js";
import { createPianoChordProvider } from '../challenge/provider/createPianoChordProvider.jsx';
import { usePianoMidi, usePianoMidiNotes } from '../PianoKiosk/PianoMidiContext.jsx';
import { resolvePianoPlayerName } from '../game-platform/identity/playerName.js';
import { resolveCardGameUserId } from './cardGameIdentity.js';

export function CardGameActivity({ session }) {
  const phase = { active: 'playing', complete: 'result' }[session.status];
  return <PianoGameActivity gameId="card-game" phase={phase} />;
}

/** Card Game composition adapter; content-provided content/rules stay in YAML and Piano owns challenge grading. */
export function CardGame({ currentUser = null, playerName = null, onDeactivate = null }) {
  // The explicit user query mirrors GamingApp, letting readiness checks use
  // the supported guest identity without changing normal kiosk identity.
  const queryUserId = useMemo(() => new URLSearchParams(window.location.search).get('user'), []);
  const userId = resolveCardGameUserId(currentUser, queryUserId);
  const displayName = resolvePianoPlayerName(currentUser, playerName);
  const participants = useMemo(
    () => [{ user_id: userId, display_name: displayName, role: 'player' }],
    [displayName, userId],
  );
  const providers = useMemo(
    () => [createPianoChordProvider({ useNotes: usePianoMidiNotes, useConnection: usePianoMidi })],
    [],
  );
  return (
    <GamingRuntime
      SessionActivity={CardGameActivity}
      gameId="card-game"
      surfaceId="piano"
      participants={participants}
      providers={providers}
      presenters={GAMING_PRESENTERS}
      onClose={onDeactivate}
    />
  );
}

export default CardGame;
