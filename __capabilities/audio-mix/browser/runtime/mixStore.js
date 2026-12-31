/**
 * The browser's copy of this screen's Device Mix: one store per page.
 *
 * Three layers, kept apart so the screen never runs ahead of the server:
 *
 *   base     the server's view (master + declared channels, revision, locks,
 *            content trims) with a revision per channel;
 *   pending  local changes not yet confirmed, one absolute value per channel,
 *            and content trims set here not yet confirmed, one per selector;
 *   adjusted what a caller asked for during a call (callAdjustments.js). It is
 *            in `getGainView()` only, which every gain is worked out from: no
 *            control shows it as this device's level, and nothing saves it.
 *
 * `getView()` is base with pending laid on top. A local change never moves
 * the server revision, so every server frame newer than the last one taken
 * still lands (a phone change made while this screen was offline is not
 * lost), and no frame can clobber a pending value (it is on top).
 *
 * Ordering of server views:
 *   - a view older than the last server view taken is ignored (Review
 *     Focus 3); an equal one is taken (a declaration frame);
 *   - per channel, a value is taken only if the view is at least as new as
 *     the revision that channel was last confirmed at (an acked PUT);
 *   - a cache or seed view (`mount`) is no baseline: the first server view
 *     replaces it whatever its revision;
 *   - a channel the app declares but the view does not report (yet) keeps
 *     its level, so a source never plays at unity while the surface
 *     declaration is in flight.
 */
