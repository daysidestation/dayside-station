/**
 * MixProvider: mounts a screen's Device Mix in the browser.
 *
 * Boot (spec §5f, plan Task 7):
 *   1. in a layout effect, before any child renders (children render once it
 *      has run, so no source binds against an empty mix): the store is reset
 *      for this device/app and loaded from the offline cache
 *      (`audio-mix:<deviceId>`), else a seed at the code defaults;
 *   2. GET /api/v1/device/<id>/mix (taken unless a newer frame already was;
 *      a known device with no mix yet answers 404 NO_MIX, and step 3 creates it);
 *   3. PUT …/mix/surface { app, channels } (the screen advertises its channels);
 *   4. when the mix is not yet migrated and the app has a legacy import:
 *      POST …/mix/import once; and once more when the importer's `version`
 *      is newer than the mix's `importVersion` (a corrected importer), which
 *      it is told (`legacyImport({previousVersion})`, null when never migrated);
 *   5. any change made while offline is sent as an absolute value.
 * A failed boot is retried on a backoff timer (1, 2, 5, 10, then every 30 s)
 * and at once on a socket reconnect. The `device-mix:<id>` subscription is
 * opened at mount, before the GET, so nothing published during boot is
 * missed; the store's revision gate makes the order safe.
 *
 * Local changes are laid over the server's view as pending values (the
 * server revision never runs ahead), then PUT …/mix with their origin; the
 * ack confirms the channel. A transient failure keeps the pending value and
 * resends it as an absolute level on the same backoff timer and on reconnect
 * (origin `local-touch`, so nobody is shown a toast for it; the server takes
 * only remote|local-touch|local-key over HTTP), then re-reads the mix. A
 * remote command's `commandId` rides the write and every resend, so the
 * server's dedupe recognises a phone retry of a command already taken. A
 * refusal answers its code, drops the pending value and re-reads the mix.
 *
 * A content trim set here (`setContentTrim`, the volume control of what is
 * playing) is laid over the view as a pending trim, then PUT …/mix/content-trim;
 * the answered view is taken. A transient failure keeps it pending and resends
 * it with the pending levels; a refusal drops it and re-reads the mix.
 *
 * No `deviceId` (or an id the server does not know): local-only. Levels
 * still apply and are cached under `audio-mix:local:<app>`.
 */
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { DEVICE_MIX_TOPIC } from '../../../../shared/contracts/media/topics.mjs';
import { DEFAULT_CHANNEL_LEVELS, isMixChannel } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { DEFAULT_RANGE_DB, DEFAULT_STEP, clampTrimDb } from '../../../../shared/contracts/audio-mix/levels.mjs';
import { pickMixValue } from '../../../../shared/contracts/audio-mix/mixCommand.mjs';
import { getMixStore } from './mixStore.js';
import { mixCacheKey, readMixCache, writeMixCache } from './mixCache.js';
import { registerMixController } from './mixCommandHandler.js';
import { getMixLogger } from './mixLog.js';
import { VolumeChangeToast } from '../ux/VolumeChangeToast.jsx';

const MixContext = createContext(null);

// Origins the server takes over HTTP; anything else is sent as local-touch.
const HTTP_ORIGINS = ['remote', 'local-touch', 'local-key'];
const wireOrigin = (origin) => (HTTP_ORIGINS.includes(origin) ? origin : 'local-touch');

/** Backoff for a failed boot or write while the socket stays up. */
export const MIX_RETRY_MS = Object.freeze([1000, 2000, 5000, 10000, 30000]);

const declaredOf = (declaration) => (declaration?.channels ?? []).filter((c) => c !== 'master' && isMixChannel(c));

function seedView({ deviceId, declaration, defaults }) {
  const advertised = ['master', ...declaredOf(declaration)];
  const levelOf = (c) => (Number.isFinite(defaults?.[c]) ? defaults[c] : DEFAULT_CHANNEL_LEVELS[c]);
  return {
    deviceId: deviceId ?? null,
    revision: 0,
    curve: { kind: 'db', rangeDb: DEFAULT_RANGE_DB },
    step: DEFAULT_STEP,
    channels: Object.fromEntries(advertised.map((c) => [c, { level: levelOf(c), muted: false }])),
    locks: [],
    migrated: false,
    contentTrims: {},
    advertisement: { channels: advertised, step: DEFAULT_STEP, locks: [], phoneVolume: 'master' },
  };
}

