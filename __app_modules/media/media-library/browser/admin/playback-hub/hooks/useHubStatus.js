import { daysideApiResponse } from '../../../../../../../frontend/src/lib/api.mjs';
import { useEffect, useState, useMemo, useCallback } from 'react';
import { useWebSocketSubscription } from "../../../../../../../frontend/src/hooks/useWebSocket.js";

/**
 * Live hub status. Returns BOTH a Map<color, SlotStatus> and the timestamp
 * of the most recent snapshot, so consumers can detect staleness.
 *
 * Wire shapes:
 *   GET response  → { ok, slots:   SlotStatus[], fetchedAt: <iso string> }
 *   WS message    → { data: { devices: SlotStatus[], fetchedAt: Date } }
 *
 * Race guard: GET (~100-500 ms) can land AFTER a WS tick. `accept()` only
 * applies payloads strictly newer than the current snapshot, and none whose
 * time cannot be read.
 *
 * @returns {{ devices: Map<string, object>, fetchedAt: Date | null }}
 */
export function useHubStatus() {
  const [snapshot, setSnapshot] = useState(null);

  const accept = useCallback((data) => {
    if (!data?.fetchedAt) return;
    const t = data.fetchedAt instanceof Date
      ? data.fetchedAt
      : new Date(data.fetchedAt);
    // An unreadable time compares as neither older nor newer, so it would win over everything.
    if (Number.isNaN(t.getTime())) return;
    setSnapshot((prev) => {
      if (prev?.fetchedAt && prev.fetchedAt >= t) return prev;
      const list = data.devices ?? data.slots ?? [];
      return { devices: list, fetchedAt: t };
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    daysideApiResponse('/api/v1/playback-hub/status', { signal: controller.signal })
      .then((r) => r.json())
      .then((body) => {
        if (controller.signal.aborted) return;
        if (body?.ok) accept(body);
      })
      .catch(() => { /* WS will deliver shortly */ });
    return () => controller.abort();
  }, [accept]);

  useWebSocketSubscription('playback-hub:status', msg => {
    if (msg?.type === 'playback-hub.status.snapshot') accept(msg.data);
  }, [accept]);

  return useMemo(() => {
    const m = new Map();
    (snapshot?.devices ?? []).forEach((d) => m.set(d.color, d));
    return { devices: m, fetchedAt: snapshot?.fetchedAt ?? null };
  }, [snapshot]);
}

export default useHubStatus;
