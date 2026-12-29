import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { standalone } from '../piano.mjs';

const waiting = Object.freeze({ mode: 'waiting', grant: null, isCurrent: () => false });
const passive = Object.freeze({ ...waiting, mode: 'passive' });
const PERIOD = 2000;
/** A page stops this long before the station lets another one start. */
const MARGIN = 1000;
/** A claim that has had no answer for this long is made again. */
const CLAIM_MS = 10_000;
let pageId;

// Some station WebViews run on a LAN origin without crypto.randomUUID.
function instance() {
  pageId ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  return pageId;
}

// Use elapsed time, also covering machines whose monotonic clock pauses during sleep.
function stopwatch() {
  const start = performance.now();
  const wall = Date.now();
  return () => Math.max(performance.now() - start, Date.now() - wall);
}

function post(deviceId, op, grant, options) {
  const body = { op, instanceId: instance(), generation: grant?.generation, sessionId: grant?.sessionId };
  return DaysideAPI('api/v1/device/' + encodeURIComponent(deviceId) + '/piano/grant', body, 'POST', options);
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
    let claiming = null;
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
    const usable = answer => answer?.epoch === epoch && Number.isInteger(answer.revision) && answer.instanceId === instance()
      && answer.generation && answer.sessionId && answer.ttlMs > MARGIN;

    async function claim() {
      if (claiming && claiming() < CLAIM_MS) return;
      const elapsed = claiming = stopwatch();
      const mine = ++turn;
      let answer;
      try {
        answer = await post(deviceId, 'claim');
      } catch {
        return;
      } finally {
        if (claiming === elapsed) claiming = null;
      }
      const left = () => answer.ttlMs - MARGIN - elapsed();
      // The page may have moved on while it waited. Kept, the grant would stand in the way of its own next claim.
      if (!live || mine !== turn || !usable(answer) || left() <= 0 || answer.revision !== latestRevision.current) {
        if (answer?.generation) post(deviceId, 'release', answer).catch(() => {});
        return;
      }
      timeLeft = left;
      const { instanceId, sessionId, generation, ttlMs } = answer;
      const next = {
        key: JSON.stringify([deviceId, epoch]),
        mode: 'primary', grant: { instanceId, sessionId, generation, ttlMs },
        isCurrent: (aheadMs = 0) => live && current === next && timeLeft() > Math.max(0, aheadMs),
      };
      current = next;
      setLease(next);
      clearTimeout(expiry);
      check();
    }

    // A slow station answers after the next renewal has gone out. Each answer counts, from when it was asked for.
    async function renew() {
      const { grant } = current;
      const mine = turn;
      const elapsed = stopwatch();
      let answer;
      try {
        answer = await post(deviceId, 'renew', grant);
      } catch (error) {
        if (live && mine === turn && error?.status >= 400 && error.status < 500) stop();
        return;
      }
      if (!live || mine !== turn) return;
      const left = () => answer.ttlMs - MARGIN - elapsed();
      if (!current.isCurrent() || !usable(answer) || left() <= 0
          || answer.generation !== grant.generation || answer.sessionId !== grant.sessionId) {
        stop();
        return;
      }
      // A display report and a renewal can arrive in either order. Only a matching revision extends the lease.
      if (answer.revision !== latestRevision.current || left() <= timeLeft()) return;
      timeLeft = left;
      clearTimeout(expiry);
      check();
    }

    async function pulse() {
      if (!eligible) await post(deviceId, 'observe').catch(() => {});
      else if (!current) await claim();
      else if (current.isCurrent()) await renew();
      else stop();
    }
    // A page that reloads lets go on its way out, or the next one waits for the whole lease.
    const leave = () => {
      if (!current) return;
      const { grant } = current;
      stop();
      post(deviceId, 'release', grant, { keepalive: true }).catch(() => {});
    };
    window.addEventListener('pagehide', leave);
    // Avoid sending a claim from React's discarded development mount.
    queueMicrotask(() => { if (live) pulse(); });
    const timer = setInterval(pulse, PERIOD);
    return () => { live = false; stop(); clearInterval(timer); window.removeEventListener('pagehide', leave); };
  }, [deviceId, paired, eligible, epoch]);

  if (!deviceId || paired === false) return standalone;
  if (!paired || !ready) return waiting;
  return active?.isCurrent() ? active : passive;
}
