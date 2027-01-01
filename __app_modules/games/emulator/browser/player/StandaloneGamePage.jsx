import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";
import { subscribeToken } from "../../../../../frontend/src/lib/auth.js";
import { inPhoneApp } from "../../../../../frontend/src/lib/daysideKiosk.js";
import { phoneRefusedWords, signPhoneIn } from "../../../../../frontend/src/lib/phoneSignIn.js";
import LoginScreen from "../../../../../frontend/src/modules/Auth/LoginScreen.jsx";
import { StandaloneStart } from './StandaloneStart.jsx';
import GamePlayer from "./GamePlayer.jsx";
import { standaloneGameHost, deviceIdFromLocation, fleetRequestDevice } from "./gameHost.js";
import { getDeviceId } from "../../../../../frontend/src/lib/deviceIdentity.js";
import "./StandaloneGamePage.scss";

/**
 * StandaloneGamePage — one game, filling its window, on a phone, TV or browser.
 *
 * GamePlayer with the standalone host: no fingerprint, no coin economy, no
 * household effects (unless a screen effects.yml names opens it, and even then
 * this page grants none). The server decides the rest from the request
 * (EmulatorAccessPolicy): a signed-in person plays as themselves and saves to
 * their own slot; a declared screen (`?device=<id>`) plays anonymous; anyone
 * else is asked to sign in, because the server would not hand them the ROM.
 *
 * The play is always metered: by `?device=` when the page names one, else by
 * this browser's own id.
 */

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'game-player' });
  return _logger;
}

/** A meter id for a browser that is not a named screen: its own device id, colon-free. */
export function meterDeviceFor(location = globalThis.location) {
  const named = deviceIdFromLocation(location);
  if (named) return named;
  try { return getDeviceId().replace(/[^A-Za-z0-9_-]/g, '-'); } catch { return null; }
}

/** The phone signs its pages in by itself (lib/phoneSignIn.js); the library is read again when it has. */
function PhoneNotAdmitted({ onRetry }) {
  useEffect(() => {
    const stop = subscribeToken(onRetry);
    void signPhoneIn();
    return stop;
  }, [onRetry]);
  return (
    <div className="game-standalone game-standalone--missing" role="alert">
      <p>{phoneRefusedWords()}</p>
      <button type="button" onClick={() => { void (signPhoneIn({ asked: true }) ?? onRetry()); }}>Retry</button>
    </div>
  );
}

function StandaloneShell({ startTiming, game, selectionKey, viewer, onSelectGame, inputEnabled, onExit, params, onRetry }) {
  if (viewer?.admitted === false && inPhoneApp()) return <PhoneNotAdmitted onRetry={onRetry} />;
  if (viewer?.admitted === false) {
    return <LoginScreen page onLogin={() => globalThis.location.reload()} />;
  }
  if (!game) {
    return (
      <div className="game-standalone game-standalone--missing" role="alert">
        <p>No game “{params.game}” on {params.system}.</p>
        <button type="button" onClick={onExit}>Back</button>
      </div>
    );
  }
  return inputEnabled ? <StandaloneStart key={selectionKey} timing={startTiming} game={game} viewer={viewer} onSelectGame={onSelectGame} onExit={onExit} onRetry={onRetry} /> : null;
}

export default function StandaloneGamePage({ target, onLeave } = {}) {
  const route = useParams();
  const params = target ?? route;
  const navigate = useNavigate();
  const onExit = useCallback(() => {
    if (onLeave) { onLeave(); return; }
    if (globalThis.history?.length > 1) navigate(-1);
    else navigate('/');
  }, [navigate, onLeave]);

  const [refusal, setRefusal] = useState(null);
  const host = useMemo(() => standaloneGameHost({
    deviceId: meterDeviceFor(),
    // Speak as the named screen only (`?device=`); a plain browser keeps its
    // own id and is admitted by its sign-in.
    requestDevice: fleetRequestDevice(deviceIdFromLocation()),
    unsavable: 'owner',
    onStartRefused: setRefusal,
    onLaunchEnded: (reason) => { if (reason === 'ended') onExit(); },
    chrome: { fullscreenClass: () => 'fitness-emulator-fullscreen game-standalone-fullscreen', onExit },
  }), [onExit]);

  useEffect(() => {
    logger().info('game-player.standalone.mount', { system: params.system, game: params.game, device: host.deviceId });
    return () => logger().info('game-player.standalone.unmount', { system: params.system, game: params.game });
  }, [params.system, params.game, host.deviceId]);

  // The player reads the library as it opens.
  const [visit, setVisit] = useState(0);
  const again = useCallback(() => setVisit(n => n + 1), []);
  const findGame = useCallback(library => library.games.find(g =>
    g.system === params.system && (g.id === params.game || g.slug === params.game)), [params.system, params.game]);
  const renderShell = useCallback((shellProps) => <StandaloneShell {...shellProps} params={params} onRetry={again} />, [params, again]);

  return (
    <div className="game-standalone-page">
      {refusal ? (
        <div className="game-standalone" role="alert">
          <p>{refusal.title}. {refusal.detail}</p>
          <button type="button" onClick={() => setRefusal(null)}>Retry</button>
          <button type="button" onClick={onExit}>Back</button>
        </div>
      ) : (
        <GamePlayer key={`${params.system}/${params.game}/${visit}`} host={host} findGame={findGame} renderShell={renderShell} confirmUnsaved={false} />
      )}
    </div>
  );
}
