import { useEffect, useState } from 'react';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';

// A network interface and a live command channel are independent. Observing
// the existing socket does not subscribe to messages or open another socket.
export function useStationConnection() {
  const [connection, setConnection] = useState(() => ({
    online: navigator.onLine !== false, connected: false, connecting: false, degraded: false,
  }));
  useEffect(() => {
    const network = event => setConnection(previous => ({ ...previous, online: event.type === 'online' }));
    window.addEventListener('online', network);
    window.addEventListener('offline', network);
    const release = wsService.onStatusChange?.(({ connected, connecting, degraded }) =>
      setConnection(previous => ({ ...previous, connected, connecting, degraded: Boolean(degraded) })));
    return () => {
      window.removeEventListener('online', network);
      window.removeEventListener('offline', network);
      release?.();
    };
  }, []);
  return connection;
}
