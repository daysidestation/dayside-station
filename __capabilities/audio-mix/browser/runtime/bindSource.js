/**
 * bindSource: the one writer of a source's volume (spec §5d rule 1).
 *
 * A renderer binds its element (or gain node, or a custom sink) to an asset
 * id and never writes volume itself. The binding re-applies
 *
 *   resolveGain(mix, asset, channelDuck × sourceDuck, fade)
 *
 * whenever the mix, the declaration, the fade or a duck changes. The asset
 * is re-resolved on every change, so a declaration that arrives late still
 * routes the source correctly. Safety assets ignore fade and ducks (the gain
 * equation drops them).
 *
 * Authored dips (decision 13) are relative factors with the same TTL rules
 * as cue ducks: `duckSource` on one bound source (content filter),
 * `duckChannel` on one named channel (slideshow music, party clue media).
 */
import { resolveAsset, resolveContentTrim } from '../../../../shared/contracts/audio-mix/assetMap.mjs';
import { resolveGain } from '../../../../shared/contracts/audio-mix/gainResolver.mjs';
import { getMixStore } from './mixStore.js';
import { getDuckManager, createDuckManager } from './ducks.js';
import { mediaElementSink, webAudioSink } from './sinks.js';
import { getMixLogger } from './mixLog.js';

const EMPTY_DECLARATION = Object.freeze({ channels: [], defaultChannel: 'effects', assets: {}, safety: {} });
const SOURCE = '__source';

let bindings = new WeakMap(); // target | unbind handle -> binding
let unknownLogged = new Set();
let undeclaredLogged = new Set();

/*
 * Every source sounding through the mix: each binding, and each renderer that
 * reads its gain to drive its own engine (registerSource). The compact mixer
 * shows the channels these are on, so a person adjusts what they hear, not
 * every channel the app has. A media element counts while it plays; a cue
 * (transient) never counts.
 */
let sources = new Map(); // token -> { assetId, target, transient, contentSelectors, trimSelector, sourceTrimDb }
let sourceListeners = new Set();
const notifySources = () => sourceListeners.forEach((fn) => { try { fn(); } catch { /* a listener must not break binding */ } });

function addSource(entry) {
  const token = {};
  sources.set(token, entry);
  notifySources();
  return () => { if (sources.delete(token)) notifySources(); };
}

/** A renderer that sounds an asset without binding an element (a game engine reading assetGain). */
export function registerSource(assetId) {
  return addSource({ assetId, target: null, transient: false, contentSelectors: [], trimSelector: null, sourceTrimDb: 0, label: null });
}

export function subscribeSources(fn) {
  sourceListeners.add(fn);
  return () => sourceListeners.delete(fn);
}

/*
 * The content a channel's volume control moves: the newest bound source on
 * that channel that names a `trimSelector` (a source opts in; one that does
 * not is moved by its channel alone). Cached by value, so a React store
 * snapshot stays the same object while nothing changed.
 */
let contentCache = new Map(); // channel -> { key, value }

/**
 * @returns {{assetId: string, contentSelectors: string[], trimSelector: string, sourceTrimDb: number, label: string|null}|null}
 */
export function controlledContent(channel) {
  let found = null;
  for (const entry of sources.values()) {
    if (entry.transient || !entry.trimSelector) continue;
    const asset = resolveBoundAsset(entry.assetId, entry.channel);
    if (asset.kind !== 'channel' || asset.channel !== channel) continue;
    found = entry; // Map order: the last one is the newest
  }
  const value = found
    ? { assetId: found.assetId, contentSelectors: [...found.contentSelectors], trimSelector: found.trimSelector, sourceTrimDb: found.sourceTrimDb, label: found.label }
    : null;
  const key = value ? JSON.stringify(value) : '';
  const cached = contentCache.get(channel);
  if (cached && cached.key === key) return cached.value;
  contentCache.set(channel, { key, value });
  return value;
}

/**
 * What sounds now (bound and, for a media element, playing), oldest first: `{ assetId, channel, label }`.
 * `waits(assetId)`: also this one while it is paused.
 */
export function soundingSources({ waits = () => false } = {}) {
  const out = [];
  for (const { assetId, channel, target, transient, label } of sources.values()) {
    if (transient) continue;
    if (isMediaElement(target) && (target.paused || target.ended) && !waits(assetId)) continue;
    const asset = resolveBoundAsset(assetId, channel);
    if (asset.kind === 'channel' && asset.channel) out.push({ assetId, channel: asset.channel, label });
  }
  return out;
}

/** The channels with a source sounding now. */
export const soundingChannels = () => new Set(soundingSources().map((source) => source.channel));

export function __resetBindingsForTests() {
  sources = new Map();
  sourceListeners = new Set();
  contentCache = new Map();
  bindings = new WeakMap();
  unknownLogged = new Set();
  undeclaredLogged = new Set();
}

const isMediaElement = (t) => t && typeof t === 'object' && 'volume' in t && 'muted' in t && typeof t.play === 'function';
const isGainNode = (t) => t && typeof t === 'object' && typeof t.gain?.setTargetAtTime === 'function';

function sinkFor(target, sink) {
  if (sink) return sink;
  if (isMediaElement(target)) return mediaElementSink(target);
  if (isGainNode(target)) return webAudioSink(target, target.context);
  throw new TypeError('bindSource: target must be a media element or a GainNode, or a sink must be given');
}

/** The asset an id resolves to under the current declaration. `channel` places one that the declaration does not name. */
export function resolveBoundAsset(assetId, channel = null) {
  const asset = resolveAsset(getMixStore().getDeclaration() ?? EMPTY_DECLARATION, assetId);
  return channel && asset.key == null ? { ...asset, channel } : asset;
}

