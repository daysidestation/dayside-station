import { useEffect, useRef } from 'react';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'screen-presence-publisher' });
  return _logger;
}

const HEARTBEAT_MS = 5000;

/**
 * Publishes screen content-presence to the backend over WS.
 *   - On every active↔inactive transition (and on mount): one message.
 *   - While active: a heartbeat every 5s (so the backend TTL never expires a
 *     genuinely-active screen).
 *   - While inactive: silent — silence + backend TTL keep the boolean false.
 *   - Once each time the socket comes back: a station that restarted knows nothing of a silent screen.
 *
 * Nothing is buffered while the socket is away. The service sends its buffer after it has said that it is connected, so
 * an old report would arrive behind the new one and be believed.
 *
 * @param {Object} opts
 * @param {string} opts.deviceId - from wsConfig.guardrails.device; no-op when falsy
 * @param {boolean} opts.active  - isContentActive(currentContent, hasOverlay)
 */
export function useScreenPresencePublisher({ deviceId, active, playing = false, scene = null }) {
  const sendNow = useRef(null);
  useEffect(() => {
    if (!deviceId) return undefined;

    const send = () => {
      try {
        wsService.send({
          type: 'screen.presence',
          deviceId,
          active: !!active,
          playing: !!playing,
          ...(scene ? { scene } : {}),
          ts: new Date().toISOString(),
        }, { ephemeral: true });
      } catch (err) {
        logger().warn('publish-failed', { deviceId, active, playing, error: String(err?.message ?? err) });
      }
    };

    sendNow.current = send;
    // Transition/mount emit.
    send();
    logger().info('mounted', { deviceId, active: !!active, playing: !!playing });

    if (!active) return () => { logger().info('unmounted', { deviceId }); };
    const timer = setInterval(send, HEARTBEAT_MS);
    return () => { clearInterval(timer); logger().info('unmounted', { deviceId }); };
  }, [deviceId, active, playing, scene?.kind, scene?.ref, scene?.paused, scene?.ready, scene?.visitId, scene?.app?.id, scene?.app?.sessionId]);

  useEffect(() => {
    if (!deviceId) return undefined;
    // The first status comes at once and is the one the mount emit went out under.
    let was = null;
    return wsService.onStatusChange?.(({ connected }) => {
      if (connected && was === false) sendNow.current?.();
      was = Boolean(connected);
    });
  }, [deviceId]);
}

export default useScreenPresencePublisher;
