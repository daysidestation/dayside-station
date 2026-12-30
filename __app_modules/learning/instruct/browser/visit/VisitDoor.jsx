import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HOMELINE_TOPIC } from '@shared-contracts/media/topics.mjs';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import wsService from '../../../../../frontend/src/services/WebSocketService.js';

const JoinedVisit = lazy(() => import('./VisitPlace.jsx').then(module => ({ default: module.JoinedVisit })));
const join = (deviceId, body) => DaysideAPI(`api/v1/homeline/devices/${encodeURIComponent(deviceId)}/join-active`, { kind: 'page-visit', ...body }, 'POST',
  // This page has no screen name of its own in its requests, and only the called screen may join.
  { headers: { 'X-Dayside-Device': 'fleet:' + deviceId } });

/**
 * Lets an instructor visit a page that is always open, such as the gym's. The visit shows over the page, which goes on
 * underneath. `deviceId` is null in any browser that is not a household screen, which then hears no call.
 */
export function VisitDoor({ activities, deviceId }) {
  const [lease, setLease] = useState(null);
  const state = useRef({ joining: false, over: null }); state.current.lease = lease;
  const open = useCallback(async body => {
    const now = state.current;
    if (now.joining || now.lease) return;
    now.joining = true;
    try { const found = await join(deviceId, body); if (found?.callId) setLease(found); } catch { /* the caller repeats its ring */ } finally { now.joining = false; }
  }, [deviceId]);
  useEffect(() => {
    if (!deviceId) return undefined;
    void open({ rejoin: true });
    return wsService.subscribe([HOMELINE_TOPIC(deviceId)], message => {
      // The last ring of a call that just ended may still arrive.
      if (message.type === 'visit-call' && message.callId !== state.current.over) void open({});
    });
  }, [deviceId, open]);
  if (!lease) return null;
  const clear = () => { state.current.over = lease.callId; setLease(null); };
  return createPortal(<Suspense fallback={null}><JoinedVisit key={lease.callId} activities={activities} lease={lease} deviceId={deviceId} settingsOf={deviceId} clear={clear} /></Suspense>, document.body);
}
