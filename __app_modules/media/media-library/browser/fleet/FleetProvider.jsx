import { readSnapshot } from '../../../../../shared/contracts/device-activity/registry.mjs';
import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';
import { deviceActivityReader } from '../../../../../frontend/src/lib/deviceActivity/readDeviceActivity.js';
import { subscribeToken } from '../../../../../frontend/src/lib/auth.js';
// frontend/src/modules/Media/fleet/FleetProvider.jsx
// Wires the fleet store to the world: device roster from the Device API
// (refreshed when the tab regains focus), live state from each device's
// state topic, staleness from WS connection status.
import React, { createContext, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { useVisibleRefresh } from '@/lib/hooks/useVisibleRefresh.js';
import { DEVICE_STATE_TOPIC } from '@shared-contracts/media/topics.mjs';
import { subscribeTopic, topics } from "../net/ws.js";
import { useDeviceTopics } from "../net/useDeviceTopics.js";
import { screenIdFor, deviceIdForScreen } from "../house/houseApi.js";
import { useDevices } from "./useDevices.js";
import { RECONNECTING_GRACE_MS } from "../shell/ReconnectingNote.jsx";
import { afterSeen, onReturn, useConnection, useFirstAnswers, useOverdue } from "./useConnection.js";
import { useAppScreens } from "./useAppScreens.js";
import { markAppScreens } from "./appScreens.js";
import { createFleetStore } from "./fleetStore.js";
import { documentOf } from "./openDocument.js";
import mediaLog from "../logging/mediaLog.js";
import { useClientIdentity } from "../identity/useClientIdentity.js";
import { TIMING } from "../constants.js";
import { isStation } from '../shared/refusal.js';
import { UNNAMED_BROWSER } from "./deviceDisplay.js";
import { deviceNow } from './houseNow.js';
import { canonicalFleetEntries, canonicalFleetId, sortFleetDevices } from "./browserLiveness.js";
import { useScreenRegistry, mergeRegistryNames, registryLagsLiveNames } from "../house/useScreenRegistry.js";

export const FleetContext = createContext(null);

const browserDeviceId = (clientId) => `browser:${clientId}`;

// Announcing a screen also advances lastSeen. Only registry changes that
// affect its name, room, aliases or listing need another household read.
function sameRegistration(previous, screen) {
  return previous?.id === screen.id && previous.name === screen.name
    && (previous.room ?? null) === (screen.room ?? null)
    && previous.renamedAt === screen.renamedAt
    && (previous.retiredAt ?? null) === (screen.retiredAt ?? null)
    && Boolean(previous.lastPlayed) === Boolean(screen.lastPlayed)
    && (previous.aliases?.length ?? 0) === (screen.aliases?.length ?? 0)
    && (screen.aliases ?? []).every(id => previous.aliases.includes(id));
}

function playbackSnapshot(message) {
  return {
    sessionId: message.sessionId,
    state: message.state,
    currentItem: message.currentItem ?? null,
    queue: message.queue ?? [],
    position: message.position ?? null,
    ...(message.positionKnown === false && { positionKnown: false }),
    config: message.config ?? null,
    displayName: message.displayName,
    meta: {
      ownerId: message.ownerId,
      revision: message.revision,
      origin: message.origin ?? null,
      updatedAt: message.lastHeardAt ?? message.ts,
    },
  };
}

export function FleetProvider({ children }) {
  const { devices: configuredDevices, loading, error: rosterError, refreshFailed, refresh } = useDevices();
  // A read that never answers must not hold the page: after a while it says so and offers it again.
  const [listAttempt, setListAttempt] = useState(0);
  const listOverdue = useOverdue(loading, listAttempt);
  const retryList = useCallback(() => { setListAttempt(n => n + 1); refresh(); }, [refresh]);
  const directory = useActivityDirectory(!loading && !configuredDevices.length);
  const devices = configuredDevices.length ? configuredDevices : directory;
  const error = directory.length ? null : rosterError;
  // Screens that belong to another app (a piano or Fitness kiosk): marked
  // `appScreen` so destination lists keep them under More.
  const { appScreens, status: appScreensStatus } = useAppScreens();
  const { clientId, displayName, room, markPlaying, registered } = useClientIdentity();
  const storeRef = useRef(null);
  if (!storeRef.current) storeRef.current = createFleetStore();
  const store = storeRef.current;
  const browserEntries = useSyncExternalStore(store.subscribeAll, store.getAll, store.getAll);
  // RQ-HOUSE-06: every row is named by the household screen registry.
  const registry = useScreenRegistry();
  const refreshRegistry = registry.refresh;
  const namesOverdue = useOverdue(!registry.loaded);
  // The screens can be shown by their configured names while the household's own are missing.
  const namesReady = registry.loaded || namesOverdue;
  const namesUnread = namesOverdue || (!!registry.error && !registry.screens.length);
  const unread = useMemo(() => ({ list: listOverdue, names: namesUnread }), [listOverdue, namesUnread]);
  const initialIdentity = useRef({ id: browserDeviceId(clientId), name: displayName, room: room ?? null });
  const lastRegistration = useRef(null);
  useEffect(() => {
    if (!registered?.id || lastRegistration.current === registered) return;
    // Let a cold-start announce share the initial list read. Its answer may
    // already include this browser, even when the announce resolved first.
    const previous = lastRegistration.current;
    if (!registry.loaded && !previous && registered.id === initialIdentity.current.id
      && registered.name === initialIdentity.current.name && (registered.room ?? null) === initialIdentity.current.room) return;
    lastRegistration.current = registered;
    const known = previous ?? registry.byId.get(registered.id);
    const wasNotSeenLately = !previous && registry.notSeenLately.some(screen => screen.id === registered.id);
    if (!sameRegistration(known, registered) || wasNotSeenLately) refreshRegistry();
  }, [registered, registry, refreshRegistry]);
  // A browser that actually plays becomes a registered screen even if nobody named it.
  const localState = browserEntries.get(browserDeviceId(clientId))?.snapshot?.state;
  useEffect(() => {
    if (localState === 'playing') markPlaying?.();
  }, [localState, markPlaying]);
  // RQ-STEER-13: the screens a Pause all paused, so Resume all brings back
  // exactly those. Shared by the house view and the handle.
  const [resumable, setResumable] = useState(null);
  const quiet = useMemo(() => ({ resumable, setResumable }), [resumable]);

  useEffect(() => subscribeTopic(topics.playbackState, (message) => {
    if (!message?.identity?.clientId || !message?.deviceId || !message?.state) return;
    store.receive({
      deviceId: message.deviceId,
      snapshot: playbackSnapshot(message),
      reason: 'change',
      ts: message.ts,
      identity: message.identity,
      connected: message.connected,
      lastHeardAt: message.lastHeardAt,
      staleAfterMs: TIMING.BROWSER_UNCERTAIN_AFTER_MS,
    });
  }), [store]);

  // Physical screens come from the configured fleet (or the activity
  // directory). A named browser can still go offline under its previous ID.
  const stateIds = useMemo(() => {
    const ids = devices.map(device => device.id);
    for (const screen of registry.screens ?? []) if (screen.id?.startsWith('browser:')) ids.push(screen.id);
    return ids.flatMap(id => {
      const screen = registry.byId.get(screenIdFor(id));
      const aliases = Array.isArray(screen?.aliases) ? screen.aliases.map(deviceIdForScreen) : [];
      return screen ? [id, deviceIdForScreen(screen.id), ...aliases] : [id];
    });
  }, [devices, registry.screens, registry.byId]);
  useDeviceTopics(stateIds, DEVICE_STATE_TOPIC, (msg, deviceId) => {
    if (!msg.snapshot && msg.reason !== 'offline') return;
    // `staleAfterMs` is left at the store's default (DEVICE_STALE_AFTER_MS,
    // 25s: the server's unsure threshold, so 2.5 missed beats of a 10s heartbeat). `isStale` here feeds
    // several OTHER consumers (RemoteSessionController, PeekPanel,
    // CastTargetProvider, AimLabel, useRemoteStopFeedback) that all expect this 25s meaning — widening it to the
    // fleet's own two-minute uncertainty window (previously done here)
    // silently widened staleness for all of them too. The two-minute
    // uncertainty re-render below is driven independently, without
    // touching this store timer or its `isStale` flag at all.
    store.receive({
      deviceId,
      snapshot: msg.snapshot ?? null,
      reason: msg.reason ?? 'change',
      ts: msg.ts,
      // Present only on a server replay of a cached snapshot (server-clock
      // age); keeps a long-silent screen from looking freshly heard.
      ageMs: msg.ageMs,
    });
  });

  // Nothing else re-renders this provider purely from the passage of time —
  // `browserEntries` only changes when a new message arrives or the WS
  // drops. A device that goes silent (no further device-state broadcasts,
  // with or without the WS itself staying up) would otherwise freeze on
  // whichever state was last rendered, forever. Schedule a re-render for the
  // EARLIEST upcoming two-minute-uncertainty boundary across all live
  // entries (browser and physical alike; markAllStale on a WS drop doesn't
  // touch `receivedAt`, so this boundary is unaffected by whether the store
  // itself is currently marking things stale for the unrelated 15s purpose
  // above), and reschedule for the next one each time it fires.
  const [uncertaintyTick, forceUncertaintyTick] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    let timer = null;
    const scheduleNext = () => {
      const now = Date.now();
      let earliestBoundary = Infinity;
      for (const [, entry] of browserEntries) {
        const heard = entry?.receivedAt ?? entry?.lastSeenAt;
        if (!entry || entry.offline === true || heard == null) continue;
        // Receipt time, not the sender's (possibly skewed) timestamp.
        const boundary = new Date(heard).getTime() + TIMING.BROWSER_UNCERTAIN_AFTER_MS;
        if (boundary > now && boundary < earliestBoundary) earliestBoundary = boundary;
      }
      if (earliestBoundary === Infinity) return;
      timer = setTimeout(() => {
        forceUncertaintyTick();
        scheduleNext();
      }, Math.max(0, earliestBoundary - now));
    };
    scheduleNext();
    return () => { if (timer) clearTimeout(timer); };
  }, [browserEntries]);

  const connection = useConnection({
    onLost: useCallback(() => {
      store.markAllStale({ exclude: id => id.startsWith('browser:') });
      mediaLog.wsDisconnected({});
    }, [store]),
    onOpen: useCallback((recovered) => {
      if (recovered) {
        refresh();
        refreshRegistry();
      }
      mediaLog.wsConnected({});
    }, [refresh, refreshRegistry]),
  });
  useVisibleRefresh({ reload: refresh });

  const entries = useMemo(() => canonicalFleetEntries(browserEntries, registry.byId),
    [browserEntries, registry.byId, uncertaintyTick]);
  const everyDevice = useMemo(() => {
    const rows = new Map();
    for (const device of devices) {
      const id = canonicalFleetId(device.id, registry.byId);
      if (!rows.has(id) || device.id === id) rows.set(id, { ...device, id });
    }
    for (const [id, entry] of entries) {
      if (rows.has(id) || !entry.sourceId.startsWith('browser:')) continue;
      const local = entry.sourceId === browserDeviceId(clientId);
      rows.set(id, {
        id,
        name: entry.identity?.name ?? entry.snapshot?.displayName ?? (local ? displayName : UNNAMED_BROWSER),
        liveName: entry.sourceId === id ? entry.identity?.name : null,
        room: entry.identity?.room,
        type: 'browser',
        isLocal: local,
        isStale: entry.isStale,
        connected: entry.connected,
        lastHeardAt: entry.lastSeenAt,
      });
    }
    const merged = [...rows.values()].map(device => {
      // This page itself stays, whatever the household's list says.
      const removed = !device.isLocal && device.id !== browserDeviceId(clientId) && !!registry.byId?.get?.(screenIdFor(device.id))?.retiredAt;
      const entry = entries.get(device.id);
      const state = entry?.displayState ?? device.state ?? 'unknown';
      return {
        ...device, state, displayState: state, ...(removed && { removed }),
        ...(entry && entry.sourceId !== device.id ? { sourceId: entry.sourceId } : {}),
        ...(entry?.sourceId === browserDeviceId(clientId) ? { isLocal: true } : {}),
      };
    });
    return markAppScreens(sortFleetDevices(mergeRegistryNames(merged, registry.byId)), appScreens);
  }, [devices, entries, clientId, displayName, registry.byId, appScreens]);

  // Playback can arrive before the registry. Don't start a poll under
  // an alias while its canonical activity grant is still being resolved.
  const [activityAccess, setActivityAccess] = useState(null);
  // Read again when the house is lost or found, not when the first link opens.
  const [activitiesRead, setActivitiesRead] = useState(() => new Set());
  const activities = useFleetActivities(namesReady ? everyDevice : [], connection !== 'lost',
    { clientId, onAccess: setActivityAccess, onRead: setActivitiesRead, store });
  // One the household removed is gone from every list, but while something is on: it has to be stopped somewhere.
  const fleetDevices = useMemo(() => everyDevice.filter(device => {
    if (!device.removed) return true;
    const now = deviceNow(device, { entry: entries.get(device.id), activity: activities.get(device.id), lost: connection === 'lost' });
    return !!now && (now.sure || connection === 'lost');
  }), [everyDevice, entries, activities, connection]);

  // Another device was renamed since the list was read: re-read it (at most
  // every 10 s) so its room and "(was …)" catch up too.
  const lastLagRefresh = useRef(0);
  useEffect(() => {
    const otherDevices = fleetDevices.filter(device => device.id !== browserDeviceId(clientId));
    if (!registryLagsLiveNames(otherDevices, registry.byId)) return;
    if (Date.now() - lastLagRefresh.current < 10_000) return;
    lastLagRefresh.current = Date.now();
    refreshRegistry();
  }, [clientId, fleetDevices, registry.byId, refreshRegistry]);

  // What a screen is in use for decides where it is drawn, so the page waits for that too.
  const { settled: statesSettled, known: statesKnown } = useFirstAnswers({
    connection, ids: stateIds, idsKnown: !loading && namesReady,
    read: fleetDevices.every(device => activitiesRead.has(device.id)),
  });
  const value = useMemo(
    () => ({ devices: fleetDevices, entries, activities, activityAccess, store, loading, error, refreshFailed, refresh, retryList, unread, connection, statesSettled, statesKnown, identity: { clientId, deviceId: browserDeviceId(clientId) }, registry, quiet, appScreens, appScreensStatus }),
    [activities, activityAccess, fleetDevices, entries, store, loading, error, refreshFailed, refresh, retryList, unread, connection, statesSettled, statesKnown, clientId, registry, quiet, appScreens, appScreensStatus]
  );

  return <FleetContext.Provider value={value}>{children}</FleetContext.Provider>;
}

