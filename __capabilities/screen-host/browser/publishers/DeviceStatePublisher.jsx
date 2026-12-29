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
import React from 'react';
import { SessionStatePublisher } from './SessionStatePublisher.jsx';
import { useRegistrySource, useStationActivity } from '../station/StationActivity.jsx';
import { getDeviceId } from '../../../../frontend/src/lib/deviceIdentity.js';
import { useDeviceActivity } from "../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js";
import { useActivityPublisher } from "./activityStore.js";

// Only mount after a route has passed its access and loading boundaries.
// Embedded apps contribute to their surrounding screen's transport.
export function RouteActivity({ appId, label, embedded = false, children, local, deviceId }) {
  useDeviceActivity({schema:'app.running',foreground:true,label:label || appId,payload:{appId}});
  const station = useStationActivity();
  useActivityPublisher(station || embedded ? null : deviceId ?? getDeviceId(),null,local);
  return children ?? null;
}

export function DeviceStatePublisher({ deviceId, appId, label }) {
  const station = useStationActivity();
  const fallback = useRegistrySource(station ? null : deviceId);
  const source = station ? (station.id === deviceId ? station.source : null) : fallback;
  useDeviceActivity(appId ? {schema:"app.running", foreground:true, label:label || appId, payload:{appId}} : null);
  useActivityPublisher(station ? null : deviceId ?? (appId ? getDeviceId() : null),source);
  if (!deviceId || !source) return null;
  return <SessionStatePublisher deviceId={deviceId} source={source} />;
}

export default DeviceStatePublisher;
