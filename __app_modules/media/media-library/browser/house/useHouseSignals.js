// frontend/src/modules/Media/house/useHouseSignals.js
// What every house-view row knows beyond the screen's own state:
// - start progress / last failure (RQ-HOUSE-04): read once per screen from
//   GET /device/:id/start-status (a view opened after a failed start still
//   shows it), then followed live on each screen's device-start topic (§9.15);
// - how its playback started (RQ-HOUSE-07): GET /api/v1/media/started-by,
//   re-read whenever what is playing around the house changes.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { useVisibleRefresh } from '../../../../../frontend/src/lib/hooks/useVisibleRefresh.js';
import { observeSocketStatus } from '../../../../../frontend/src/services/observeSocketStatus.js';
import { DEVICE_START_TOPIC } from '@shared-contracts/media/topics.mjs';
import { onStatus } from "../net/ws.js";
import { useDeviceTopics } from "../net/useDeviceTopics.js";
import { houseApi as defaultApi, screenIdFor, deviceIdForScreen } from "./houseApi.js";
import houseLog from "./houseLog.js";
import { clockFor, refusalOf } from '../shared/refusal.js';
import { useReadAfterSignIn } from '../shared/ReadSlot.jsx';

const PHASES = new Set(['starting', 'delivered', 'queued', 'started', 'failed']);
const STARTED_BY_POLL_MS = 60_000;

function newer(prev, next, preferPreviousOnTie) {
  if (!prev) return true;
  const a = Date.parse(prev.updatedAt ?? '');
  const b = Date.parse(next.updatedAt ?? '');
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return !preferPreviousOnTie;
  return b > a;
}

/** Map deviceId → DeviceStartStatus for the given fleet screens. */
export function useStartStatuses(deviceIds, { api = defaultApi } = {}) {
  const [byDevice, setByDevice] = useState(() => new Map());
  const put = useCallback((deviceId, status, preferPreviousOnTie = false) => {
    setByDevice((prev) => {
      if (!newer(prev.get(deviceId), status, preferPreviousOnTie)) return prev;
      const next = new Map(prev);
      next.set(deviceId, status);
      return next;
    });
  }, []);

  const physical = deviceIds.filter(id => !id.startsWith('browser:'));
  const key = physical.join('|');
  const liveUpdates = useRef(new Set());
  const [refused, setRefused] = useState(null);
  const readStatuses = useCallback(async (isCurrent, signal) => {
    if (!key) return;
    const updates = new Set();
    let refusal = null;
    liveUpdates.current = updates;
    await Promise.all(key.split('|').map(async deviceId => {
      try {
        const res = await api.startStatus(deviceId, { signal });
        if (!isCurrent()) return;
        if (res?.status === null && !updates.has(deviceId)) {
          setByDevice(previous => {
            if (!previous.has(deviceId)) return previous;
            const next = new Map(previous);
            next.delete(deviceId);
            return next;
          });
        } else if (PHASES.has(res?.status?.phase)) {
          put(deviceId, { ...res.status, deviceId }, updates.has(deviceId));
        }
      } catch (error) {
        if (isCurrent() && refusalOf(error)) refusal = refusalOf(error);
        if (isCurrent() && error?.status !== 404) {
          houseLog.startStatusFailed({ deviceId, status: error?.status ?? null, error: error?.message });
        }
      }
    }));
    if (isCurrent()) setRefused(refusal);
  }, [key, api, put]);
  const { reload } = useRefreshableRead(readStatuses);
  useReadAfterSignIn(refused, reload);

  useDeviceTopics(physical, DEVICE_START_TOPIC, (msg, deviceId) => {
    if (!PHASES.has(msg?.phase)) return;
    liveUpdates.current.add(deviceId);
    houseLog.startStatus({ deviceId, phase: msg.phase, step: msg.step ?? null, replay: !!msg.replay });
    put(deviceId, { ...msg, deviceId });
  });

  useEffect(() => {
    if (!key) return;
    reload();
    return observeSocketStatus(onStatus, (_status, recovered) => {
      if (recovered) reload();
    });
  }, [key, reload]);

  return byDevice;
}

function useVisibleAttribution(read, { active = true, pollMs = STARTED_BY_POLL_MS, error = null } = {}) {
  const { reload, poll } = useRefreshableRead(read);
  useEffect(() => {
    if (!active) return;
    if (document.visibilityState === 'visible') reload();
    return observeSocketStatus(onStatus, (_status, recovered) => {
      if (recovered && document.visibilityState === 'visible') reload();
    });
  }, [active, reload]);
  useReadAfterSignIn(active ? refusalOf(error) : null, reload);
  useVisibleRefresh({ active, ...clockFor(error, pollMs), reload, poll });
}

/**
 * Map deviceId → StartedBy (§2.7) for every screen playing now.
 * `playingKey` changes whenever what plays anywhere changes.
 */
export function useStartedByAll(playingKey, { api = defaultApi, pollMs = STARTED_BY_POLL_MS } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [refused, setRefused] = useState(null);
  const readAttribution = useCallback(async (isCurrent, signal) => {
    try {
      const res = await api.startedByAll({ signal });
      if (!isCurrent()) return;
      const next = new Map();
      for (const item of Array.isArray(res?.items) ? res.items : []) {
        const id = deviceIdForScreen(item.deviceId);
        if (id) next.set(id, item);
      }
      houseLog.startedByLoaded({ screens: next.size });
      setRefused(null);
      setSnapshot({ playingKey, byDevice: next });
    } catch (error) {
      if (!isCurrent()) return;
      setRefused(refusalOf(error) && error);
      houseLog.startedByFailed({ status: error?.status ?? null, error: error?.message });
    }
  }, [api, playingKey]);
  useVisibleAttribution(readAttribution, { pollMs, error: refused });
  if (!snapshot) return new Map();
  if (snapshot.playingKey === playingKey) return snapshot.byDevice;
  // Something changed somewhere: a screen that still plays what it did keeps its line while the rest is read.
  const same = new Set(playingKey.split('|'));
  const kept = snapshot.playingKey.split('|').filter((part) => same.has(part));
  return new Map([...snapshot.byDevice].filter(([id]) => kept.some((part) => part.startsWith(`${id}:`))));
}

/**
 * One screen's StartedBy — for a screen's controls header. Undefined until it is read. `play` (playOf) keeps the
 * answer through the tracks of one start.
 */
export function useStartedBy(deviceId, { api = defaultApi, contentId = null, play = null } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [refused, setRefused] = useState(null);
  const id = deviceId === 'local' ? null : screenIdFor(deviceId);
  const readAttribution = useCallback(async (isCurrent, signal) => {
    try {
      const info = await api.startedBy(id, { signal });
      if (!isCurrent()) return;
      setRefused(null);
      setSnapshot({ id, contentId, play, info: info ?? null });
    } catch (error) {
      if (!isCurrent()) return;
      setSnapshot({ id, contentId, play, info: null });
      setRefused(refusalOf(error) && error);
      houseLog.startedByFailed({ deviceId, status: error?.status ?? null, error: error?.message });
    }
  }, [id, deviceId, contentId, play, api]);
  useVisibleAttribution(readAttribution, { active: Boolean(id), error: refused });
  if (!id) return null;
  const answers = snapshot?.id === id && (snapshot.contentId === contentId || (play !== null && snapshot.play === play));
  return answers ? snapshot.info : undefined;
}
