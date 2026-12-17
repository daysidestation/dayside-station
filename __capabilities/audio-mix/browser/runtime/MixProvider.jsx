/**
 * MixProvider: mounts a screen's Device Mix in the browser.
 *
 * Boot (spec §5f, plan Task 7):
 *   1. synchronously, before any child binds a source: the offline cache
 *      (`audio-mix:<deviceId>`), else a seed at the code defaults;
 *   2. GET /api/v1/device/<id>/mix (authoritative: replaces the cache);
 *   3. PUT …/mix/surface { app, channels } (the screen advertises its channels);
 *   4. when the mix is not yet migrated and the app has a legacy import:
 *      POST …/mix/import once;
 *   5. any change made while offline is sent as an absolute value.
 * The `device-mix:<id>` subscription is opened at mount, before the GET, so
 * nothing published during boot is missed; the store's revision gate makes
 * the order safe.
 *
 * Local changes apply optimistically, then PUT …/mix with their origin. A
 * transient failure keeps the local value and retries it (origin
 * `local-touch`, so nobody is shown a toast for it; the server takes only
 * remote|local-touch|local-key over HTTP) on the next socket reconnect. A refusal
 * answers its code and re-reads the server's mix.
 *
 * No `deviceId` (or an id the server does not know): local-only. Levels
 * still apply and are cached under `audio-mix:local:<app>`.
 */
