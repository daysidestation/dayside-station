import { useCallback, useEffect, useMemo, useState } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

export function useCallDevices() {
  const logger = useMemo(() => getLogger().child({ component: 'CallApp' }), []);
  const [devices, setDevices] = useState({ status: 'loading', items: [], error: null });
  const loadDevices = useCallback(() => {
    setDevices({ status: 'loading', items: [], error: null });
    DaysideAPI('/api/v1/device').then(data => {
      // `videoCall`, not `contentControl`. Content control is what every kiosk
      // panel in the house has; it listed the office PC and two cameraless
      // tablets alongside the one TV that can actually take a call. A device
      // opts in with `video_call: true` in devices.yml.
      const all = data.devices || [];
      const items = all.filter(device => device.capabilities?.videoCall);
      setDevices({ status: 'ready', items, error: null });
      // A bare count cannot explain a wrong lobby. Naming what was offered and
      // what was withheld makes "why is the office TV in my call list" (or
      // "why is the living room missing") answerable from the log alone —
      // `withheld` is a devices.yml declaration, not a bug, and says so.
      logger.info('devices.loaded', {
        count: items.length,
        offered: items.map(device => device.id),
        // Only the plausible candidates — a screen someone could reasonably
        // expect in this list. Speakers, printers and cameras are not near
        // misses and would bury the answer under eighteen ids.
        withheld: all.filter(device => device.capabilities?.contentControl && !device.capabilities?.videoCall)
          .map(device => device.id),
        // A device offered under its raw slug means devices.yml declares no
        // `name` for it — the defect that put "yellow-room-tablet" on screen.
        unnamed: items.filter(device => !device.name).map(device => device.id),
      });
    }).catch(error => {
      setDevices({ status: 'failed', items: [], error: error.message });
      logger.warn('devices.failed', { reason: error.message });
    });
  }, [logger]);
  useEffect(loadDevices, [loadDevices]);
  return { devices, loadDevices };
}