export default FleetProvider;

/** While nobody is signed in the page does not ask by itself: it asks again when somebody comes back to it after this. */
const SIGNED_OUT_REST_MS = 60_000;
/** How long the reads of the single screens wait for the one that covers them all. */
const SUMMARIES_WAIT_MS = 2_000;

/** What every screen this viewer may see has on now, in one read. */
async function readSummaries(signal) {
  const response = await daysideApiResponse('/api/v1/device/activities?version=1', { signal, withContentType: false });
  if (!response.ok) throw Object.assign(new Error('Activity read failed'), { status: response.status });
  const { devices } = await response.json();
  return Array.isArray(devices) ? devices.map(readSnapshot) : [];
}

// Fetch every page before validation so parent references and the primary
// survive page boundaries. Never keep a partial or previously authorized set.
async function readActivities(deviceId, since, signal, known) {
  const reader = deviceActivityReader(deviceId, { signal });
  const revision = known ?? (await reader.summary(since)).revision;
  const { rows: activities, last: page } = await reader.rows('detail', revision);
  const snapshot = readSnapshot({ ...page, activities });
  snapshot.readAt = Date.now();
  if (Number.isSafeInteger(page.lastContactAt)) snapshot.lastContactAt = page.lastContactAt;
  // Dated on this page's clock: the house's own may differ. An older server gives no age.
  if (Number.isSafeInteger(page.lastContactAgoMs)) snapshot.heardAt = Date.now() - page.lastContactAgoMs;
  return snapshot;
}

