import { useEffect, useReducer, useState } from 'react';
import { subscribeToken } from '../auth.js';
import { deviceActivityReader } from './readDeviceActivity.js';

// Both the station and its remote inspector read the same viewer-filtered projection.
export function useDeviceSnapshot(deviceId) {
  const [session, changeSession] = useReducer(value => value + 1, 0);
  useEffect(() => subscribeToken(changeSession), []);
  const [frame, setFrame] = useState(null);
  useEffect(() => {
    if (!deviceId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const reader = deviceActivityReader(deviceId, { signal });
    let timer;
    async function read(since) {
      try {
        const summary = await reader.summary(since);
        if (signal.aborted) return;
        setFrame({ deviceId, session, status: 'ready', summary });
        timer = setTimeout(() => read(summary.revision), 100);
      } catch (error) {
        if (signal.aborted) return;
        const denied = [401, 403].includes(error.status);
        setFrame({ deviceId, session, status: denied ? 'denied' : 'unavailable', summary: null });
        if (!denied) timer = setTimeout(read, 5000);
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [deviceId, session]);
  if (!deviceId) return { status: 'disabled', summary: null };
  if (frame?.deviceId !== deviceId || frame.session !== session) return { status: 'loading', summary: null };
  return { status: frame.status, summary: frame.summary };
}
