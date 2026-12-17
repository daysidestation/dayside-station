/**
 * DeviceMix — the aggregate: one screen's Master and channel settings, its
 * revision and who changed it last. Server-held, one per device id.
 *
 * The record keeps every channel's level, declared or not, so an app switch
 * loses nothing; the view reports only Master and the channels the running
 * app declared (spec §6a). Locks and the curve come from settings each time
 * (config), never from the record. The domain takes `now` from its caller.
 */
import { MIX_CHANNELS, isMixChannel, isMixOrigin } from '#shared/contracts/audio-mix/channels.mjs';
import { snapLevel } from '#shared/contracts/audio-mix/levels.mjs';
import { applyMixValue, MIX_REFUSAL_CODES } from '#shared/contracts/audio-mix/mixCommand.mjs';
import { CODE_DEFAULTS } from './MixPolicy.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const iso = (now) => new Date(now).toISOString();
const isLevel = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

function setting(raw, fallback) {
  if (isObj(raw) && isLevel(raw.level)) return { level: raw.level, muted: Boolean(raw.muted) };
  if (isObj(fallback) && isLevel(fallback.level)) return { level: fallback.level, muted: Boolean(fallback.muted) };
  return { level: CODE_DEFAULTS[fallback] ?? 100, muted: false };
}

function fullChannels(raw, defaults) {
  return Object.fromEntries(MIX_CHANNELS.map((c) => {
    const fallback = defaults?.[c];
    return [c, isObj(raw?.[c]) && isLevel(raw[c].level) ? setting(raw[c]) : setting(fallback, c)];
  }));
}

function declaredChannels(list) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (c !== 'master' && isMixChannel(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

export class DeviceMix {
  #deviceId;
  #revision;
  #channels;
  #declared;
  #migrated;
  #updatedAt;
  #updatedBy;

  constructor({ deviceId, revision, channels, declared, migrated, updatedAt, updatedBy }) {
    this.#deviceId = deviceId;
    this.#revision = revision;
    this.#channels = channels;
    this.#declared = declared;
    this.#migrated = migrated;
    this.#updatedAt = updatedAt;
    this.#updatedBy = updatedBy;
  }

  /** A new mix at the effective defaults: revision 0, not migrated. */
  static seed({ deviceId, defaults, now }) {
    return new DeviceMix({
      deviceId,
      revision: 0,
      channels: fullChannels(null, defaults),
      declared: null,
      migrated: false,
      updatedAt: iso(now),
      updatedBy: { origin: 'system' },
    });
  }

  /**
   * A stored record; channels it lacks (added to the vocabulary later) come
   * from defaults. `deviceId` is the id the record was loaded for and wins
   * over whatever the file says (a copied or renamed file).
   */
  static fromRecord(record, { defaults, deviceId } = {}) {
    const r = isObj(record) ? record : {};
    const declared = isObj(r.declared)
      ? { app: typeof r.declared.app === 'string' ? r.declared.app : null, channels: declaredChannels(r.declared.channels), at: r.declared.at ?? null }
      : null;
    return new DeviceMix({
      deviceId: deviceId ?? r.deviceId,
      revision: Number.isInteger(r.revision) && r.revision >= 0 ? r.revision : 0,
      channels: fullChannels(r.channels, defaults),
      declared,
      migrated: r.migrated === true,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : null,
      updatedBy: isObj(r.updatedBy) && isMixOrigin(r.updatedBy.origin) ? { origin: r.updatedBy.origin } : { origin: 'system' },
    });
  }

  get deviceId() { return this.#deviceId; }
  get revision() { return this.#revision; }
  get migrated() { return this.#migrated; }

  /**
   * Apply one mix value. Steps are relative and always apply; absolute sets
   * are last-writer-wins (staleness is the use case's to log).
   */
  apply(value, { origin, locks = [], step, now }) {
    if (!isMixOrigin(origin)) return { ok: false, code: MIX_REFUSAL_CODES.INVALID_VALUE };
    const result = applyMixValue(this.#channels, value, {
      locks, declared: this.#declared?.channels ?? [], step,
    });
    if (!result.ok) return { ok: false, code: result.code };
    const { channel, next, previous } = result;
    this.#channels = { ...this.#channels, [channel]: { ...next } };
    this.#revision += 1;
    this.#updatedAt = iso(now);
    this.#updatedBy = { origin };
    const revision = this.#revision;
    return {
      ok: true,
      appliedAs: { channel, level: next.level, muted: next.muted, revision },
      change: { deviceId: this.#deviceId, channel, level: next.level, muted: next.muted, previous, origin, revision },
    };
  }

  /**
   * The running app declares its channels (master is implicit). A changed
   * declaration bumps the revision (origin `system`), so two declarations
   * delivered out of order never tie. Returns false, changing nothing, when
   * the same app declares the same channels again.
   */
  declare({ app, channels, now }) {
    const next = { app: typeof app === 'string' ? app : null, channels: declaredChannels(channels) };
    const prev = this.#declared;
    if (prev && prev.app === next.app && prev.channels.length === next.channels.length
      && prev.channels.every((c, i) => c === next.channels[i])) return false;
    this.#declared = { ...next, at: iso(now) };
    this.#revision += 1;
    this.#updatedAt = iso(now);
    this.#updatedBy = { origin: 'system' };
    return true;
  }

  /**
   * One-time import of a screen's browser-stored levels (origin `migration`).
   * Returns false, changing nothing, once the mix has been migrated.
   */
  importLegacy({ channels, now } = {}) {
    if (this.#migrated) return false;
    const next = { ...this.#channels };
    for (const [channel, raw] of Object.entries(isObj(channels) ? channels : {})) {
      if (!isMixChannel(channel) || !isObj(raw) || !isLevel(raw.level)) continue;
      next[channel] = { level: snapLevel(raw.level), muted: typeof raw.muted === 'boolean' ? raw.muted : next[channel].muted };
    }
    this.#channels = next;
    this.#migrated = true;
    this.#revision += 1;
    this.#updatedAt = iso(now);
    this.#updatedBy = { origin: 'migration' };
    return true;
  }

  /** What the phone and the screen read (spec §6a + migrated, contentTrims, advertisement). */
  view({ locks = [], step, rangeDb, phoneVolume = 'master', contentTrims = {} } = {}) {
    const advertised = ['master', ...(this.#declared?.channels ?? [])];
    const channels = Object.fromEntries(advertised.map((c) => [
      // A locked Master is fixed at full (Output owns loudness); any other
      // locked dial keeps the level it has, it just cannot be moved.
      c, c === 'master' && locks.includes(c) ? { level: 100, muted: false } : { ...this.#channels[c] },
    ]));
    return {
      deviceId: this.#deviceId,
      revision: this.#revision,
      curve: { kind: 'db', rangeDb },
      step,
      channels,
      locks: [...locks],
      updatedAt: this.#updatedAt,
      updatedBy: { ...this.#updatedBy },
      migrated: this.#migrated,
      contentTrims: { ...contentTrims },
      advertisement: { channels: advertised, step, locks: [...locks], phoneVolume },
    };
  }

  toRecord() {
    return {
      deviceId: this.#deviceId,
      revision: this.#revision,
      channels: Object.fromEntries(Object.entries(this.#channels).map(([c, s]) => [c, { ...s }])),
      declared: this.#declared ? { ...this.#declared, channels: [...this.#declared.channels] } : null,
      migrated: this.#migrated,
      updatedAt: this.#updatedAt,
      updatedBy: { ...this.#updatedBy },
    };
  }
}

export default DeviceMix;
