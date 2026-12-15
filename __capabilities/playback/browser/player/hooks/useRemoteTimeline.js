import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebSocketSubscription } from '../../../../../frontend/src/hooks/useWebSocket.js';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { getLogger } from '../../../../../frontend/src/lib/logging/Logger.js';
import {
  applyRemoteCommand,
  applyRemoteSnapshot,
  initialRemoteState,
  projectPositionMs,
  reduceRemoteMessage,
  remoteSourceId,
} from '../lib/remoteTimeline.js';

const logger = () => getLogger().child({ component: 'useRemoteTimeline' });
export const REMOTE_TICK_MS = 1000;
// After a command, read the session back: the phone's answer replaces the
// optimistic one even when no push arrives (a command the hub never applied).
export const REMOTE_RECONCILE_MS = 2000;
const TOPIC = 'intake:session';

/**
 * The timeline of an item played on another device (see remoteTimeline.js).
 * Seeds from the item's metadata, reads the session once on mount, then
 * follows `intake:session` pushes, projecting the position each second while
 * the phone plays. `send(command)` shows the command at once and posts it.
 *
 * @returns {{ seconds: number, duration: number, isPaused: boolean,
 *   transport: string, ended: boolean, track: object, send: Function }}
 */
export function useRemoteTimeline(media) {
  const sourceId = remoteSourceId(media);
  const [state, setState] = useState(() => initialRemoteState(media, Date.now()));
  const [now, setNow] = useState(() => Date.now());
  const stateRef = useRef(state);
  stateRef.current = state;

  // A different source (a new item in the same renderer) starts over.
  const seededForRef = useRef(sourceId);
  useEffect(() => {
    if (seededForRef.current === sourceId) return;
    seededForRef.current = sourceId;
    setState(initialRemoteState(media, Date.now()));
  }, [sourceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Read the session and fold it in. 404 means the phone is idle: keep what
  // is shown. The mount read covers a play response older than the mount (a
  // queued item); a post-command read reconciles the optimistic state.
  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);
  const readSession = useCallback((why) => {
    if (!sourceId) return Promise.resolve(null);
    return DaysideAPI(`api/v1/intake/${encodeURIComponent(sourceId)}`)
      .then((body) => {
        if (!aliveRef.current || seededForRef.current !== sourceId || !body?.session) return;
        setState((prev) => applyRemoteSnapshot(prev, body.session, Date.now()));
      })
      .catch((error) => {
        logger().debug('remote-timeline.read-failed', { sourceId, why, message: error?.message || null });
      });
  }, [sourceId]);
  useEffect(() => { readSession('mount'); }, [readSession]);

  const onMessage = useCallback((message) => {
    if (message?.topic !== TOPIC) return;
    setState((prev) => reduceRemoteMessage(prev, message, Date.now()));
  }, []);
  useWebSocketSubscription(TOPIC, onMessage, [onMessage]);

  // Project forward while playing; a paused book needs no ticks.
  useEffect(() => {
    setNow(Date.now());
    if (state.transport !== 'playing') return undefined;
    const id = setInterval(() => setNow(Date.now()), REMOTE_TICK_MS);
    return () => clearInterval(id);
  }, [state.transport, state.anchorAt]);

  const reconcileTimerRef = useRef(null);
  useEffect(() => () => { clearTimeout(reconcileTimerRef.current); }, []);
  const send = useCallback((command) => {
    if (!sourceId || !command) return null;
    setState((prev) => applyRemoteCommand(prev, command, Date.now()));
    setNow(Date.now());
    const startedAt = Date.now();
    logger().info('remote-timeline.command', { sourceId, command });
    clearTimeout(reconcileTimerRef.current);
    reconcileTimerRef.current = setTimeout(() => { readSession('reconcile'); }, REMOTE_RECONCILE_MS);
    return DaysideAPI(`api/v1/intake/${encodeURIComponent(sourceId)}/command`, { command }, 'POST')
      .then((body) => {
        logger().info('remote-timeline.command-acked', { sourceId, command, ms: Date.now() - startedAt });
        return body;
      })
      .catch((error) => {
        logger().warn('remote-timeline.command-failed', { sourceId, command, ms: Date.now() - startedAt, message: error?.message || null });
        return null;
      });
  }, [sourceId, readSession]);

  const readSeconds = useCallback(() => projectPositionMs(stateRef.current, Date.now()) / 1000, []);

  return {
    seconds: projectPositionMs(state, Math.max(now, state.anchorAt)) / 1000,
    duration: state.durationMs / 1000,
    isPaused: state.transport !== 'playing',
    transport: state.transport,
    ended: state.ended,
    track: state.track,
    send,
    readSeconds,
  };
}
