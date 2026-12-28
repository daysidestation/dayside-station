// frontend/src/screen-framework/publishers/DeviceStatePublisher.jsx
//
// DeviceStatePublisher — renderless device-state publisher for apps OUTSIDE
// the screen-framework (fitness garage kiosk, piano tablet). Screen-framework
// screens get this wiring from ScreenRenderer + `publishState: true`; other
// kiosk apps mount this once at their root with an explicit device identity,
// and pair it with `usePlayerSessionBinding(() => playerRef.current)` at each
// Player mount. The registry-backed source publishes idle when nothing is
// registered and live play/pause/position when a bound Player is active.
//
// deviceId must be explicit (URL param or served config) — never inferred
// from UA/hostname, or a laptop opening the same route would impersonate the
// kiosk in the fleet.
import React, { useMemo } from 'react';
import { SessionStatePublisher } from './SessionStatePublisher.jsx';
import { createRegistrySessionSource } from "../../../playback/browser/sessions.mjs";
import { getPlayerSessionRegistry } from "../../../playback/browser/sessions.mjs";
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

import { getDeviceId } from '../../../../frontend/src/lib/deviceIdentity.js';
import { useDeviceActivity } from "../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js";
import { useActivityPublisher } from "./activityStore.js";

// Only mount after a route has passed its access and loading boundaries.
// Embedded apps contribute to their surrounding screen's transport.
export function RouteActivity({ appId, label, embedded = false, children, local, deviceId }) {
  useDeviceActivity({schema:'app.running',foreground:true,label:label || appId,payload:{appId}});
  useActivityPublisher(embedded ? null : deviceId ?? getDeviceId(),null,local);
  return children ?? null;
}

export function DeviceStatePublisher({ deviceId, appId, label }) {
  const source = useMemo(() => {
    if (!deviceId) return null;
    try {
      return createRegistrySessionSource({
        registry: getPlayerSessionRegistry(),
        ownerId: deviceId,
      });
    } catch (err) {
      getLogger().child({ component: 'DeviceStatePublisher' }).warn(
        'source-create-failed',
        { deviceId, error: String(err?.message ?? err) },
      );
      return null;
    }
  }, [deviceId]);

  useDeviceActivity(appId ? {schema:"app.running", foreground:true, label:label || appId, payload:{appId}} : null);
  useActivityPublisher(deviceId ?? (appId ? getDeviceId() : null),source);
  if (!deviceId || !source) return null;
  return <SessionStatePublisher deviceId={deviceId} source={source} />;
}

export default DeviceStatePublisher;