/** A cached or seeded view, with any newly declared channel filled at its default. */
function withDeclaredChannels(view, declaration, defaults) {
  const channels = { ...view.channels };
  for (const c of ['master', ...declaredOf(declaration)]) {
    if (!channels[c]) channels[c] = { level: Number.isFinite(defaults?.[c]) ? defaults[c] : DEFAULT_CHANNEL_LEVELS[c], muted: false };
  }
  return { ...view, channels };
}

const isRefusal = (err) => {
  const s = Number(err?.status);
  return Number.isFinite(s) && s >= 400 && s < 500 && s !== 408 && s !== 429 && !err?.transient;
};

function createMixSync({ deviceId, app, identity, getDeclaration, getLegacyImport, fromCache }) {
  const store = getMixStore();
  const log = getMixLogger;
  const base = deviceId ? `api/v1/device/${encodeURIComponent(deviceId)}/mix` : null;
  let mode = deviceId ? 'server' : 'local';
  let booted = false;
  let booting = null;
  let flushing = null;
  let disposed = false;
  let bootLogged = false;
  let retryTimer = null;
  let attempt = 0;

  // Store writes only while this provider still owns the store.
  const owns = () => !disposed && store.getIdentity() === identity;
  const take = (view, opts) => (owns() && view?.channels ? store.setView(view, opts) : false);

  const logBoot = (migrated) => {
    if (bootLogged) return;
    bootLogged = true;
    log().info('audio-mix.boot', { deviceId: deviceId ?? null, app, channels: declaredOf(getDeclaration()), migrated, fromCache, mode });
  };

  function scheduleRetry() {
    if (disposed || mode !== 'server' || retryTimer != null) return;
    const ms = MIX_RETRY_MS[Math.min(attempt, MIX_RETRY_MS.length - 1)];
    attempt += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void recover();
    }, ms);
  }

  function cancelRetry() {
    if (retryTimer != null) clearTimeout(retryTimer);
    retryTimer = null;
  }

  async function recover() {
    if (disposed || mode !== 'server') return;
    if (!booted) await boot();
    else await flushPending();
  }

  async function resync() {
    if (mode !== 'server' || disposed) return;
    try {
      take(await DaysideAPI(base));
    } catch (err) {
      log().warn('audio-mix.resync-failed', { deviceId, status: err?.status ?? null, error: err?.message });
    }
  }

  /** One write. Resolves the outcome; a transient failure keeps the value pending and arms a retry. */
  async function send(channel, entry, body) {
    entry.state = 'sending';
    try {
      const ack = await DaysideAPI(base, body, 'PUT');
      if (owns()) {
        if (ack?.appliedAs) store.confirm({ ...ack.appliedAs, channel: ack.appliedAs.channel ?? channel });
        store.clearPending(channel, entry);
      }
      attempt = 0;
      return { ok: true, appliedAs: ack?.appliedAs ?? null };
    } catch (err) {
      if (isRefusal(err)) {
        if (owns()) store.clearPending(channel, entry);
        const code = err?.body?.code ?? 'INVALID_VALUE';
        log().info('audio-mix.refused', { deviceId, channel, code, origin: body.origin, local: false });
        void resync();
        return { ok: false, code };
      }
      entry.state = 'failed';
      log().warn('audio-mix.write-failed', { deviceId, channel, status: err?.status ?? null, error: err?.message });
      scheduleRetry();
      return { ok: true, pending: true };
    }
  }

  /** One content-trim write; same outcomes as `send`. */
  async function sendTrim(selector, entry, origin) {
    entry.state = 'sending';
    try {
      const ack = await DaysideAPI(`${base}/content-trim`, { selector, db: entry.db, origin: wireOrigin(origin) }, 'PUT');
      if (owns()) {
        if (ack?.view) take(ack.view);
        store.clearPendingTrim(selector, entry);
      }
      attempt = 0;
      return { ok: true, selector, db: ack?.db ?? entry.db, previous: ack?.previous ?? null };
    } catch (err) {
      if (isRefusal(err)) {
        if (owns()) store.clearPendingTrim(selector, entry);
        const code = err?.body?.code ?? 'INVALID_VALUE';
        log().info('audio-mix.content-trim.refused', { deviceId, selector, code, origin });
        void resync();
        return { ok: false, code };
      }
      entry.state = 'failed';
      log().warn('audio-mix.content-trim.write-failed', { deviceId, selector, status: err?.status ?? null, error: err?.message });
      scheduleRetry();
      return { ok: true, selector, db: entry.db, pending: true };
    }
  }

  /** Resend every pending value not already in flight, as an absolute level; then re-read the mix. */
  function flushPending() {
    if (mode !== 'server' || disposed) return Promise.resolve();
    if (flushing) return flushing;
    flushing = (async () => {
      for (const [channel, entry] of Object.entries(store.getPending())) {
        if (entry.state === 'sending') continue;
        const res = await send(channel, entry, {
          channel, level: entry.level, muted: entry.muted, origin: 'local-touch',
          ...(entry.commandId ? { commandId: entry.commandId } : {}),
        });
        if (res.pending) return; // still offline: the timer or the next reconnect tries again
        if (!res.ok) log().warn('audio-mix.retry-refused', { deviceId, channel, code: res.code });
      }
      for (const [selector, entry] of Object.entries(store.getPendingTrims())) {
        if (entry.state === 'sending') continue;
        const res = await sendTrim(selector, entry, 'local-touch');
        if (res.pending) return;
      }
      await resync();
    })().finally(() => { flushing = null; });
    return flushing;
  }

  async function runBoot() {
    try {
      // A known device with no mix yet answers NO_MIX: declaring this
      // screen's surface is what gives it one (nothing else creates it).
      const view = await DaysideAPI(base).catch((err) => {
        if (Number(err?.status) === 404 && err?.body?.code === 'NO_MIX') return null;
        throw err;
      });
      if (!owns()) return;
      if (view) take(view);
      let current = view ?? {};
      const declared = await DaysideAPI(`${base}/surface`, { app, channels: declaredOf(getDeclaration()) }, 'PUT');
      if (!owns()) return;
      if (declared?.channels) {
        take(declared);
        current = declared;
      }
      const legacyImport = getLegacyImport();
      // Import when the mix was never migrated, or once more when this
      // importer is a newer version than the one that migrated it (a
      // repair: the server replaces only what the older import left as is).
      const importerVersion = Number.isInteger(legacyImport?.version) ? legacyImport.version : 1;
      const outdated = current.migrated && Number.isInteger(current.importVersion) && current.importVersion < importerVersion;
      if (typeof legacyImport === 'function' && (!current.migrated || outdated)) {
        let data = null;
        const previousVersion = current.migrated ? (Number.isInteger(current.importVersion) ? current.importVersion : 1) : null;
        try { data = legacyImport({ previousVersion }); } catch (err) {
          log().warn('audio-mix.legacy-import-failed', { deviceId, error: err?.message });
        }
        const body = {
          channels: data?.channels ?? {}, contentTrims: data?.contentTrims ?? {},
          ...(Number.isInteger(data?.version) ? { version: data.version } : {}),
          ...(data?.replaces && typeof data.replaces === 'object' ? { replaces: data.replaces } : {}),
        };
        const res = await DaysideAPI(`${base}/import`, body, 'POST');
        if (!owns()) return;
        if (res?.view?.channels) {
          take(res.view);
          current = res.view;
        }
        log().info('audio-mix.legacy-imported', {
          deviceId, app, seeded: res?.seeded ?? null, version: body.version ?? 1, previousVersion: current.importVersion ?? null,
          channels: Object.keys(body.channels), contentTrims: Object.keys(body.contentTrims).length,
        });
      }
      booted = true;
      attempt = 0;
      logBoot(Boolean(current.migrated));
      if (Object.keys(store.getPending()).length || Object.keys(store.getPendingTrims()).length) await flushPending();
    } catch (err) {
      if (disposed) return;
      if (Number(err?.status) === 404) {
        mode = 'local';
        log().warn('audio-mix.device-unknown', { deviceId, app });
        logBoot(false);
        return;
      }
      log().warn('audio-mix.boot-failed', { deviceId, status: err?.status ?? null, error: err?.message, attempt });
      logBoot(null);
      scheduleRetry();
    }
  }

  function boot() {
    if (mode !== 'server' || disposed) return Promise.resolve();
    if (!booting) booting = runBoot().finally(() => { booting = null; });
    return booting;
  }

  /** `commandId` (a remote command's) rides the write and any resend, for the server's dedupe. */
  async function apply(value, origin = 'local-touch', { commandId } = {}) {
    if (disposed) return { ok: false, code: 'UNSUPPORTED' };
    const res = store.applyLocal(pickMixValue(value), origin);
    if (!res.ok) {
      log().info('audio-mix.refused', { deviceId: deviceId ?? null, channel: value?.channel ?? null, code: res.code, origin, local: true });
      return res;
    }
    const { channel } = res.appliedAs;
    if (commandId) res.entry.commandId = commandId;
    if (mode !== 'server') {
      store.commitLocal(channel, res.entry);
      return { ok: true, appliedAs: { ...res.appliedAs, revision: store.getView()?.revision ?? res.appliedAs.revision } };
    }
    const revision = store.getServerRevision();
    const out = await send(channel, res.entry, {
      ...res.command,
      origin: wireOrigin(origin),
      ...(revision != null ? { revision } : {}),
      ...(commandId ? { commandId } : {}),
    });
    if (!out.ok) return { ok: false, code: out.code };
    if (out.pending) return { ok: true, appliedAs: res.appliedAs, pending: true };
    return { ok: true, appliedAs: out.appliedAs ?? res.appliedAs };
  }

  /** Set one content trim (dB) from this screen. */
  async function setContentTrim(selector, db, origin = 'local-touch') {
    if (disposed) return { ok: false, code: 'UNSUPPORTED' };
    if (typeof selector !== 'string' || !selector || !Number.isFinite(Number(db))) return { ok: false, code: 'INVALID_VALUE' };
    const value = clampTrimDb(Number(db));
    const previous = store.getView()?.contentTrims?.[selector] ?? null;
    const entry = store.setTrimLocal(selector, value);
    if (mode !== 'server') {
      store.commitTrimLocal(selector, entry);
      return { ok: true, selector, db: value, previous };
    }
    const out = await sendTrim(selector, entry, origin);
    if (!out.ok) return out;
    const { pending: wasPending, ...rest } = out;
    return wasPending ? { ...rest, pending: true } : rest;
  }

  async function onReconnect() {
    if (mode !== 'server' || disposed) return;
    cancelRetry();
    attempt = 0;
    if (!booted) { await boot(); return; }
    await flushPending();
  }

  async function redeclare() {
    if (mode !== 'server' || !booted || disposed) return;
    try {
      take(await DaysideAPI(`${base}/surface`, { app, channels: declaredOf(getDeclaration()) }, 'PUT'));
    } catch (err) {
      log().warn('audio-mix.declare-failed', { deviceId, status: err?.status ?? null, error: err?.message });
    }
  }

  return {
    boot, apply, setContentTrim, onReconnect, redeclare,
    isServer: () => mode === 'server',
    dispose() { disposed = true; cancelRetry(); },
  };
}

