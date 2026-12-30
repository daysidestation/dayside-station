import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";
import { DaysideMediaPath } from "../../../../../frontend/src/lib/api.mjs";
import { subscribeToken } from "../../../../../frontend/src/lib/auth.js";
import { inPhoneApp } from "../../../../../frontend/src/lib/daysideKiosk.js";
import { phoneRefusedWords, signPhoneIn } from "../../../../../frontend/src/lib/phoneSignIn.js";
import LoginScreen from "../../../../../frontend/src/modules/Auth/LoginScreen.jsx";
import GamePlayer from "./GamePlayer.jsx";
import { defaultPersonCard, standaloneGameHost, deviceIdFromLocation, fleetRequestDevice } from "./gameHost.js";
import { standardPads } from "../../../../../frontend/src/lib/input/standardPads.js";
import { getDeviceId } from "../../../../../frontend/src/lib/deviceIdentity.js";
import "./StandaloneGamePage.scss";

/**
 * StandaloneGamePage — one game, full screen, on a phone, TV or browser.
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

/** Ask for landscape full screen on the tap that starts play (phones only honour it then). */
export function enterLandscape(doc = globalThis.document) {
  const el = doc?.documentElement;
  try {
    const req = el?.requestFullscreen?.({ navigationUI: 'hide' });
    Promise.resolve(req)
      .then(() => globalThis.screen?.orientation?.lock?.('landscape'))
      .catch(() => { /* a desktop or an iPhone says no; the page still fits */ });
  } catch { /* not allowed here */ }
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

function StandaloneShell({ library, viewer, onSelectGame, inputEnabled, onExit, params, onRetry }) {
  const game = library.games.find((g) => g.system === params.system && (g.id === params.game || g.slug === params.game)) || null;
  const start = useCallback(() => {
    if (!game) return;
    enterLandscape();
    onSelectGame(game);
  }, [game, onSelectGame]);

  // A TV has no touch screen: A or Start on a gamepad is the Play tap.
  useEffect(() => {
    if (!inputEnabled || !game || viewer?.admitted === false) return undefined;
    let held = true; // ignore a button still down from leaving the last game
    const id = setInterval(() => {
      const pads = standardPads().filter(Boolean);
      const pressed = pads.some((p) => p.buttons?.[0]?.pressed || p.buttons?.[9]?.pressed);
      if (pressed && !held) { clearInterval(id); start(); }
      held = pressed;
    }, 100);
    return () => clearInterval(id);
  }, [inputEnabled, game, viewer, start]);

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
  return (
    <div className="game-standalone" data-input={inputEnabled ? '1' : '0'}>
      {game.coverUrl && <img className="game-standalone__cover" src={DaysideMediaPath(game.coverUrl)} alt="" />}
      <h1 className="game-standalone__title">{game.title || game.id}</h1>
      {viewer?.userId && <p className="game-standalone__who">Playing as {defaultPersonCard(viewer.userId, { viewer }).name}</p>}
      <button type="button" className="game-standalone__play" onClick={start} autoFocus>Play</button>
      <p className="game-standalone__hint">Turn the phone sideways. A Bluetooth or USB gamepad works once the game starts.</p>
    </div>
  );
}

export default function StandaloneGamePage() {
  const params = useParams();
  const navigate = useNavigate();
  const onExit = useCallback(() => {
    if (globalThis.history?.length > 1) navigate(-1);
    else navigate('/');
  }, [navigate]);

  const host = useMemo(() => standaloneGameHost({
    deviceId: meterDeviceFor(),
    // Speak as the named screen only (`?device=`); a plain browser keeps its
    // own id and is admitted by its sign-in.
    requestDevice: fleetRequestDevice(deviceIdFromLocation()),
    unsavable: 'owner',
    chrome: { fullscreenClass: () => 'fitness-emulator-fullscreen game-standalone-fullscreen', onExit },
  }), [onExit]);

  useEffect(() => {
    logger().info('game-player.standalone.mount', { system: params.system, game: params.game, device: host.deviceId });
    return () => logger().info('game-player.standalone.unmount', { system: params.system, game: params.game });
  }, [params.system, params.game, host.deviceId]);

  // The player reads the library as it opens.
  const [visit, setVisit] = useState(0);
  const again = useCallback(() => setVisit(n => n + 1), []);
  const renderShell = useCallback((shellProps) => <StandaloneShell {...shellProps} params={params} onRetry={again} />, [params, again]);

  return (
    <div className="game-standalone-page">
      <GamePlayer key={visit} host={host} renderShell={renderShell} />
    </div>
  );
}
