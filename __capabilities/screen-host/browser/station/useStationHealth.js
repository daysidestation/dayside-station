import { useEffect } from 'react';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { whileDocumentVisible } from '../../../../frontend/src/lib/hooks/useVisibleRefresh.js';

// Only the physical owner reports. Never spread the configuration, input bindings
// or activity payload into logs. Resize bursts settle before the next reading.
export function useStationHealth({ kind, deviceId, geometry, input, inputHealth, enabled }) {
  const width = Math.round(geometry?.layout.width);
  const height = Math.round(geometry?.layout.height);
  const { dpr, orientation } = geometry ?? {};
  const types = input?.types?.join(',') || input?.type || 'none';
  useEffect(() => {
    if (enabled !== true || !deviceId || !width || !height) return;
    return whileDocumentVisible(() => {
      const report = () => {
        getLogger().child({ component: 'Station', deviceId }).info('station.health', {
          kind, width, height, dpr, orientation, online: navigator.onLine !== false, input: types, inputHealth,
        });
      };
      const first = setTimeout(report, 400);
      const heartbeat = setInterval(report, 60000);
      window.addEventListener('online', report);
      return () => {
        clearTimeout(first);
        clearInterval(heartbeat);
        window.removeEventListener('online', report);
      };
    });
  }, [enabled, deviceId, kind, width, height, dpr, orientation, types, inputHealth]);
}
