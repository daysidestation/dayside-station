import React, { createContext, useContext, useEffect, useMemo, useReducer, useState } from 'react';
import { useActivityPublisher } from '../publishers/activityStore.js';
import { createRegistrySessionSource, getPlayerSessionRegistry } from '../../../playback/browser/sessions.mjs';
import { subscribeToken } from '../../../../frontend/src/lib/auth.js';
import { deviceActivityReader } from '../../../../frontend/src/lib/deviceActivity/readDeviceActivity.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

const Activity = createContext(null);
export const useStationActivity = () => useContext(Activity);

export function useRegistrySource(deviceId) {
  return useMemo(() => {
    if (!deviceId) return null;
    try {
      return createRegistrySessionSource({ registry: getPlayerSessionRegistry(), ownerId: deviceId });
    } catch (error) {
      getLogger().warn('source-create-failed', { deviceId, error: String(error?.message ?? error) });
      return null;
    }
  }, [deviceId]);
}

export function StationActivity({ ownerId, enabled, source, local, children }) {
  const parent = useStationActivity();
  const id = enabled === true && typeof ownerId === 'string'
    && /^(?:browser:|ephemeral:)?[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(ownerId) ? ownerId : null;
  const registry = useRegistrySource(!parent && source === undefined ? id : null);
  const selected = source === undefined ? registry : source;
  useActivityPublisher(parent ? null : id, selected, local, true);
  const value = useMemo(() => ({ id, source: selected }), [id, selected]);
  return <Activity.Provider value={parent ?? value}>{children}</Activity.Provider>;
}

export function useStationSnapshot() {
  const owner = useStationActivity();
  const [session, changeSession] = useReducer(value => value + 1, 0);
  useEffect(() => subscribeToken(changeSession), []);
  const [frame, setFrame] = useState(null);
  useEffect(() => {
    if (!owner?.id) return;
    const controller = new AbortController();
    const { signal } = controller;
    const reader = deviceActivityReader(owner.id, { signal });
    let timer;
    async function read(since) {
      try {
        const summary = await reader.summary(since);
        if (signal.aborted) return;
        setFrame({ owner, session, status: 'ready', summary });
        timer = setTimeout(() => read(summary.revision), 100);
      } catch (error) {
        if (signal.aborted) return;
        const denied = [401, 403].includes(error.status);
        setFrame({ owner, session, status: denied ? 'denied' : 'unavailable', summary: null });
        if (!denied) timer = setTimeout(read, 5000);
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [owner, session]);
  if (!owner?.id) return { status: 'disabled', summary: null };
  if (frame?.owner !== owner || frame.session !== session) return { status: 'loading', summary: null };
  return { status: frame.status, summary: frame.summary };
}
