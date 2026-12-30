/**
 * Parser for triggers/sources.yml. One map keyed by source id; each entry
 * carries `modality` (nfc|state|barcode|voice) and optional `location` (defaults to key).
 * Partitions by modality and delegates per-entry validation to the existing
 * nfc/state location parsers by reconstructing their raw keyed-by-location shape.
 *
 * Guard mapping: guards.authenticate.secret -> auth_token;
 * guards.debounce.windowMs -> debounce_ms, `authorize` -> authorize, both on the
 * parsed location for every modality TriggerDispatchService handles.
 *
 * PER-SOURCE ISOLATION. With `onSkip`, a source that cannot be parsed (not an
 * object, unknown modality, fails its modality's validation) is reported to
 * `onSkip({ kind: 'source', id, code, message })` and left out; every other
 * source still loads. Without it the parser is strict and throws, as before.
 * The boot path passes `onSkip`: one bad entry used to throw out of the whole
 * load and leave EVERY tag in the house unregistered.
 *
 * WARNINGS. `onWarn({ event, ... })` hears about config that loads but is
 * probably wrong: two sources of one modality at one location (the later one
 * silently replaces the earlier: `trigger.config.location.shadowed`), and a
 * voice source that routes transcripts with no secret
 * (`trigger.voice.unauthenticated`).
 *
 * Layer: ADAPTER (1_adapters/trigger/parsers).
 * @module adapters/trigger/parsers/sourcesParser
 */
import { ValidationError } from '#domains/core/errors/ValidationError.mjs';
import { assertSafeKey } from "./safeKey.mjs";
import { parseNfcLocations } from "./nfcLocationsParser.mjs";
import { parseStateLocations } from "./stateLocationsParser.mjs";
import { parseVoiceLocations } from "./voiceLocationsParser.mjs";

const MODALITIES = ['nfc', 'state', 'barcode', 'voice'];

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

// Flatten a source entry into the shape the legacy per-entry parser expects
// (keyed by location, with auth_token lifted out of guards).
function toLegacyEntry(entry) {
  const { modality, location, guards, authorize, ...rest } = entry;
  const legacy = { ...rest };
  const secret = guards?.authenticate?.secret ?? guards?.authenticate?.token;
  if (secret != null) legacy.auth_token = secret;
  return legacy;
}

// The guard settings the dispatch reads off a location, checked here so that a
// mistake is reported when the file loads and not at the first tap.
function dispatchGuards(sourceId, { guards, authorize }) {
  const windowMs = guards?.debounce?.windowMs;
  if (windowMs != null && !(Number.isFinite(windowMs) && windowMs >= 0)) {
    throw new ValidationError(`source "${sourceId}" guards.debounce.windowMs must be a number of milliseconds`, { code: 'INVALID_DEBOUNCE', field: sourceId });
  }
  if (authorize != null && authorize?.policy !== 'auto-approve') {
    throw new ValidationError(`source "${sourceId}" authorize.policy must be auto-approve`, { code: 'UNKNOWN_AUTHORIZE_POLICY', field: sourceId });
  }
  return { ...(windowMs != null && { debounce_ms: windowMs }), ...(authorize != null && { authorize }) };
}

/**
 * Run one entry's parse. Strict (no onSkip): errors propagate. Lenient: a
 * ValidationError is reported and the entry dropped (returns undefined).
 */
export function isolateEntry(onSkip, kind, id, parse) {
  if (!onSkip) return parse();
  try {
    return parse();
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    onSkip({ kind, id, code: error.code || error.context?.code || null, message: error.message });
    return undefined;
  }
}

export function parseSources(raw, { onSkip = null, onWarn = null } = {}) {
  if (!raw) return { nfc: { locations: {} }, state: { locations: {} }, barcode: { locations: {} }, voice: { locations: {} } };
  if (!isPlainObject(raw)) {
    throw new ValidationError('sources.yml root must be an object', { code: 'INVALID_CONFIG_ROOT' });
  }
  const nfcRaw = {};
  const stateRaw = {};
  const barcodeRaw = {};
  const nfcSourceOf = {};
  const stateSourceOf = {};
  const voiceRaw = {};
  const voiceSourceOf = {};
  const sourceAt = {};
  const guardsAt = { nfc: {}, state: {}, voice: {} };
  for (const [sourceId, entry] of Object.entries(raw)) {
    const accepted = isolateEntry(onSkip, 'source', sourceId, () => {
      assertSafeKey(sourceId, 'source id');
      if (isPlainObject(entry) && entry.location) assertSafeKey(entry.location, 'location', sourceId);
      if (!isPlainObject(entry)) {
        throw new ValidationError(`source "${sourceId}" must be an object`, { code: 'INVALID_SOURCE', field: sourceId });
      }
      if (!MODALITIES.includes(entry.modality)) {
        throw new ValidationError(`source "${sourceId}" has unknown modality "${entry.modality}"`, { code: 'UNKNOWN_MODALITY', field: sourceId });
      }
      return dispatchGuards(sourceId, entry);
    });
    if (!accepted) continue;
    const location = entry.location || sourceId;
    if (guardsAt[entry.modality]) guardsAt[entry.modality][location] = accepted;
    const slot = `${entry.modality}:${location}`;
    if (sourceAt[slot] !== undefined) {
      onWarn?.({ event: 'trigger.config.location.shadowed', modality: entry.modality, location, source: sourceId, shadowed: sourceAt[slot] });
    }
    sourceAt[slot] = sourceId;
    if (entry.modality === 'nfc') { nfcRaw[location] = toLegacyEntry(entry); nfcSourceOf[location] = sourceId; }
    else if (entry.modality === 'state') { stateRaw[location] = toLegacyEntry(entry); stateSourceOf[location] = sourceId; }
    else if (entry.modality === 'voice') { voiceRaw[location] = toLegacyEntry(entry); voiceSourceOf[location] = sourceId; }
    else if (entry.modality === 'barcode') {
      const legacy = toLegacyEntry(entry);
      barcodeRaw[location] = {
        target: legacy.target,
        default_action: legacy.default_action || legacy.action || 'queue',
        actions: legacy.actions || ['queue', 'play', 'open'],
      };
    }
  }
  // Lenient: validate each location on its own so one bad entry drops alone.
  const perLocation = (rawMap, sourceOf, parse) => (onSkip
    ? Object.assign({}, ...Object.entries(rawMap).map(([loc, legacy]) =>
      isolateEntry(onSkip, 'source', sourceOf[loc] || loc, () => parse({ [loc]: legacy })) || {}))
    : parse(rawMap));
  const withGuards = (modality, locations) => {
    for (const [loc, cfg] of Object.entries(locations)) Object.assign(cfg, guardsAt[modality][loc]);
    return locations;
  };
  const voiceLocations = withGuards('voice', perLocation(voiceRaw, voiceSourceOf, parseVoiceLocations));
  for (const [location, cfg] of Object.entries(voiceLocations)) {
    if (cfg.routing.mode !== 'off' && !cfg.auth_token) {
      onWarn?.({ event: 'trigger.voice.unauthenticated', source: voiceSourceOf[location] || location, location, mode: cfg.routing.mode });
    }
  }
  return {
    nfc: { locations: withGuards('nfc', perLocation(nfcRaw, nfcSourceOf, parseNfcLocations)) },
    state: { locations: withGuards('state', perLocation(stateRaw, stateSourceOf, parseStateLocations)) },
    barcode: { locations: barcodeRaw },
    voice: { locations: voiceLocations },
  };
}

export default parseSources;
