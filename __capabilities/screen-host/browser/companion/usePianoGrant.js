import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { standalone } from '../piano.mjs';

const waiting = Object.freeze({ mode: 'waiting', grant: null, isCurrent: () => false });
const passive = Object.freeze({ ...waiting, mode: 'passive' });
const PERIOD = 2000;
const LIMIT = 5000;
let pageId;

// Some station WebViews run on a LAN origin without crypto.randomUUID.
function instance() {
  pageId ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  return pageId;
}

// Use elapsed time, also covering machines whose monotonic clock pauses during sleep.
function deadline() {
  const start = performance.now();
  const wall = Date.now();
  return () => LIMIT - Math.max(performance.now() - start, Date.now() - wall);
}

function post(deviceId, op, grant) {
  const body = { op, instanceId: instance(), generation: grant?.generation, sessionId: grant?.sessionId };
  return DaysideAPI('api/v1/device/' + encodeURIComponent(deviceId) + '/pair/grant', body, 'POST');
}

export function usePianoGrant(deviceId, pair) {
  const [lease, setLease] = useState(null);
  const { epoch, revision, ready, lead, paired } = pair;
  const eligible = Boolean(deviceId && paired && ready && lead && epoch && Number.isInteger(revision));
  // Display reports also advance revision during the four-second stability
  // window. Only a change of eligibility, device or epoch ends the lease.
  const latestRevision = useRef(revision);
  useLayoutEffect(() => { latestRevision.current = revision; }, [revision]);
  const active = eligible && lease?.key === JSON.stringify([deviceId, epoch]) ? lease : null;

  // Acknowledge only after React has flushed the removed widget's passive
  // cleanups (including MIDI subscriptions, publications and audio schedulers).
  useEffect(() => {
    if (!active) return undefined;
    return () => {
      const { generation, sessionId } = active.grant;
      queueMicrotask(() => {
        getLogger().info('piano.teardown', { deviceId, generation, sessionId });
        post(deviceId, 'release', active.grant).catch(() => {}); // server expiry is the fallback
      });
    };
  }, [active, deviceId]);

  useLayoutEffect(() => {
    setLease(null);
    if (!deviceId || !paired) return undefined;
    let live = true;
    let current = null;
    let turn = 0;
    let expiry;
    let timeLeft;
    const stop = () => {
      ++turn;
      clearTimeout(expiry);
      current = null;
      if (live) setLease(null);
    };
    const check = () => {
      if (!current) return;
      const left = timeLeft();
      if (left <= 0) stop();
      else expiry = setTimeout(check, Math.ceil(left));
    };
    async function pulse() {
      if (!eligible) {
        await post(deviceId, 'observe').catch(() => {});
        return;
      }
      if (current && !current.isCurrent()) { stop(); return; }
      const prior = current;
      const mine = ++turn;
      const remaining = deadline();
      let answer;
      try {
        answer = await post(deviceId, prior ? 'renew' : 'claim', prior?.grant);
      } catch (error) {
        if (live && mine === turn && error?.status >= 400 && error.status < 500) stop();
        return;
      }
      if (!live || mine !== turn) return;
      // Ignore a reply overtaken by a display report. Keep the original
      // expiry until a response for the current revision arrives.
      if (answer?.epoch === epoch && answer.revision < latestRevision.current) return;
      if (remaining() <= 0 || (prior && !prior.isCurrent()) ||
          answer?.epoch !== epoch || answer?.revision !== latestRevision.current || answer.instanceId !== instance() ||
          !answer.generation || !answer.sessionId || answer.ttlMs !== 6000 ||
          (prior && (prior.grant.generation !== answer.generation || prior.grant.sessionId !== answer.sessionId))) {
        stop();
        return;
      }
      timeLeft = remaining;
      if (!prior) {
        const { instanceId, sessionId, generation, ttlMs } = answer;
        const next = {
          key: JSON.stringify([deviceId, epoch]),
          mode: 'primary', grant: { instanceId, sessionId, generation, ttlMs },
          isCurrent: (aheadMs = 0) => live && current === next && timeLeft() > Math.max(0, aheadMs),
        };
        current = next;
        setLease(next);
      }
      clearTimeout(expiry);
      check();
    }
    // Avoid sending a claim from React's discarded development mount.
    queueMicrotask(() => { if (live) pulse(); });
    const timer = setInterval(pulse, PERIOD);
    return () => { live = false; stop(); clearInterval(timer); };
  }, [deviceId, paired, eligible, epoch]);

  if (!deviceId || paired === false) return standalone;
  if (!paired || !ready) return waiting;
  return active?.isCurrent() ? active : passive;
}
