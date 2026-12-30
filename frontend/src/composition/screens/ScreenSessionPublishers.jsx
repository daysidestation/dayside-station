import React, { useEffect, useMemo, useState } from 'react';
import { useStationOwner } from '../../../../__capabilities/screen-host/browser/station.mjs';
import { getActionBus } from "../../../../__capabilities/screen-host/browser/input.mjs";
import getLogger from '../../lib/logging/Logger.js';
import { CommandAckPublisher, SCREEN_COMMAND_CAPABILITIES } from "../../../../__capabilities/screen-host/browser/publishers.mjs";
import { SessionStatePublisher, useActivityPublisher, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';

// Loaded on demand: a page that takes no commands never asks which games it runs.
const askGames = () => import('../../../../__app_modules/games/emulator/browser/runtimes.mjs').then(({ gameRuntimes, sendKeptSaves }) => {
  // Saves of a game that was closed here while the server was away, and the page loaded again since.
  void sendKeptSaves();
  return gameRuntimes();
});

/** What the framework takes, with the games this browser runs once they are known. The same object until then. */
function useScreenCapabilities(asking) {
  const [capabilities, setCapabilities] = useState(SCREEN_COMMAND_CAPABILITIES);
  useEffect(() => {
    if (!asking) return undefined;
    let mounted = true;
    askGames().then((games) => {
      if (mounted && games.length) setCapabilities({ ...SCREEN_COMMAND_CAPABILITIES, games });
    }).catch((error) => getLogger().child({ component: 'ScreenSessionPublishers' }).warn('screen.games.unknown', { error: error?.message }));
    return () => { mounted = false; };
  }, [asking]);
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
