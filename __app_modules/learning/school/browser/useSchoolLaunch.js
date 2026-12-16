import { useCallback, useEffect, useRef } from 'react';
import { useWebSocketSubscription } from "../../../../frontend/src/hooks/useWebSocket.js";
import { wsService } from "../../../../frontend/src/services/WebSocketService.js";
import { DaysideAPI } from "../../../../frontend/src/lib/api.mjs";
import getLogger from "../../../../frontend/src/lib/logging/Logger.js";

const TOPIC = 'school';
const LAUNCH_TYPE = 'school.launch';
const PENDING_PATH = 'api/v1/donow/portal/pending-launch';
const ACK_PATH = 'api/v1/donow/portal/launch-ack';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'school-launch' });
  return _logger;
}

/**
 * useSchoolLaunch — the Portal-launch subscription (design §4.3).
 *
 * The backend hands a scan's on-screen work to whatever screen has School
 * mounted by broadcasting `{ type: 'school.launch', learnerId, target }` on
 * the shared WS bus, topic `school`. `target` names a runner (`{kind:'bank',
 * bankId, unitId, sessionId}` or `{kind:'program', program}`) but this hook
 * does not interpret it — it only claims the learner (the same soft-claim
 * the touch flow uses) and hands `target` to the caller. Routing into the
 * right section/runner is a SchoolApp concern, not this hook's.
 *
 * Malformed or unrelated messages (wrong `type`, missing `learnerId`/
 * `target`) are ignored — every household screen sees every broadcast, so a
 * message this hook cannot make sense of is the common case, not an error.
 *
 * DELIVERY IS CONFIRMED, AND A MISSED LAUNCH IS ASKED FOR (2026-12-16). A
 * launch carrying a `launchId` is ACKed to the server, and on every WS
 * (re)connect — including the first — the screen asks for a launch it has not
 * ACKed. A Portal whose socket was dead when a card was tapped (screen off,
 * container restarted) used to wake, reconnect six seconds later and show the
 * keypad: the broadcast was simply gone. The server answers only the Portal
 * itself and only for ~90 s, and the same launch arriving twice (WS copy and
 * replayed copy) opens once.
 *
 * @param {object} args
 * @param {(id: string) => void} args.claim - soft-claim the learner's identity
 * @param {(target: object) => void} args.onLaunch - route into the named runner
 * @param {object} [args.api] - `{ pending(), ack(launchId, via) }`; tests inject
 * @param {object} [args.ws] - `{ onStatusChange }`; tests inject
 */
export function useSchoolLaunch({ claim, onLaunch, api = defaultApi, ws = wsService }) {
  const seen = useRef(new Set());
  const apiRef = useRef(api);
  apiRef.current = api;

  const handle = useCallback((msg, via = 'ws') => {
    const wellFormed = msg
      && msg.type === LAUNCH_TYPE
      && typeof msg.learnerId === 'string'
      && msg.learnerId.length > 0
      && msg.target
      && typeof msg.target === 'object';
    if (!wellFormed) {
      logger().debug('launch-ignored', { type: msg?.type });
      return;
    }

    const { learnerId, target } = msg;
    const launchId = typeof msg.launchId === 'string' && msg.launchId ? msg.launchId : null;
    if (launchId && seen.current.has(launchId)) {
      logger().debug('launch-duplicate', { launchId, via });
      return;
    }
    if (launchId) seen.current.add(launchId);
    logger().info('launch-received', { kind: target.kind, learnerId, ...(launchId ? { launchId } : {}), via });
    claim(learnerId);
    onLaunch(target, learnerId);
    if (launchId) {
      Promise.resolve()
        .then(() => apiRef.current.ack(launchId, via))
        .catch((err) => logger().warn('launch-ack-failed', { launchId, error: err?.message }));
    }
  }, [claim, onLaunch]);

  const onWs = useCallback((msg) => handle(msg, 'ws'), [handle]);
  useWebSocketSubscription(TOPIC, onWs, [onWs]);

  // Ask for a missed launch whenever the socket comes (back) up.
  const handleRef = useRef(handle);
  handleRef.current = handle;
  useEffect(() => {
    let wasConnected = false;
    let alive = true;
    const unsubscribe = ws.onStatusChange(({ connected } = {}) => {
      const rising = Boolean(connected) && !wasConnected;
      wasConnected = Boolean(connected);
      if (!rising) return;
      Promise.resolve()
        .then(() => apiRef.current.pending())
        .then((launch) => {
          if (!alive || !launch || typeof launch !== 'object') return;
          logger().info('launch-replay', { learnerId: launch.learnerId, launchId: launch.launchId ?? null });
          handleRef.current({ type: LAUNCH_TYPE, learnerId: launch.learnerId, target: launch.target, launchId: launch.launchId }, 'replay');
        })
        .catch((err) => logger().warn('launch-replay-failed', { error: err?.message }));
    });
    return () => { alive = false; unsubscribe?.(); };
  }, [ws]);
}

const defaultApi = {
  pending: async () => (await DaysideAPI(PENDING_PATH))?.launch ?? null,
  ack: (launchId, via) => DaysideAPI(ACK_PATH, { launchId, via }, 'POST'),
};

export default useSchoolLaunch;