import { channelGain } from '../../../../shared/contracts/audio-mix/gainResolver.mjs';
import { applyMixValue } from '../../../../shared/contracts/audio-mix/mixCommand.mjs';
import { DEFAULT_STEP, snapLevel } from '../../../../shared/contracts/audio-mix/levels.mjs';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function createMixStore() {
  let identity = null;
  let base = null;
  let channelRev = {};
  let serverRevision = null;
  let declaration = null;
  let fade = 1;
  let last = null;
  let pending = {};
  let pendingTrims = {}; // selector -> { db, state }
  let seq = 0;
  let effective = null;
  let cacheView = null;
  let masterPolicy = null;
  let seedMaster = false;
  let adjusted = {}; // channel -> { level, until, own } (own: this device's setting when it was asked for)
  let gainView = null;
  let expiry = null;

  // A ceiling lives on the dial grid. Rounding to the closest tick could
  // otherwise send 60 to the device when the station allows only 58.
  const masterLimit = () => {
    const step = base?.step ?? DEFAULT_STEP;
    const ceiling = masterPolicy?.ceiling ?? 1;
    return ceiling >= 1 ? 100 : Math.floor(ceiling * 100 / step) * step;
  };
  // Locks the screen holds itself (a screen whose config fixes its Master),
  // laid over the server's: a locked Master reads 100 (planning ruling 10).
  let localLocks = [];
  const listeners = new Set();

  const allLocks = () => [...new Set([...(base?.locks ?? []), ...localLocks])];

  const withTrims = (view) => {
    const sels = Object.keys(pendingTrims);
    if (!sels.length) return view;
    const contentTrims = { ...(view.contentTrims ?? {}) };
    for (const sel of sels) contentTrims[sel] = pendingTrims[sel].db;
    return { ...view, contentTrims };
  };

  const ownSetting = (channel) => {
    const { level, muted } = effective?.channels?.[channel] ?? {};
    return `${level}|${Boolean(muted)}`;
  };

  // One ends when its time is up, or when this device's own setting changes.
  const adjust = () => {
    const live = Object.entries(adjusted).filter(([c, { until, own }]) => until > Date.now() && own === ownSetting(c));
    if (live.length !== Object.keys(adjusted).length) adjusted = Object.fromEntries(live);
    clearTimeout(expiry);
    if (live.length) expiry = setTimeout(emit, Math.min(...live.map(([, { until }]) => until)) - Date.now());
    if (!live.length) { gainView = effective; return; }
    const channels = { ...effective?.channels };
    for (const [c, { level }] of live) channels[c] = { level, muted: false };
    gainView = { ...effective, channels };
  };

  const recompute = () => {
    recomputeOwn();
    adjust();
  };

  const recomputeOwn = () => {
    if (!base) { effective = cacheView = null; return; }
    const keys = Object.keys(pending);
    const channels = { ...base.channels };
    for (const c of keys) channels[c] = { level: pending[c].level, muted: pending[c].muted };
    // Cache the last actual settings, before local caps or hardware locks.
    cacheView = withTrims(keys.length ? { ...base, channels: { ...channels } } : base);
    if (seedMaster && !pending.master && masterPolicy && channels.master) {
      const { defaultLevel, defaultMuted } = masterPolicy;
      channels.master = {
        level: defaultLevel == null ? channels.master.level : snapLevel(defaultLevel * 100, base.step),
        muted: defaultMuted ?? channels.master.muted,
      };
    }
    const locks = allLocks();
    if (locks.includes('master') && channels.master) channels.master = { level: 100, muted: false };
    else if (channels.master?.level > masterLimit()) channels.master = { ...channels.master, level: masterLimit() };
    effective = withTrims({ ...base, channels, locks });
  };

  const emit = () => {
    recompute();
    for (const fn of [...listeners]) {
      try { fn(); } catch { /* a listener never breaks the store */ }
    }
  };

  const declaredChannels = () => {
    const fromView = Object.keys(base?.channels ?? {}).filter((c) => c !== 'master');
    const fromDecl = declaration?.channels ?? [];
    return [...new Set([...fromView, ...fromDecl])];
  };

  const markChange = (channel, setting, origin, revision, previous = null) => {
    seq += 1;
    last = { channel, level: setting.level, muted: Boolean(setting.muted), origin, revision, previous, seq };
  };

  return {
    getView: () => effective,
    /** The view that gains are worked out from: this device's levels, and what a call asked for on top. */
    getGainView: () => gainView,

    /** Hold a channel at a level until a time. Refused for Master, and where this device is muted or locked. */
    adjust(channel, value, until) {
      const level = snapLevel(Number(value), base?.step ?? DEFAULT_STEP);
      if (channel === 'master' || !Number.isFinite(level) || effective?.channels?.[channel]?.muted || allLocks().includes(channel)) return false;
      adjusted = { ...adjusted, [channel]: { level, until, own: ownSetting(channel) } };
      emit();
      return true;
    },
    renewAdjustment(channel, until) {
      if (adjusted[channel]?.until > Date.now()) adjusted = { ...adjusted, [channel]: { ...adjusted[channel], until } };
    },
    endAdjustment(channel) {
      if (!adjusted[channel]) return;
      const { [channel]: _, ...rest } = adjusted;
      adjusted = rest;
      emit();
    },
    getCacheView: () => {
      // A seed is not a saved master. Let the next mount pick up defaults
      // even if a declaration or another channel caused a cache write.
      if (!seedMaster || pending.master || !cacheView) return cacheView;
      const { master, ...channels } = cacheView.channels;
      return { ...cacheView, channels };
    },
    setMasterPolicy(policy) {
      if (policy === masterPolicy) return;
      masterPolicy = policy;
      emit();
    },
    getDeclaration: () => declaration,
    getIdentity: () => identity,
    getServerRevision: () => serverRevision,

    setDeclaration(decl) {
      declaration = decl ?? null;
      emit();
    },

    /**
     * Start a fresh mix for one device/app (a provider mounting). Drops the
     * previous identity's pending values and last change. The view (cache or
     * seed) is no revision baseline.
     */
    mount({ identity: id, view, declaration: decl, locks = [], masterPolicy: policy = null, seedMaster: seed = false } = {}) {
      masterPolicy = policy;
      seedMaster = seed;
      identity = id ?? null;
      if (decl !== undefined) declaration = decl ?? null;
      localLocks = Array.isArray(locks) ? locks.filter((c) => typeof c === 'string') : [];
      base = view ?? null;
      channelRev = {};
      serverRevision = null;
      pending = {};
      pendingTrims = {};
      adjusted = {};
      last = null;
      emit();
    },

    /**
     * Take a server view (GET, declaration, import, broadcast).
     * @param {{authoritative?: boolean, change?: {channel: string|null, origin: string, revision: number}}} [opts]
     * @returns {boolean} whether it was taken
     */
    setView(next, { authoritative = false, change = null } = {}) {
      if (!next || typeof next !== 'object' || !next.channels) return false;
      const rev = num(next.revision);
      if (!authoritative && serverRevision != null && rev < serverRevision) return false;
      const channels = {};
      for (const [c, setting] of Object.entries(next.channels)) {
        const confirmedAt = authoritative ? -Infinity : (channelRev[c] ?? -Infinity);
        channels[c] = rev >= confirmedAt || !base?.channels?.[c] ? { ...setting } : base.channels[c];
        if (rev >= confirmedAt) channelRev[c] = rev;
      }
      for (const c of declaration?.channels ?? []) {
        if (!channels[c] && base?.channels?.[c]) channels[c] = base.channels[c];
      }
      if (authoritative) channelRev = Object.fromEntries(Object.keys(next.channels).map((c) => [c, rev]));
      if (next.channels.master) seedMaster = false;
      base = { ...next, channels };
      serverRevision = rev;
      if (change?.channel && channels[change.channel]) markChange(change.channel, channels[change.channel], change.origin, rev);
      emit();
      return true;
    },

    /** Apply a local change on top of the server view; the server revision does not move. */
    applyLocal(value, origin) {
      const view = effective ?? { revision: 0, channels: {}, locks: [], step: DEFAULT_STEP };
      // A mute-only write retains the underlying level even above a local
      // ceiling, including when an offline retry sends an absolute value.
      const volume = value?.level !== undefined || value?.step !== undefined;
      const rawMaster = !seedMaster || pending.master;
      const source = rawMaster && (!volume || origin === 'remote') ? cacheView : view;
      const res = applyMixValue(source?.channels ?? {}, value, {
        locks: allLocks(),
        declared: declaredChannels(),
        step: base?.step ?? DEFAULT_STEP,
      });
      if (!res.ok) return { ok: false, code: res.code };
      let command = value;
      if (res.channel === 'master' && masterPolicy && origin !== 'remote') {
        const mute = value.muted !== undefined || value.toggleMute;
        if ((volume && masterPolicy.volume === false) || (mute && masterPolicy.mute === false)) {
          return { ok: false, code: 'MIX_LOCKED' };
        }
        if (volume && masterLimit() < 100) {
          res.next.level = Math.min(res.next.level, masterLimit());
          command = { channel: 'master', level: res.next.level, muted: res.next.muted };
        }
        if (volume && masterPolicy.mute === false && res.previous.muted) {
          res.next.muted = true;
          command = { ...command, muted: true };
        }
      }
      if (!base) base = { revision: 0, channels: {}, locks: [], step: DEFAULT_STEP };
      const entry = { ...res.next, origin, state: 'new' };
      pending = { ...pending, [res.channel]: entry };
      const revision = num(base.revision);
      markChange(res.channel, res.next, origin, revision, res.previous);
      emit();
      return { ok: true, command, appliedAs: { channel: res.channel, ...res.next, revision }, entry };
    },

    /** The server acked a change: make it the channel's confirmed value at that revision. */
    confirm(appliedAs) {
      const c = appliedAs?.channel;
      if (!c || !base) return;
      const rev = num(appliedAs.revision);
      if (rev < (channelRev[c] ?? -Infinity)) return;
      if (c === 'master') seedMaster = false;
      channelRev[c] = rev;
      base = { ...base, channels: { ...base.channels, [c]: { level: appliedAs.level, muted: Boolean(appliedAs.muted) } } };
      emit();
    },

    /** Local-only mode: the pending value is the mix (no server to confirm it). */
    commitLocal(channel, entry) {
      if (!base || !pending[channel] || (entry && pending[channel] !== entry)) return;
      const { [channel]: e, ...rest } = pending;
      pending = rest;
      if (channel === 'master') seedMaster = false;
      base = { ...base, revision: num(base.revision) + 1, channels: { ...base.channels, [channel]: { level: e.level, muted: e.muted } } };
      emit();
    },

    getPending: () => pending,

    /** A content trim set here, laid over the view until the server answers. */
    setTrimLocal(selector, db) {
      if (!base) base = { revision: 0, channels: {}, locks: [], step: DEFAULT_STEP };
      const entry = { db, state: 'new' };
      pendingTrims = { ...pendingTrims, [selector]: entry };
      emit();
      return entry;
    },

    getPendingTrims: () => pendingTrims,

    /** Drop a pending trim once settled, unless a newer one replaced it. */
    clearPendingTrim(selector, entry) {
      if (!pendingTrims[selector] || (entry && pendingTrims[selector] !== entry)) return;
      const { [selector]: _, ...rest } = pendingTrims;
      pendingTrims = rest;
      emit();
    },

    /** Local-only mode: the pending trim is the mix. */
    commitTrimLocal(selector, entry) {
      if (!base || !pendingTrims[selector] || (entry && pendingTrims[selector] !== entry)) return;
      const { [selector]: e, ...rest } = pendingTrims;
      pendingTrims = rest;
      base = { ...base, contentTrims: { ...(base.contentTrims ?? {}), [selector]: e.db } };
      emit();
    },

    /** Drop a channel's pending value once settled, unless a newer one replaced it. */
    clearPending(channel, entry) {
      if (!pending[channel] || (entry && pending[channel] !== entry)) return;
      const { [channel]: _, ...rest } = pending;
      pending = rest;
      emit();
    },

    setFade(f) {
      const n = Number(f);
      fade = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
      emit();
    },
    getFade: () => fade,

    lastChange: () => last,

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

let store = null;

export function getMixStore() {
  if (!store) store = createMixStore();
  return store;
}

export function __resetMixStoreForTests() {
  store = null;
}

/**
 * Master × channel (mute included), no trim, duck or fade. For non-React
 * callers and the screen shim. Unity when no mix is loaded or the channel is
 * not on this screen.
 */
export function getChannelGain(channel) {
  const view = getMixStore().getGainView();
  const master = channelGain(view, 'master');
  return channel === 'master' ? master : master * channelGain(view, channel);
}