function MixProviderInner({ deviceId, app, declaration, legacyImport, toast, defaults, locks, masterPolicy, storedMaster, children }) {
  const store = getMixStore();
  const declRef = useRef(declaration);
  declRef.current = declaration;
  const importRef = useRef(legacyImport);
  importRef.current = legacyImport;
  const syncRef = useRef(null);
  const [ready, setReady] = useState(false);

  // Children render only after this has run: they bind sources in their own
  // effects, which must find this device's levels in the store.
  useLayoutEffect(() => {
    const identity = { deviceId: deviceId ?? null, app };
    const cacheKey = mixCacheKey({ deviceId, app });
    const cached = readMixCache(cacheKey);
    const decl = declRef.current ?? null;
    const view = withDeclaredChannels(cached ?? seedView({ deviceId, declaration: decl, defaults }), decl, defaults);
    if (!cached?.channels.master && storedMaster) view.channels.master = storedMaster;
    store.mount({
      identity,
      view, masterPolicy, seedMaster: !cached?.channels.master && !storedMaster,
      declaration: decl,
      locks: locks ?? [],
    });
    const sync = createMixSync({
      deviceId, app, identity,
      getDeclaration: () => declRef.current,
      getLegacyImport: () => importRef.current,
      fromCache: Boolean(cached),
    });
    syncRef.current = sync;

    const offCache = store.subscribe(() => {
      if (store.getIdentity() === identity) writeMixCache(cacheKey, store.getCacheView());
    });
    const release = registerMixController({ apply: sync.apply });
    let offWs = () => {};
    let offStatus = () => {};
    if (deviceId) {
      const topic = DEVICE_MIX_TOPIC(deviceId);
      offWs = wsService.subscribe([topic], (msg) => {
        if (msg?.topic !== topic || !msg.mix?.channels || store.getIdentity() !== identity) return;
        store.setView(msg.mix, { change: msg.change ?? null });
      });
      let wasConnected = null;
      offStatus = wsService.onStatusChange?.(({ connected }) => {
        const reconnected = wasConnected === false && connected;
        wasConnected = Boolean(connected);
        if (reconnected) void sync.onReconnect();
      }) ?? (() => {});
      void sync.boot();
    }
    setReady(true);
    return () => {
      sync.dispose();
      if (syncRef.current === sync) syncRef.current = null;
      offCache();
      release();
      offWs();
      offStatus();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- one provider per device/app (keyed by the wrapper)

  useLayoutEffect(() => {
    store.setMasterPolicy(masterPolicy);
  }, [store, masterPolicy]);

  const channelsKey = declaredOf(declaration).join(',');
  const firstDecl = useRef(true);
  useEffect(() => {
    if (firstDecl.current) { firstDecl.current = false; return; }
    store.setDeclaration(declaration ?? null);
    void syncRef.current?.redeclare();
  }, [declaration, channelsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = useCallback((value, origin, opts) => (syncRef.current ? syncRef.current.apply(value, origin, opts) : unsupported()), []);
  const setContentTrim = useCallback((selector, db, origin) => (syncRef.current ? syncRef.current.setContentTrim(selector, db, origin) : unsupported()), []);
  const view = useSyncExternalStore(store.subscribe, store.getView, store.getView);
  const value = useMemo(() => ({ view, declaration, apply, setContentTrim, deviceId: deviceId ?? null, app }), [view, declaration, apply, setContentTrim, deviceId, app]);

  if (!ready) return null;
  return (
    <MixContext.Provider value={value}>
      {children}
      {toast === false ? null : <VolumeChangeToast corner={toast?.corner ?? 'top-right'} />}
    </MixContext.Provider>
  );
}

/**
 * @param {{deviceId?: string|null, app: string, declaration: object,
 *   legacyImport?: ((context: {previousVersion: number|null}) => ({channels?: object, contentTrims?: object, version?: number, replaces?: object}|null)) & {version?: number},
 *   toast?: {corner: string}|false,
 *   defaults?: Record<string, number>  levels to seed with when there is no cache (before the server answers),
 *   masterPolicy?: object  live normalized master defaults, ceiling and local control permissions,
 *   storedMaster?: object  legacy master setting takes priority over startup defaults,
 *   locks?: string[]  channels this screen locks itself, over whatever the server reports (a change remounts),
 *   children?: React.ReactNode}} props
 */
export function MixProvider({ deviceId = null, app, declaration, legacyImport = null, toast = { corner: 'top-right' }, defaults = null, locks = null, masterPolicy = null, storedMaster = null, children }) {
  return (
    <MixProviderInner key={`${deviceId ?? ''}|${app ?? ''}|${(locks ?? []).join(',')}`} deviceId={deviceId} app={app} declaration={declaration} legacyImport={legacyImport} toast={toast} defaults={defaults} locks={locks} masterPolicy={masterPolicy} storedMaster={storedMaster}>
      {children}
    </MixProviderInner>
  );
}

async function unsupported() {
  return { ok: false, code: 'UNSUPPORTED' };
}

/** The mounted mix: `{ view, declaration, apply(value, origin), setContentTrim(selector, db, origin) }`. */
export function useMix() {
  const ctx = useContext(MixContext);
  const store = getMixStore();
  const view = useSyncExternalStore(store.subscribe, store.getView, store.getView);
  if (ctx) return ctx;
  return { view, declaration: store.getDeclaration(), apply: unsupported, setContentTrim: unsupported, deviceId: null, app: null };
}
