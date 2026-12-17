/**
 * Asset maps: an app's declaration of which channel each of its sounds is
 * on, its trim against that channel, and the duck it applies while playing.
 *
 * An app ships a code default declaration; its config `audio.mix` overrides
 * it key by key (top-level `channels` / `defaultChannel` replace; `assets`
 * and `safety` entries replace per asset id). Spec §6d, planning ruling 9.
 * Every asset and the default channel must be on a declared channel (or
 * Master); one that is not is an error and is dropped.
 *
 *   assets:  { '<id>' | '<prefix>*': { channel, trim?, duck? } }   // '*' = prefix, longest wins
 *   safety:  { '<id>': { level, duck? } }                          // off-channel, ignores Master
 */
import { isMixChannel } from './channels.mjs';
import { TRIM_MIN_DB, TRIM_MAX_DB, clampTrimDb } from './levels.mjs';

export const SAFETY_WARN_ABOVE = 5;
const FALLBACK_CHANNEL = 'effects';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function normalizeDuck(duck, where, errors) {
  if (duck === undefined || duck === null) return null;
  const d = Number(duck);
  if (typeof duck !== 'number' || !Number.isFinite(d) || d <= 0 || d > 1) {
    errors.push(`${where}: duck must be a number in (0,1]; dropped`);
    return null;
  }
  return d;
}

function normalizeAsset(id, entry, defaultChannel, errors, warnings) {
  const where = `assets.${id}`;
  if (!isObj(entry)) { errors.push(`${where}: must be an object; dropped`); return null; }
  const channel = entry.channel ?? defaultChannel;
  if (!isMixChannel(channel)) { errors.push(`${where}: unknown channel "${String(channel)}"; dropped`); return null; }
  const rawTrim = entry.trim ?? entry.trimDb ?? 0;
  let trimDb = Number(rawTrim);
  if (!Number.isFinite(trimDb)) {
    errors.push(`${where}: trim must be a number of dB; using 0`);
    trimDb = 0;
  } else if (trimDb < TRIM_MIN_DB || trimDb > TRIM_MAX_DB) {
    warnings.push(`${where}: trim ${trimDb} dB is outside [${TRIM_MIN_DB}, ${TRIM_MAX_DB}]; clamped`);
    trimDb = clampTrimDb(trimDb);
  }
  return { channel, trimDb, duck: normalizeDuck(entry.duck, where, errors) };
}

function normalizeSafety(id, entry, errors) {
  const where = `safety.${id}`;
  if (!isObj(entry)) { errors.push(`${where}: must be an object; dropped`); return null; }
  const level = entry.level;
  if (typeof level !== 'number' || !Number.isFinite(level) || level < 0 || level > 100) {
    errors.push(`${where}: level must be a number 0..100; dropped`);
    return null;
  }
  return { level, duck: normalizeDuck(entry.duck, where, errors) };
}

/**
 * @param {object|null} raw the app's config `audio.mix` block
 * @param {object} [appDefault] the app's code default declaration
 * @returns {{channels: string[], defaultChannel: string, assets: Record<string,{channel:string,trimDb:number,duck:number|null}>,
 *   safety: Record<string,{level:number,duck:number|null}>, errors: string[], warnings: string[]}}
 */