import React, { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';

// Origins the server takes over HTTP; anything else is sent as local-touch.
const HTTP_ORIGINS = ['remote', 'local-touch', 'local-key'];
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { DEVICE_MIX_TOPIC } from '../../../../shared/contracts/media/topics.mjs';
import { DEFAULT_CHANNEL_LEVELS, isMixChannel } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { DEFAULT_RANGE_DB, DEFAULT_STEP } from '../../../../shared/contracts/audio-mix/levels.mjs';
import { pickMixValue } from '../../../../shared/contracts/audio-mix/mixCommand.mjs';
import { getMixStore } from './mixStore.js';
import { mixCacheKey, readMixCache, writeMixCache } from './mixCache.js';
import { registerMixController } from './mixCommandHandler.js';
import { getMixLogger } from './mixLog.js';
import { VolumeChangeToast } from '../ux/VolumeChangeToast.jsx';

const MixContext = createContext(null);

const declaredOf = (declaration) => (declaration?.channels ?? []).filter((c) => c !== 'master' && isMixChannel(c));

function seedView({ deviceId, declaration }) {
  const advertised = ['master', ...declaredOf(declaration)];
  return {
    deviceId: deviceId ?? null,
    revision: 0,
    curve: { kind: 'db', rangeDb: DEFAULT_RANGE_DB },
    step: DEFAULT_STEP,
    channels: Object.fromEntries(advertised.map((c) => [c, { level: DEFAULT_CHANNEL_LEVELS[c], muted: false }])),
    locks: [],
    migrated: false,
    contentTrims: {},
    advertisement: { channels: advertised, step: DEFAULT_STEP, locks: [], phoneVolume: 'master' },
  };
}

/** A cached or seeded view, with any newly declared channel filled at its default. */
function withDeclaredChannels(view, declaration) {
  const channels = { ...view.channels };
  for (const c of ['master', ...declaredOf(declaration)]) {
    if (!channels[c]) channels[c] = { level: DEFAULT_CHANNEL_LEVELS[c], muted: false };
  }
  return { ...view, channels };
}

const isRefusal = (err) => {
  const s = Number(err?.status);
  return Number.isFinite(s) && s >= 400 && s < 500 && s !== 408 && s !== 429 && !err?.transient;
};

function createMixSync({ deviceId, app, getDeclaration, getLegacyImport, fromCache }) {
  const store = getMixStore();
  const log = getMixLogger;
  const base = deviceId ? `api/v1/device/${encodeURIComponent(deviceId)}/mix` : null;
  let mode = deviceId ? 'server' : 'local';
  let booted = false;
  let booting = null;
  let disposed = false;
  let bootLogged = false;

  const logBoot = (migrated) => {
    if (bootLogged) return;
    bootLogged = true;
    log().info('audio-mix.boot', { deviceId: deviceId ?? null, app, channels: declaredOf(getDeclaration()), migrated, fromCache, mode });
  };

  async function resync({ authoritative = false } = {}) {
    if (mode !== 'server' || disposed) return;
    try {
      const view = await DaysideAPI(base);
      if (!disposed && view?.channels) store.setView(view, { authoritative });
    } catch (err) {
      log().warn('audio-mix.resync-failed', { deviceId, status: err?.status ?? null, error: err?.message });
    }
  }

  async function flushPending() {
    if (mode !== 'server') return;
    for (const [channel, entry] of Object.entries(store.getPending())) {
      try {
        await DaysideAPI(base, { channel, level: entry.level, muted: entry.muted, origin: 'local-touch' }, 'PUT');
        store.clearPending(channel, entry);
      } catch (err) {
        if (!isRefusal(err)) return; // still offline: keep it for the next reconnect
        store.clearPending(channel, entry);
        log().warn('audio-mix.retry-refused', { deviceId, channel, code: err?.body?.code ?? null });
      }
    }
  }

  async function runBoot() {
    try {
      const view = await DaysideAPI(base);
      if (disposed) return;
      store.setView(view, { authoritative: true });
      let current = view;
      const declared = await DaysideAPI(`${base}/surface`, { app, channels: declaredOf(getDeclaration()) }, 'PUT');
      if (disposed) return;
      if (declared?.channels) {
        store.setView(declared);
        current = declared;
      }
      const legacyImport = getLegacyImport();
      if (!current.migrated && typeof legacyImport === 'function') {
        let data = null;
        try { data = legacyImport(); } catch (err) {
          log().warn('audio-mix.legacy-import-failed', { deviceId, error: err?.message });
        }
        const body = { channels: data?.channels ?? {}, contentTrims: data?.contentTrims ?? {} };
        const res = await DaysideAPI(`${base}/import`, body, 'POST');
        if (disposed) return;
        if (res?.view?.channels) {
          store.setView(res.view);
          current = res.view;
        }
        log().info('audio-mix.legacy-imported', {
          deviceId, app, seeded: res?.seeded ?? null,
          channels: Object.keys(body.channels), contentTrims: Object.keys(body.contentTrims).length,
        });
      }
      booted = true;
      logBoot(Boolean(current.migrated));
      await flushPending();
    } catch (err) {
      if (Number(err?.status) === 404) {
        mode = 'local';
        log().warn('audio-mix.device-unknown', { deviceId, app });
        logBoot(false);
        return;
      }
      log().warn('audio-mix.boot-failed', { deviceId, status: err?.status ?? null, error: err?.message });
      logBoot(null);
    }
  }

  function boot() {
    if (mode !== 'server' || disposed) return Promise.resolve();
    if (!booting) booting = runBoot().finally(() => { booting = null; });
    return booting;
  }

  async function apply(value, origin = 'local-touch') {
    const res = store.applyLocal(pickMixValue(value), origin);
    if (!res.ok) {
      log().info('audio-mix.refused', { deviceId: deviceId ?? null, channel: value?.channel ?? null, code: res.code, origin, local: true });
      return res;
    }
    const { channel } = res.appliedAs;
    const entry = store.getPending()[channel];
    if (mode !== 'server') {
      store.clearPending(channel, entry);
      return res;
    }
    try {
      const wireOrigin = HTTP_ORIGINS.includes(origin) ? origin : 'local-touch';
      const ack = await DaysideAPI(base, { ...pickMixValue(value), origin: wireOrigin, revision: res.appliedAs.revision - 1 }, 'PUT');
      store.clearPending(channel, entry);
      return { ok: true, appliedAs: ack?.appliedAs ?? res.appliedAs };
    } catch (err) {
      if (isRefusal(err)) {
        store.clearPending(channel, entry);
        const code = err?.body?.code ?? 'INVALID_VALUE';
        log().info('audio-mix.refused', { deviceId, channel, code, origin, local: false });
        void resync({ authoritative: true });
        return { ok: false, code };
      }
      log().warn('audio-mix.write-failed', { deviceId, channel, status: err?.status ?? null, error: err?.message });
      return { ok: true, appliedAs: res.appliedAs, pending: true };
    }
  }

  async function onReconnect() {
    if (mode !== 'server' || disposed) return;
    if (!booted) { await boot(); return; }
    await flushPending();
    await resync();
  }

  async function redeclare() {
    if (mode !== 'server' || !booted || disposed) return;
    try {
      const view = await DaysideAPI(`${base}/surface`, { app, channels: declaredOf(getDeclaration()) }, 'PUT');
      if (!disposed && view?.channels) store.setView(view);
    } catch (err) {
      log().warn('audio-mix.declare-failed', { deviceId, status: err?.status ?? null, error: err?.message });
    }
  }

  return {
    boot, apply, onReconnect, redeclare,
    isServer: () => mode === 'server',
    dispose() { disposed = true; },
  };
}

function MixProviderInner({ deviceId, app, declaration, legacyImport, toast, children }) {
  const store = getMixStore();
  const declRef = useRef(declaration);
  declRef.current = declaration;
  const importRef = useRef(legacyImport);
  importRef.current = legacyImport;

  // Synchronous first step: children bind sources in their own effects,
  // which run before this provider's effects, so the mix must already hold
  // the screen's levels when they render.
  const [boot] = useState(() => {
    const cacheKey = mixCacheKey({ deviceId, app });
    const cached = readMixCache(cacheKey);
    store.setDeclaration(declaration ?? null);
    store.setView(withDeclaredChannels(cached ?? seedView({ deviceId, declaration }), declaration), { authoritative: true });
    const sync = createMixSync({
      deviceId, app,
      getDeclaration: () => declRef.current,
      getLegacyImport: () => importRef.current,
      fromCache: Boolean(cached),
    });
    return { cacheKey, sync };
  });
  const { sync, cacheKey } = boot;

  useEffect(() => {
    const offCache = store.subscribe(() => writeMixCache(cacheKey, store.getView()));
    const release = registerMixController({ apply: sync.apply });
    let offWs = () => {};
    let offStatus = () => {};
    if (deviceId) {
      const topic = DEVICE_MIX_TOPIC(deviceId);
      offWs = wsService.subscribe([topic], (msg) => {
        if (msg?.topic !== topic || !msg.mix?.channels) return;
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
    return () => {
      sync.dispose();
      offCache();
      release();
      offWs();
      offStatus();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- one provider per device/app (keyed by the wrapper)

  const channelsKey = declaredOf(declaration).join(',');
  const firstDecl = useRef(true);
  useEffect(() => {
    if (firstDecl.current) { firstDecl.current = false; return; }
    store.setDeclaration(declaration ?? null);
    void sync.redeclare();
  }, [declaration, channelsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const view = useSyncExternalStore(store.subscribe, store.getView, store.getView);
  const value = useMemo(() => ({ view, declaration, apply: sync.apply, deviceId: deviceId ?? null, app }), [view, declaration, sync, deviceId, app]);

  return (
    <MixContext.Provider value={value}>
      {children}
      {toast === false ? null : <VolumeChangeToast corner={toast?.corner ?? 'top-right'} />}
    </MixContext.Provider>
  );
}

/**
 * @param {{deviceId?: string|null, app: string, declaration: object,
 *   legacyImport?: () => ({channels?: object, contentTrims?: object}|null),
 *   toast?: {corner: string}|false, children?: React.ReactNode}} props
 */
export function MixProvider({ deviceId = null, app, declaration, legacyImport = null, toast = { corner: 'top-right' }, children }) {
  return (
    <MixProviderInner key={`${deviceId ?? ''}|${app ?? ''}`} deviceId={deviceId} app={app} declaration={declaration} legacyImport={legacyImport} toast={toast}>
      {children}
    </MixProviderInner>
  );
}

const unsupported = async () => ({ ok: false, code: 'UNSUPPORTED' });

/** The mounted mix: `{ view, declaration, apply(value, origin) }`. */
export function useMix() {
  const ctx = useContext(MixContext);
  const store = getMixStore();
  const view = useSyncExternalStore(store.subscribe, store.getView, store.getView);
  if (ctx) return ctx;
  return { view, declaration: store.getDeclaration(), apply: unsupported, deviceId: null, app: null };
}