// The server holds a read open only for a few seconds, so one that hangs has failed: it must not keep its place among
// the open reads, or keep what was read before it from being marked as old.
function readInTime(deviceId, since, signal, known) {
  const own = new AbortController();
  let stop;
  const ended = new Promise((_, reject) => {
    stop = () => { own.abort(); reject(Object.assign(new Error('The activity read was ended'), { hung: true })); };
  });
  const timer = setTimeout(stop, TIMING.ACTIVITY_READ_TIMEOUT_MS);
  signal.addEventListener('abort', stop, { once: true });
  return Promise.race([readActivities(deviceId, since, own.signal, known), ended]).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  });
}

// Enrolled stations can have a fleet activity grant without access to
// device configuration. Only discover IDs the server projected for this viewer.
export function useActivityDirectory(enabled) {
  const [devices,setDevices] = useState([]);
  useEffect(()=>{
    if (!enabled) { setDevices([]); return; }
    const controller = new AbortController();
    let timer;
    let offReturn;
    async function refresh() {
      let rows = [];
      let nobody = false;
      try {
        rows = (await readSummaries(controller.signal)).map(({deviceId})=>({id:deviceId}));
      } catch (error) {
        // A previous viewer's directory must not survive a failed refresh.
        nobody = error.status === 401;
      }
      if (controller.signal.aborted) return;
      setDevices(rows);
      if (nobody && !isStation()) offReturn = onReturn(refresh,SIGNED_OUT_REST_MS);
      else timer=setTimeout(refresh,rows.length ? 15000 : 30000);
    }
    void refresh();
    const offToken = subscribeToken(()=>{ clearTimeout(timer); offReturn?.(); void refresh(); });
    return ()=>{ controller.abort(); clearTimeout(timer); offReturn?.(); offToken(); };
  },[enabled]);
  return enabled ? devices : [];
}