export function normalizeMixDeclaration(raw, appDefault = { channels: [], assets: {}, safety: {} }) {
  const errors = [];
  const warnings = [];
  const cfg = isObj(raw) ? raw : {};
  const app = isObj(appDefault) ? appDefault : {};

  // channels: master is implicit and never listed; unknown ids are dropped.
  const rawChannels = Array.isArray(cfg.channels) ? cfg.channels : (Array.isArray(app.channels) ? app.channels : []);
  const channels = [];
  for (const c of rawChannels) {
    if (c === 'master') continue;
    if (!isMixChannel(c)) { errors.push(`channels: unknown channel "${String(c)}"; dropped`); continue; }
    if (!channels.includes(c)) channels.push(c);
  }

  // Every asset, and the default, must sit on a channel the app declares (or
  // on Master, which is always declared): a sound on an undeclared channel
  // would play with no dial the phone or the panel can show.
  const declared = (c) => c === 'master' || channels.includes(c);
  const fallback = declared(FALLBACK_CHANNEL) ? FALLBACK_CHANNEL : (channels[0] ?? 'master');
  const askedDefault = cfg.defaultChannel ?? app.defaultChannel;
  let defaultChannel = fallback;
  if (askedDefault !== undefined && askedDefault !== null) {
    if (!isMixChannel(askedDefault)) {
      errors.push(`defaultChannel: unknown channel "${String(askedDefault)}"; using ${fallback}`);
    } else if (!declared(askedDefault)) {
      errors.push(`defaultChannel: "${askedDefault}" is not in channels; using ${fallback}`);
    } else {
      defaultChannel = askedDefault;
    }
  }

  // Merge key by key. A config entry for an id in the other list replaces
  // the app's entry (config can move an asset onto or off the safety list
  // without tripping the "both lists" check); within one list it merges field
  // by field over the app's entry, so config naming only a channel keeps the
  // app's trim and duck.
  const cfgAssets = isObj(cfg.assets) ? cfg.assets : {};
  const cfgSafety = isObj(cfg.safety) ? cfg.safety : {};
  const appAssets = isObj(app.assets) ? app.assets : {};
  const appSafety = isObj(app.safety) ? app.safety : {};
  const without = (obj, drop) => Object.fromEntries(Object.entries(obj).filter(([k]) => !(k in drop)));
  const TRIM_KEYS = ['trim', 'trimDb'];
  const fieldMerge = (base, over) => {
    const out = {};
    for (const [id, entry] of Object.entries(over)) {
      const under = base[id];
      if (!isObj(entry) || !isObj(under)) { out[id] = entry; continue; }
      // Either spelling of a trim in config replaces both spellings below it.
      const kept = TRIM_KEYS.some((k) => k in entry)
        ? Object.fromEntries(Object.entries(under).filter(([k]) => !TRIM_KEYS.includes(k)))
        : under;
      out[id] = { ...kept, ...entry };
    }
    return out;
  };
  const mergedAssets = { ...without(appAssets, cfgSafety), ...fieldMerge(appAssets, cfgAssets) };
  const mergedSafety = { ...without(appSafety, cfgAssets), ...fieldMerge(appSafety, cfgSafety) };

  const safety = {};
  for (const [id, entry] of Object.entries(mergedSafety)) {
    const s = normalizeSafety(id, entry, errors);
    if (s) safety[id] = s;
  }
  if (Object.keys(safety).length > SAFETY_WARN_ABOVE) {
    warnings.push(`safety: ${Object.keys(safety).length} entries; keep the safety list short (warns above ${SAFETY_WARN_ABOVE})`);
  }

  const assets = {};
  for (const [id, entry] of Object.entries(mergedAssets)) {
    if (id in mergedSafety) {
      errors.push(`assets.${id}: also listed under safety; kept as a safety sound only`);
      continue;
    }
    const a = normalizeAsset(id, entry, defaultChannel, errors, warnings);
    if (!a) continue;
    if (!declared(a.channel)) {
      errors.push(`assets.${id}: channel "${a.channel}" is not in channels; dropped`);
      continue;
    }
    assets[id] = a;
  }

  return { channels, defaultChannel, assets, safety, errors, warnings };
}

/**
 * Where one asset plays. Order: safety exact → assets exact → longest
 * `prefix*` match → the declaration's default channel at trim 0 (`key: null`,
 * which the runtime logs once as an unknown asset).
 */
export function resolveAsset(decl, assetId) {
  const id = String(assetId ?? '');
  const safety = decl?.safety?.[id];
  if (safety) return { kind: 'safety', level: safety.level, duck: safety.duck ?? null, key: id };
  const assets = decl?.assets ?? {};
  const exact = Object.prototype.hasOwnProperty.call(assets, id) && !id.endsWith('*') ? assets[id] : null;
  if (exact) return { kind: 'channel', channel: exact.channel, trimDb: exact.trimDb ?? 0, duck: exact.duck ?? null, key: id };
  let best = null;
  for (const key of Object.keys(assets)) {
    if (!key.endsWith('*')) continue;
    const prefix = key.slice(0, -1);
    if (id.startsWith(prefix) && (!best || prefix.length > best.length - 1)) best = key;
  }
  if (best) {
    const a = assets[best];
    return { kind: 'channel', channel: a.channel, trimDb: a.trimDb ?? 0, duck: a.duck ?? null, key: best };
  }
  return { kind: 'channel', channel: decl?.defaultChannel ?? FALLBACK_CHANNEL, trimDb: 0, duck: null, key: null };
}

/**
 * Content trim (dB) for a piece of content, from the household content-trim
 * table. Selectors are given most specific first; the first one present wins.
 */
export function resolveContentTrim(contentTrims, selectors = []) {
  if (!isObj(contentTrims)) return 0;
  for (const sel of selectors) {
    if (Object.prototype.hasOwnProperty.call(contentTrims, sel)) {
      const v = Number(contentTrims[sel]);
      if (Number.isFinite(v)) return clampTrimDb(v);
    }
  }
  return 0;
}
