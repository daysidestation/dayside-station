import React, { useMemo } from 'react';
import { useStationOwner } from '../../../../__capabilities/screen-host/browser/station.mjs';
import { getActionBus } from "../../../../__capabilities/screen-host/browser/input.mjs";
import { CommandAckPublisher }   from "../../../../__capabilities/screen-host/browser/publishers.mjs";
import { SessionStatePublisher, useActivityPublisher, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';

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
  if (!deviceId) return null;

  const wantsAck = wsConfig?.commands === true;
  const wantsState = wsConfig?.publishState === true;
  if (!wantsAck && !wantsState) return null;

  return (
    <>
      {wantsAck   && <CommandAckPublisher  deviceId={deviceId} actionBus={bus} />}
      {wantsState && <SessionStatePublisher deviceId={deviceId} />}
    </>
  );
}

export default ScreenSessionPublishers;
