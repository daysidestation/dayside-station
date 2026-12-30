import { encodeContentId } from '../../../../../frontend/src/lib/contentIdPath.js';
import { useEffect, useMemo, useReducer, useRef } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

function recording(item) {
  if (!item?.segment) return null;
  const id = item.contentId?.split?.('#')[0];
  return /^plex:\d+$/.test(id) ? id : null;
}

// Only the current renderer receives the expanded payload. Published snapshots
// and saved queues keep their compact references, even after the cache fills.
export function useClipDetails(queue, active) {
  const cache = useRef(new Map()).current;
  const [, refresh] = useReducer(n => n + 1, 0);
  const current = active?.surround?.clipRecording === recording(active)
    ? active?.surround?.clipRecording : null;
  const plan = useMemo(() => {
    if (!queue.items.some(item => item.surround?.clipRecording)) return null;
    const byId = new Map(queue.items.map(item => [item.queueItemId, item]));
    const seeds = new Map();
    const wanted = new Set();
    for (const item of queue.items) {
      const id = recording(item);
      if (!id || !item.surround) continue;
      wanted.add(id);
      if (!item.surround.clipRecording) seeds.set(id, item.surround);
    }
    const order = queue.executionOrder.map(key => recording(byId.get(key))).filter(id => wanted.has(id));
    return { seeds, wanted, order };
  }, [queue]);

  useEffect(() => {
    if (!plan) { cache.clear(); return; }
    for (const id of cache.keys()) if (!plan.wanted.has(id)) cache.delete(id);
    for (const [id, payload] of plan.seeds) cache.set(id, payload);
    const controller = new AbortController();
    const { signal } = controller;
    const load = async id => {
      if (!id || cache.has(id) || signal.aborted) return;
      try {
        const answer = await DaysideAPI('api/v1/queue/' + encodeContentId(id) + '?limit=1', {}, 'GET', { signal });
        const item = answer?.items?.[0];
        if (signal.aborted || item?.contentId !== id || !item.surround?.id) return;
        cache.set(id, item.surround);
        if (id === current) refresh();
      } catch {
        // Optional. A miss can retry on the next visit, and /play can
        // independently supply the current recording's surround.
      }
    };
    const next = plan.order[1];
    const pending = [...new Set(plan.order)].filter(id => id !== current && id !== next && !cache.has(id));
    let timer, idle;
    function schedule() {
      if (signal.aborted || !pending.length) return;
      timer = setTimeout(() => {
        const run = () => load(pending.shift()).then(schedule);
        if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(run, { timeout: 2000 });
        else run();
      }, 1000);
    }
    Promise.all([...new Set([current, next])].map(load)).then(schedule);
    return () => {
      controller.abort();
      clearTimeout(timer);
      if (idle != null) window.cancelIdleCallback?.(idle);
    };
  }, [plan, current, cache]);

  return current ? plan?.seeds.get(current) ?? cache.get(current) : active?.surround;
}
