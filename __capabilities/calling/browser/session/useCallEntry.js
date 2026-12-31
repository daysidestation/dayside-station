import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HOMELINE_TOPIC } from '@shared-contracts/media/topics.mjs';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import bus from '../../../../frontend/src/services/WebSocketService.js';

const ANSWERED = 'visit.answered';
function join(deviceId, kind, body) {
  const url = `api/v1/homeline/devices/${encodeURIComponent(deviceId)}/join-active`;
  // Fitness has no device name in its ordinary requests.
  const options = kind === 'page-visit' ? { headers: { 'X-Dayside-Device': 'fleet:' + deviceId } } : undefined;
  return DaysideAPI(url, { kind, ...body }, 'POST', options);
}

function wasAnswered(lease, kind) {
  if (!lease) return false;
  if (kind === 'lesson' || lease.detail?.answer === 'drop-in') return true;
  try { return sessionStorage.getItem(ANSWERED) === lease.callId; } catch { return false; }
}

/** One called session per mount. A visit that opened its own page waits for the station. */
export function useCallEntry({ deviceId, kind = 'visit', lease: given, onDone }) {
  const [lease, setLease] = useState(given);
  const [accepted, setAccepted] = useState(false);
  const [ended, setEnded] = useState(false);
  const over = useRef(false);
  const latest = useRef({});
  latest.current.onDone = onDone;
  const session = useMemo(() => !ended && lease ? {
    ...lease, peerId: lease.tvPeerId, credential: lease.tvCredential, peerRevision: 0,
  } : null, [ended, lease]);

  const finish = useCallback((reason, local = false) => {
    if (over.current) return;
    over.current = true;
    if (local) latest.current.hangUp?.(reason);
    setEnded(true);
    latest.current.onDone?.(reason);
  }, []);
  const leave = useCallback((reason = 'closed') => finish(reason, true), [finish]);
  const refuse = useCallback(() => leave('declined'), [leave]);
  const answer = useCallback(() => {
    if (!session || over.current) return;
    try { sessionStorage.setItem(ANSWERED, session.callId); } catch { /* storage unavailable */ }
    setAccepted(true);
  }, [session]);

  // Install before the signaling subscription, so a route change can still send hangup.
  useEffect(() => () => {
    if (!over.current) latest.current.hangUp?.('closed');
  }, []);
  useEffect(() => {
    if (given || !deviceId || ended) return;
    let gone = false, timer;
    const until = Date.now() + 45_000;
    async function attempt() {
      let found;
      try { found = await join(deviceId, kind, {}); } catch { /* retry below */ }
      if (gone) return;
      if (found?.callId) setLease(found);
      else if (Date.now() >= until) finish('nobody');
      else timer = setTimeout(attempt, 1_500);
    }
    void attempt();
    return () => { gone = true; clearTimeout(timer); };
  }, [deviceId, ended, finish, given, kind]);

  return { session, answered: Boolean(session) && (accepted || wasAnswered(session, kind)), answer, refuse, leave,
    onEnd: finish, bindHangUp: hangUp => { latest.current.hangUp = session && hangUp; } };
}

/** Lessons ring before joining. Visits join first so both ends can connect while ringing. */
export function useOpenPageEntry({ deviceId, kind }) {
  const [joined, setJoined] = useState(null);
  const [ring, setRing] = useState(null);
  const current = useRef(null);
  useEffect(() => {
    setJoined(null);
    setRing(null);
    if (!deviceId) return;
    const page = current.current = {};
    const open = async (rejoin = false) => {
      if (page.busy || page.lease || current.current !== page) return;
      page.busy = true;
      try {
        const lease = await join(deviceId, kind, rejoin ? { rejoin } : {});
        if (!lease?.callId || current.current !== page || lease.callId === page.over) return;
        page.lease = lease;
        setRing(null);
        setJoined({ lease, rejoin, clear() {
          if (current.current !== page || page.lease !== lease) return;
          page.over = lease.callId;
          page.lease = null;
          setJoined(null);
        } });
      } catch { /* the caller repeats its ring */ } finally { page.busy = false; }
    };
    void open(true);
    const type = kind === 'lesson' ? 'lesson-call' : 'visit-call';
    const stop = bus.subscribe([HOMELINE_TOPIC(deviceId)], message => {
      if (message.type !== type || page.lease || message.callId === page.over) return;
      if (kind !== 'lesson' || message.answer === 'drop-in') return void open();
      setRing({ ...message, answer: () => open(), refuse() {
        page.over = message.callId;
        setRing(null);
        join(deviceId, kind, { decline: true }).catch(() => {});
      } });
    });
    return () => { current.current = null; stop?.(); };
  }, [deviceId, kind]);
  useEffect(() => {
    if (!ring) return;
    const timer = setTimeout(() => setRing(null), 6_000);
    return () => clearTimeout(timer);
  }, [ring]);
  return { joined, ring };
}
