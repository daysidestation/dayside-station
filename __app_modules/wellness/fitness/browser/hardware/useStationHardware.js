import { useCallback, useEffect, useRef, useState } from 'react';
import { observation, tick } from './evidence.js';
import { isPublicDisplay } from '../../../../../frontend/src/modules/Station/isPublicDisplay.js';

const url = '/api/v1/device/station/hardware';

export function useStationHardware() {
  const [report, setReport] = useState(null);
  // Only a wall screen asks. It waits until the first answer or the first failure.
  const [waiting, setWaiting] = useState(isPublicDisplay);
  const [revoked, setRevoked] = useState(false);
  const [progress, setProgress] = useState(null);
  const current = useRef(null);
  const busy = useRef(false);
  const lifetime = useRef(null);

  const request = useCallback(async (path, body, timeout = 10000) => {
    const signal = AbortSignal.any([lifetime.current.signal, AbortSignal.timeout(timeout)]);
    const response = await fetch(url + path, {
      signal, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      // A denied repair is scoped to the action. A denied read closes the entire display.
      if (current.current && (response.status === 401 || (response.status === 403 && !body))) setRevoked(true);
      throw Object.assign(new Error('Station request failed'), { status: response.status });
    }
    return response.json();
  }, []);

  const refresh = useCallback(async () => {
    try {
      const snapshot = await request('');
      if (snapshot?.schema !== 'hardware.v1') throw new Error('No hardware report');
      const now = Date.now();
      const next = observation(current.current, snapshot, now);
      if (next !== current.current) {
        current.current = tick(next, now);
        setReport(current.current);
      }
      setWaiting(false);
    } catch (error) {
      if (error.name !== 'AbortError') setWaiting(false);
      if (!current.current || error.name === 'AbortError') return;
      current.current = tick(current.current, Date.now(), true);
      setReport(current.current);
    }
  }, [request]);

  useEffect(() => {
    if (revoked || !isPublicDisplay()) return;
    const controller = new AbortController();
    lifetime.current = controller;
    refresh();
    const poll = setInterval(refresh, 10000);
    const clock = setInterval(() => {
      const old = current.current;
      if (!old) return;
      current.current = tick(old, Date.now(), old.offline);
      setReport(current.current);
    }, 1000);
    return () => { clearInterval(poll); clearInterval(clock); controller.abort(); };
  }, [refresh, revoked]);

  const run = useCallback(async (action, slot) => {
    if (busy.current) return;
    busy.current = true;
    const started = Date.now();
    const signal = lifetime.current.signal;
    const remaining = () => Math.max(1, started + 30000 - Date.now());
    let done;
    setProgress({ busy: true, state: 'requested' });
    const pending = setTimeout(() => setProgress({ busy: true, state: 'pending' }), 5000);
    try {
      const body = { revision: current.current.snapshot.revision, slot };
      if (action === 'recover') body.idempotencyKey = crypto.randomUUID();
      let result = await request('/' + action, body, remaining()).catch(async error => {
        // The station sends a new revision every few seconds. A check is safe to ask again against the latest one.
        if (action !== 'check' || error.status !== 409) throw error;
        await refresh();
        return request('/check', { ...body, revision: current.current.snapshot.revision }, remaining());
      });
      const path = '/operations/' + encodeURIComponent(result.id);
      while (['requested', 'queued', 'pending', 'running'].includes(result.state)) {
        if (remaining() > 25000) setProgress({ busy: true, state: result.state });
        await new Promise(resolve => setTimeout(resolve, Math.min(1500, remaining())));
        if (signal.aborted || remaining() <= 1) throw new Error('Timed out');
        result = await request(path, null, remaining());
      }
      done = { state: result.state, reason: result.reason };
    } catch (error) {
      done = { state: error.status === 429 ? 'Please wait before checking again'
        : error.status === 409 ? 'Inventory changed. Check again'
        : error.status === 403 ? 'Action refused' : 'Outcome unknown' };
    } finally {
      clearTimeout(pending);
      busy.current = false;
    }
    if (signal.aborted) return undefined;
    // The answer is about the report on screen, so that comes first.
    await refresh();
    setProgress(done);
    return { ...done, report: current.current };
  }, [request, refresh]);

  return { report, waiting, revoked, progress, request, run };
}
