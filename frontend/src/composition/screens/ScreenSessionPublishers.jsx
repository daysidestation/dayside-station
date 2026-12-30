import React, { useEffect, useMemo, useState } from 'react';
import { useStationOwner } from '../../../../__capabilities/screen-host/browser/station.mjs';
import { getActionBus } from "../../../../__capabilities/screen-host/browser/input.mjs";
import getLogger from '../../lib/logging/Logger.js';
import { wsService } from '../../services/WebSocketService.js';
import { CommandAckPublisher, SCREEN_COMMAND_CAPABILITIES } from "../../../../__capabilities/screen-host/browser/publishers.mjs";
import { SessionStatePublisher, useActivityPublisher, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';

// Loaded on demand: a page that takes no commands never asks which games it runs.
const gameModule = () => import('../../../../__app_modules/games/emulator/browser/runtimes.mjs');

const FIRST_PAUSE_MS = 5_000;
const LONGEST_PAUSE_MS = 5 * 60_000;

/**
 * Asks which games this browser runs until somebody knows: after a longer pause each time, and at once when the
 * connection to the station comes back. A screen that says none is offered for none.
 * @returns {() => void} stop
 */
function learnGames(onKnown) {
  let done = false, asking = false, away = false, keptSent = false, pause = FIRST_PAUSE_MS, timer = null;
  const stop = () => { done = true; clearTimeout(timer); offStatus(); };
  const ask = async () => {
    if (done || asking) return;
    asking = true;
    clearTimeout(timer);
    const games = await gameModule().then(({ gameRuntimes, sendKeptSaves }) => {
      // Saves of a game that was closed here while the server was away, and the page loaded again since.
      if (!keptSent) { keptSent = true; void sendKeptSaves(); }
      return gameRuntimes();
    }).catch((error) => {
      getLogger().child({ component: 'ScreenSessionPublishers' }).warn('screen.games.unknown', { error: error?.message });
      return null;
    });
    asking = false;
    if (done) return;
    if (games) { stop(); onKnown(games); return; }
    timer = setTimeout(ask, pause);
    pause = Math.min(pause * 2, LONGEST_PAUSE_MS);
  };
  const offStatus = wsService.onStatusChange(({ connected }) => {
    if (connected && away) void ask();
    away = !connected;
  });
  void ask();
  return stop;
}

/** What the framework takes, with the games this browser runs once they are known. The same object until then. */
function useScreenCapabilities(asking) {
  const [capabilities, setCapabilities] = useState(SCREEN_COMMAND_CAPABILITIES);
  useEffect(() => (asking ? learnGames((games) => {
    if (games.length) setCapabilities({ ...SCREEN_COMMAND_CAPABILITIES, games });
  }) : undefined), [asking]);
  return capabilities;
}

/**
 * ScreenSessionPublishers — Mounts the per-screen WS publishers based on the
 * screen's `websocket:` YAML block. Two independent publishers, two gates:
 *   - CommandAckPublisher mounts when `commands: true`. Required for backend
 *     WS-first dispatch to confirm delivery and avoid the URL-reload steamroll.
 *   - SessionStatePublisher mounts when `publishState: true`. Used for live
 *     session-state hand-off.
 */
export function ScreenSessionPublishers({ wsConfig, screenId, source }) {
  const bus = useMemo(() => getActionBus(), []);
  const deviceId = wsConfig?.guardrails?.device;
  const publishing = wsConfig?.publishState === true && deviceId;
  useDeviceActivity(publishing && screenId ? {
    schema:'app.running',foreground:true,label:screenId,payload:{appId:'screen',mode:screenId},
  } : null);
  const station = useStationOwner();
  useActivityPublisher(station ? null : publishing || null, source);
  const wantsAck = Boolean(deviceId) && wsConfig?.commands === true;
  const capabilities = useScreenCapabilities(wantsAck);
  if (!deviceId) return null;

  const wantsState = wsConfig?.publishState === true;
  if (!wantsAck && !wantsState) return null;

  return (
    <>
      {wantsAck   && <CommandAckPublisher  deviceId={deviceId} actionBus={bus} capabilities={capabilities} />}
      {wantsState && <SessionStatePublisher deviceId={deviceId} />}
    </>
  );
}

export default ScreenSessionPublishers;