/** Whether the mounted declaration names this asset (not the default-channel fallback). */
export function isAssetDeclared(assetId) {
  const declaration = getMixStore().getDeclaration();
  return Boolean(declaration) && resolveAsset(declaration, assetId).key != null;
}

/**
 * @param {HTMLMediaElement|GainNode|undefined} target
 * @param {string} assetId
 * @param {{contentSelectors?: string[], sourceTrimDb?: number, sink?: {kind:string, apply:Function}, transient?: boolean}} [opts]
 *   transient: a one-shot (a cue); it is not listed as a sounding source
 *   sourceTrimDb: a trim on this one binding only (a hand-off's one-video level), added to the
 *   asset and content trims; it follows the dials like any trim
 *   trimSelector: the content trim the channel's volume control moves while this source is
 *   bound (controlledContent); without one the control moves the channel
 *   channel: where a sound any screen may carry sits (what a call shares), unless the screen's
 *   declaration names the asset itself
 *   label: what a person calls this content (a show's title, a playlist's name), for the
 *   controls that show its saved level
 * @returns {() => void} unbind
 */
export function bindSource(target, assetId, { contentSelectors = [], sourceTrimDb = 0, sink, transient = false, trimSelector = null, label = null, channel = null } = {}) {
  const ownTrimDb = Number.isFinite(Number(sourceTrimDb)) ? Number(sourceTrimDb) : 0;
  const store = getMixStore();
  const ducks = getDuckManager();
  const out = sinkFor(target, sink);
  const sourceDucks = createDuckManager();
  let live = true;

  if (target && bindings.has(target)) bindings.get(target).unbind();

  const apply = () => {
    if (!live) return;
    const asset = resolveBoundAsset(assetId, channel);
    if (asset.key == null && !channel && !unknownLogged.has(assetId)) {
      unknownLogged.add(assetId);
      getMixLogger().info('audio-mix.unknown-asset', { assetId, channel: asset.channel, declared: Boolean(store.getDeclaration()) });
    }
    const view = store.getGainView();
    // A channel the screen's mix does not report has no dial: it plays at
    // unity for that channel (gainResolver), and is logged once per channel.
    if (asset.kind === 'channel' && asset.channel !== 'master' && view?.channels
      && !view.channels[asset.channel] && !undeclaredLogged.has(asset.channel)) {
      undeclaredLogged.add(asset.channel);
      getMixLogger().info('audio-mix.undeclared-channel', { assetId, channel: asset.channel, reported: Object.keys(view.channels) });
    }
    let resolved = asset;
    let duck = 1;
    if (asset.kind === 'channel') {
      resolved = { ...asset, trimDb: (asset.trimDb ?? 0) + resolveContentTrim(view?.contentTrims ?? {}, contentSelectors) + ownTrimDb };
      duck = ducks.factorFor(asset.channel) * sourceDucks.factorFor(SOURCE);
    }
    out.apply(resolveGain({ mix: view, asset: resolved, duck, fade: store.getFade() }), { assetKey: assetId });
  };

  const offs = [store.subscribe(apply), ducks.subscribe(apply), sourceDucks.subscribe(apply)];
  offs.push(addSource({
    assetId, channel, target, transient: Boolean(transient),
    contentSelectors: Array.isArray(contentSelectors) ? contentSelectors : [],
    trimSelector: typeof trimSelector === 'string' && trimSelector ? trimSelector : null,
    sourceTrimDb: ownTrimDb,
    label: typeof label === 'string' && label.trim() ? label.trim() : null,
  }));

  const unbind = () => {
    if (!live) return;
    live = false;
    offs.forEach((off) => off());
    try { out.dispose?.(); } catch { /* a sink that fails to let go must not block unbind */ }
    if (target && bindings.get(target) === binding) bindings.delete(target);
    bindings.delete(unbind);
  };

  const binding = { sourceDucks, unbind };
  if (target) bindings.set(target, binding);
  bindings.set(unbind, binding);
  apply();
  return unbind;
}

/**
 * The gain an asset would get right now (channel × trim × content trim ×
 * ducks × fade, master included) without binding anything: for a renderer
 * whose output is not an element or gain node it owns (a game engine's own
 * volume API).
 */
export function assetGain(assetId, { contentSelectors = [] } = {}) {
  const store = getMixStore();
  const asset = resolveBoundAsset(assetId);
  const view = store.getGainView();
  let resolved = asset;
  let duck = 1;
  if (asset.kind === 'channel') {
    resolved = { ...asset, trimDb: (asset.trimDb ?? 0) + resolveContentTrim(view?.contentTrims ?? {}, contentSelectors) };
    duck = getDuckManager().factorFor(asset.channel);
  }
  return resolveGain({ mix: view, asset: resolved, duck, fade: store.getFade() });
}

/**
 * An authored dip on one bound source, relative to its bound gain.
 * @param {Function|object} handleOrTarget the unbind handle or the bound target
 * @returns {() => void} end the dip
 */
export function duckSource(handleOrTarget, factor, { durationMs } = {}) {
  const binding = handleOrTarget ? bindings.get(handleOrTarget) : null;
  if (!binding) {
    getMixLogger().warn('audio-mix.duck-unbound', { factor });
    return () => {};
  }
  const id = binding.sourceDucks.start({ factor, channels: [SOURCE], durationMs });
  return () => binding.sourceDucks.end(id);
}

/** An authored dip on one named channel. */
export function duckChannel(channel, factor, { durationMs } = {}) {
  const ducks = getDuckManager();
  const id = ducks.start({ factor, channels: [channel], durationMs });
  return () => ducks.end(id);
}
