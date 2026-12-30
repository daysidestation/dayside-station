// frontend/src/modules/Media/house/useScreenRegistry.js
// The household screen registry (tech doc §2.5) as live client state: one
// list of every screen under its unique human name. Read on mount, when the
// tab is shown again, on a slow poll (another device may rename a screen),
// and after every change made here. An unwired registry (501) is
// "unavailable" — names then come from devices.yml and the browsers' own
// broadcasts, as before.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { useVisibleRefresh } from '@/lib/hooks/useVisibleRefresh.js';
import { houseApi as defaultApi, screenIdFor } from "./houseApi.js";
import houseLog from "./houseLog.js";
import { useReadAfterSignIn } from "../shared/ReadSlot.jsx";
import { isStation, refusalOf } from "../shared/refusal.js";

const EMPTY = { screens: [], notSeenLately: [], retired: [], unnamed: [], roomAdjacency: {} };
export const REGISTRY_POLL_MS = 120_000;

/** The rows of an answer, each dated on this page's clock: `heardAt`, when the house last heard the device. */
const datedNow = (rows, at = Date.now()) => (Array.isArray(rows) ? rows : [])
  .map((row) => (Number.isFinite(row?.heardAgoMs) ? { ...row, heardAt: at - row.heardAgoMs } : row));

export function useScreenRegistry({ api = defaultApi, pollMs = REGISTRY_POLL_MS } = {}) {
  const [state, setState] = useState({ ...EMPTY, loaded: false, known: false, reading: true, available: true, error: null });
  const roomWriteScope = useRef(null);
  const [roomSavePending, setRoomSavePending] = useState(false);
  useLayoutEffect(() => {
    roomWriteScope.current = { api, pending: false };
    setRoomSavePending(false);
    return () => { roomWriteScope.current = null; };
  }, [api]);
  // `reading`: a list that is not known yet is on its way. A known one is read again without a word.
  const readRegistry = useCallback(async (isCurrent, signal) => {
    setState(prev => (prev.known || prev.reading ? prev : { ...prev, reading: true }));
    try {
      const res = await api.listScreens({ signal });
      if (!isCurrent()) return;
      const next = {
        screens: datedNow(res?.screens),
        notSeenLately: datedNow(res?.notSeenLately),
        retired: datedNow(res?.retired),
        unnamed: datedNow(res?.unnamed),
        roomAdjacency: res?.roomAdjacency && typeof res.roomAdjacency === 'object' ? res.roomAdjacency : {},
      };
      houseLog.registryLoaded({ screens: next.screens.length, notSeenLately: next.notSeenLately.length, retired: next.retired.length });
      setState({ ...next, loaded: true, known: true, reading: false, available: true, error: null });
    } catch (error) {
      if (!isCurrent()) return;
      const unavailable = error?.status === 501 || error?.status === 404;
      houseLog.registryFailed({ status: error?.status ?? null, error: error?.message, unavailable });
      setState(prev => unavailable
        ? { ...EMPTY, loaded: true, known: true, reading: false, available: false, error: null }
        : { ...prev, loaded: true, reading: false, error });
    }
  }, [api]);

  const { reload: refresh, poll } = useRefreshableRead(readRegistry);
  useEffect(() => {
    refresh();
  }, [refresh]);

  // Refused is not down: a person's page does not ask by the clock. A sign-in, somebody coming back to it or a new
  // connection (FleetProvider) asks, and an answer starts the clock again. A household screen has none of these.
  const refusal = refusalOf(state.error);
  useReadAfterSignIn(refusal, refresh);
  const rests = refusal !== null && !isStation();
  useVisibleRefresh({ intervalMs: rests ? 0 : pollMs, reload: refresh, poll, refreshOnFocus: rests });

  const setRoomNeighbours = useCallback(async (room, neighbours) => {
    const scope = roomWriteScope.current;
    if (scope?.api !== api) throw new Error('The screen registry changed');
    if (scope.pending) throw new Error('Another room save is in progress');
    scope.pending = true;
    setRoomSavePending(true);
    try {
      const result = await api.setRoomNeighbours(room, neighbours);
      if (roomWriteScope.current !== scope) return result;
      // Retire reads that began before the write. The accepted adjacency stays
      // available if the follow-up read cannot refresh the rest of the registry.
      const revalidation = refresh();
      const adjacency = result?.roomAdjacency;
      if (adjacency && typeof adjacency === 'object' && !Array.isArray(adjacency)) {
        setState(current => ({ ...current, roomAdjacency: adjacency }));
      } else {
        await revalidation;
      }
      return result;
    } finally {
      scope.pending = false;
      if (roomWriteScope.current === scope) setRoomSavePending(false);
    }
  }, [api, refresh]);

  const byId = useMemo(() => {
    const map = new Map();
    for (const list of [state.retired, state.unnamed, state.notSeenLately, state.screens]) {
      for (const s of list) {
        map.set(s.id, s);
        for (const alias of Array.isArray(s.aliases) ? s.aliases : []) map.set(alias, s);
      }
    }
    return map;
  }, [state.screens, state.notSeenLately, state.retired, state.unnamed]);

  return useMemo(
    () => ({ ...state, byId, refresh, roomSavePending, setRoomNeighbours }),
    [state, byId, refresh, roomSavePending, setRoomNeighbours],
  );
}

/** Browser rows whose live name differs from the cached registry: it is stale. */
export function registryLagsLiveNames(devices, byId) {
  return devices.some((device) => {
    if (!device.liveName) return false;
    const entry = byId?.get?.(device.screenId ?? device.id);
    return !!entry && entry.name !== device.liveName;
  });
}

/**
 * Fleet rows named by the registry (RQ-HOUSE-06): a configured screen's
 * rename/room override and a browser's registered name win over devices.yml
 * and the browser's own broadcast. `screenId` is the row's registry id.
 */
export function mergeRegistryNames(devices, byId) {
  return devices.map((device) => {
    const screenId = screenIdFor(device.id);
    const entry = byId?.get?.(screenId);
    if (!entry) return { ...device, screenId };
    return {
      ...device,
      screenId,
      // A browser adopts its registry name and reports it on every heartbeat,
      // so its live name is never older than this (polled) copy of the list.
      name: device.liveName || entry.name || device.name,
      ...(entry.room ? { location: entry.room, room: entry.room } : {}),
      wasName: entry.wasName ?? null,
      renamedAt: entry.renamedAt ?? null,
      wakeable: entry.wakeable ?? device.wakeable,
    };
  });
}