export function useFleetActivities(devices, connected, { clientId, onAccess, onRead, store } = {}) {
  const key = JSON.stringify([...new Set(devices.map(d => d.id))].sort());
  // A 403 belongs to the viewer and target. Reconnecting or rediscovering
  // an alias does not change the viewer's access. Signing in or pairing can.
  const [session, changeSession] = useReducer(n => n + 1, 0);
  useEffect(() => subscribeToken(changeSession), []);
  const viewer = useMemo(() => ({ denied: new Set(), access: 'unknown', outAt: 0, read: new Set(), readAt: new Map(), empty: new Map() }), [clientId, session]);
  const [frames, setFrames] = useState(null);
  useEffect(() => () => store?.forgetDocuments(), [viewer, store]);
  const wasLost = useRef(false);
  const accessListener = useRef(onAccess);
  const readListener = useRef(onRead);
  useEffect(() => { accessListener.current = onAccess; readListener.current = onRead; }, [onAccess, onRead]);
  useEffect(() => {
    const ids = JSON.parse(key);
    const controller = new AbortController();
    const timers = new Map();
    // Devices whose last answer still stands though a read of it was lost: id -> what calls the end of the grace off.
    const standing = new Map();
    const { denied } = viewer;
    let offReturn;
    // Refused devices: id -> what calls off asking again when somebody comes back to the page. A household screen waits
    // for a new pairing or a change of its areas.
    const refusedRests = new Map();
    const restRefused = (id) => { if (!isStation()) refusedRests.set(id, onReturn(() => retry(id), SIGNED_OUT_REST_MS)); };
    for (const id of ids) if (denied.has(id)) restRefused(id);
    // What this viewer last read stands until it is read again; while the house is out of touch it is marked as old.
    setFrames(previous => {
      if (previous?.viewer !== viewer) return { viewer, activities: viewer.empty };
      const kept = ids.filter(id => previous.activities.has(id)).map(id => [id, previous.activities.get(id)]);
      return { viewer, activities: new Map(connected ? kept : kept.map(([id, frame]) => [id, { ...frame, stale: true }])) };
    });
    readListener.current?.(new Set(viewer.read));
    function publishAccess() {
      accessListener.current?.({ state: viewer.access, denied: new Set(denied), retry });
    }
    /** 'unknown' until the first answer, then 'signed-in' or 'signed-out': one state for the page, set by any read. */
    function setAccess(access) {
      if (viewer.access === access) return;
      viewer.access = access;
      publishAccess();
    }
    // Nobody is signed in here, which no other screen's read would answer differently: they all end. They start again
    // with a sign-in (`session`), a new connection, a tap, or somebody coming back to the page.
    function signedOut() {
      viewer.outAt = Date.now();
      pending.length = 0;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      for (const callOff of standing.values()) callOff();
      standing.clear();
      fresh.clear();
      for (const id of ids) { store?.receiveDocument(id, undefined); viewer.read.add(id); }
      setFrames({ viewer, activities: viewer.empty });
      readListener.current?.(new Set(viewer.read));
      setAccess('signed-out');
      rest();
    }
    function rest() {
      offReturn?.();
      if (isStation()) {
        const timer = setTimeout(start, SIGNED_OUT_REST_MS);
        offReturn = () => clearTimeout(timer);
      } else offReturn = onReturn(start, Math.max(0, viewer.outAt + SIGNED_OUT_REST_MS - Date.now()));
    }
    /** `retry(id)` asks again for a refused screen; `retry()` for all of them while nobody was signed in. */
    function retry(id) {
      if (id === undefined && viewer.access === 'signed-out' && !controller.signal.aborted) { offReturn?.(); void start(); return; }
      if (controller.signal.aborted || !ids.includes(id) || !denied.delete(id)) return;
      refusedRests.get(id)?.();
      refusedRests.delete(id);
      publishAccess();
      subscribe(id);
    }
    // Limit open long polls so media and transport can use the same HTTP origin.
    const pending = [];
    let running = 0;
    function subscribe(id, revision, known) {
      // An open remote does not wait behind the other screens' reads.
      if (store?.isWatched(id)) { void poll(id, revision, known); return; }
      pending.push({ id, revision, known });
      if (running >= 3) return;
      resume();
    }
    function resume() {
      if (controller.signal.aborted || !pending.length) return;
      const { id, revision, known } = pending.shift();
      running++;
      poll(id, revision, known).finally(() => {
        running--;
        resume();
      });
    }
    const fresh = new Set();
    const markOld = (id) => setFrames(previous => {
      const last = previous.activities.get(id);
      return last ? { viewer, activities: new Map(previous.activities).set(id, { ...last, stale: true }) } : previous;
    });
    async function poll(id, since, known) {
      let frame;
      let delay = 100;
      let raced = false;
      let refused = false;
      let nobody = false;
      let hung = false;
      try {
        frame = await readInTime(id, since, controller.signal, known);
      } catch (error) {
        // Retry a racing revision from summary. Back off on legacy servers.
        raced = error.status === 409;
        refused = [401, 403, 404].includes(error.status);
        nobody = error.status === 401;
        hung = error.hung === true;
        if (error.status === 403) delay = null;
        else if (!raced) delay = refused ? 60000 : 5000;
      }
      if (controller.signal.aborted) return;
      if (nobody) { if (viewer.access !== 'signed-out') signedOut(); return; }
      // Asked before another read found nobody signed in.
      if (viewer.access === 'signed-out') return;
      if (frame) setAccess('signed-in');
      // The screen moved on between the two reads: what was read before stands until the next one.
      if (raced) { timers.set(id, setTimeout(() => subscribe(id), delay)); return; }
      if (frame || refused) store?.receiveDocument(id, frame ? documentOf(frame) : undefined);
      else store?.loseDocument(id);
      if (frame) viewer.readAt.set(id, Date.now());
      if (!frame && !refused && !hung && fresh.has(id)) {
        // A gap this short changes nothing on the page (useConnection.js), so ask again soon.
        if (!standing.has(id)) standing.set(id, afterSeen(() => { fresh.delete(id); markOld(id); }, RECONNECTING_GRACE_MS));
        timers.set(id, setTimeout(() => subscribe(id), 1000));
        return;
      }
      standing.get(id)?.();
      standing.delete(id);
      if (frame) fresh.add(id); else fresh.delete(id);
      // A read that failed says nothing about the screen: its last answer stands, marked as old. A refusal takes it
      // away at once.
      setFrames(previous => {
        const last = previous.activities.get(id);
        if (!frame && !last) return previous;
        const activities = new Map(previous.activities);
        if (frame) activities.set(id, frame);
        else if (!refused) activities.set(id, { ...last, stale: true });
        else activities.delete(id);
        return { viewer, activities };
      });
      if (!viewer.read.has(id)) {
        viewer.read.add(id);
        readListener.current?.(new Set(viewer.read));
      }
      if (delay === null) {
        denied.add(id);
        restRefused(id);
        publishAccess();
        const page = globalThis.location?.pathname?.split('/')[1];
        const surface = ['media', 'feed', 'share', 'dispatch'].includes(page) ? page : 'other';
        mediaLog.fleetActivityStopped({ surface, status: 403, denied: denied.size });
        return;
      }
      timers.set(id, setTimeout(() => subscribe(id, frame?.revision), delay));
    }
    const offWatch = store?.onWatch((id) => {
      const at = pending.findIndex((row) => row.id === id);
      if (at < 0) return;
      const [row] = pending.splice(at, 1);
      subscribe(id, row.revision, row.known);
    });
    publishAccess();
    let starting = false;
    /** One read for all screens says who is signed in and what each has on; then each is followed by itself. */
    async function start() {
      const wanted = () => ids.filter((id) => !denied.has(id));
      if (starting || controller.signal.aborted) return;
      let known = new Map();
      if (wanted().length > 1) {
        starting = true;
        const own = new AbortController();
        const stop = () => own.abort();
        const timer = setTimeout(stop, SUMMARIES_WAIT_MS);
        controller.signal.addEventListener('abort', stop, { once: true });
        const ended = new Promise((_, reject) => { own.signal.addEventListener('abort', () => reject(new Error('The summaries took too long')), { once: true }); });
        try {
          known = new Map((await Promise.race([readSummaries(own.signal), ended])).map((page) => [page.deviceId, page.revision]));
        } catch (error) {
          if (!controller.signal.aborted && error.status === 401) { starting = false; signedOut(); return; }
          // A server without this read, or a refusal of the whole list: each screen is asked for by itself.
        } finally {
          clearTimeout(timer);
          controller.signal.removeEventListener('abort', stop);
          starting = false;
        }
        if (controller.signal.aborted) return;
        if (known.size) setAccess('signed-in');
      }
      if (viewer.access === 'signed-out') viewer.access = 'unknown';
      for (const id of wanted()) subscribe(id, undefined, known.get(id));
    }
    // Rows that come and go do not ask again for somebody who is not there.
    if (viewer.access === 'signed-out' && !wasLost.current) {
      for (const id of ids) viewer.read.add(id);
      readListener.current?.(new Set(viewer.read));
      rest();
    } else void start();
    wasLost.current = !connected;
    return () => {
      controller.abort();
      offReturn?.();
      offWatch?.();
      for (const timer of timers.values()) clearTimeout(timer);
      for (const callOff of standing.values()) callOff();
      for (const callOff of refusedRests.values()) callOff();
    };
  }, [key, connected, viewer, store]);
  // What is marked as old stands for as long as a silent screen's state does, whatever the reads are doing.
  useEffect(() => {
    const endOf = ({ viewer: { readAt } }, id) => (readAt.get(id) ?? 0) + TIMING.BROWSER_UNCERTAIN_AFTER_MS;
    const ends = [...(frames?.activities ?? [])].filter(([, frame]) => frame.stale).map(([id]) => endOf(frames, id));
    if (!ends.length) return undefined;
    const timer = setTimeout(() => setFrames(previous => ({
      ...previous,
      activities: new Map([...previous.activities].filter(([id, frame]) => !frame.stale || endOf(previous, id) > Date.now())),
    })), Math.max(0, Math.min(...ends) - Date.now()));
    return () => clearTimeout(timer);
  }, [frames]);
  // Never show the previous viewer's activity while the new effect starts.
  return frames?.viewer === viewer ? frames.activities : viewer.empty;
}
