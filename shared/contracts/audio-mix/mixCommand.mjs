/**
 * The `mix` command: one change to one channel of a screen's mix.
 *
 *   { channel, level?: 0..100 | step?: +1|-1, muted?: boolean | toggleMute?: true }
 *
 * At most one of level|step, at most one of muted|toggleMute, at least one
 * field (planning ruling 2). An unknown channel is a named refusal, not a
 * shape error, so the phone gets `UNKNOWN_CHANNEL` (ruling 6). Locks refuse
 * mute as well as level (ruling 10). Master is always declared.
 * Spec §6b.
 */
import { isMixChannel, DEFAULT_CHANNEL_LEVELS } from './channels.mjs';
import { DEFAULT_STEP, snapLevel, stepLevel } from './levels.mjs';

export const MIX_REFUSAL_CODES = Object.freeze({
  UNSUPPORTED: 'UNSUPPORTED',
  UNKNOWN_CHANNEL: 'UNKNOWN_CHANNEL',
  CHANNEL_NOT_DECLARED: 'CHANNEL_NOT_DECLARED',
  MIX_LOCKED: 'MIX_LOCKED',
  INVALID_VALUE: 'INVALID_VALUE',
});

/**
 * HTTP status of each refusal, shared by every route that answers one (the
 * mix routes and the phone's session route). UNSUPPORTED never reaches the
 * server's own mix routes; a screen without a mix answers it in its ack.
 */
export const MIX_REFUSAL_HTTP_STATUS = Object.freeze({
  INVALID_VALUE: 400,
  DEVICE_NOT_FOUND: 404,
  // A device that is known but has no mix (no `mix:` block, no declared surface).
  NO_MIX: 404,
  MIX_LOCKED: 409,
  UNKNOWN_CHANNEL: 422,
  CHANNEL_NOT_DECLARED: 422,
  UNSUPPORTED: 422,
});

/** The mix fields of a request body or command params (what is applied). */
export function pickMixValue(source = {}) {
  const value = { channel: source?.channel };
  for (const key of ['level', 'step', 'muted', 'toggleMute']) if (source?.[key] !== undefined) value[key] = source[key];
  return value;
}

const has = (o, k) => o[k] !== undefined;

/** Shape errors of a mix value; empty = valid. */
export function validateMixValue(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return ['mix value must be an object'];
  const errors = [];
  if (typeof value.channel !== 'string' || !value.channel) errors.push('channel: required string');
  if (has(value, 'level') && !(Number.isInteger(value.level) && value.level >= 0 && value.level <= 100)) {
    errors.push('level: integer 0..100');
  }
  if (has(value, 'step') && value.step !== 1 && value.step !== -1) errors.push('step: +1 or -1');
  if (has(value, 'muted') && typeof value.muted !== 'boolean') errors.push('muted: boolean');
  if (has(value, 'toggleMute') && value.toggleMute !== true) errors.push('toggleMute: true when present');
  if (has(value, 'level') && has(value, 'step')) errors.push('at most one of level|step');
  if (has(value, 'muted') && has(value, 'toggleMute')) errors.push('at most one of muted|toggleMute');
  if (!['level', 'step', 'muted', 'toggleMute'].some((k) => has(value, k))) {
    errors.push('one of level|step|muted|toggleMute required');
  }
  return errors;
}

/**
 * Apply one mix value to a channel map (pure; the input is not changed).
 * A level change (set or step) unmutes unless the value says otherwise.
 * @returns {{ok: true, channel: string, next: {level:number,muted:boolean}, previous: {level:number,muted:boolean}} | {ok: false, code: string}}
 */
export function applyMixValue(channels, value, { locks = [], declared = [], step = DEFAULT_STEP } = {}) {
  if (validateMixValue(value).length) return { ok: false, code: MIX_REFUSAL_CODES.INVALID_VALUE };
  const { channel } = value;
  if (!isMixChannel(channel)) return { ok: false, code: MIX_REFUSAL_CODES.UNKNOWN_CHANNEL };
  if (channel !== 'master' && !declared.includes(channel)) return { ok: false, code: MIX_REFUSAL_CODES.CHANNEL_NOT_DECLARED };
  if (locks.includes(channel)) return { ok: false, code: MIX_REFUSAL_CODES.MIX_LOCKED };

  const current = channels?.[channel];
  const previous = { level: snapLevel(current?.level ?? 0, step), muted: Boolean(current?.muted) };
  let level = previous.level;
  let muted = previous.muted;
  if (has(value, 'level')) { level = snapLevel(value.level, step); muted = false; }
  if (has(value, 'step')) { level = stepLevel(previous.level, value.step, step); muted = false; }
  if (has(value, 'muted')) muted = value.muted;
  if (has(value, 'toggleMute')) muted = !previous.muted;
  return { ok: true, channel, next: { level, muted }, previous };
}

/**
 * Legacy `config volume` (0..100) means Master. A value that is not a finite
 * number is the Master default, never silence (snapLevel would make it 0).
 */
export function legacyVolumeToMix(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_CHANNEL_LEVELS.master;
  return { channel: 'master', level: snapLevel(n) };
}

/** Longest content-trim selector a client may send. */
export const CONTENT_TRIM_SELECTOR_MAX = 200;

/** Whether `{ selector, db }` is a content-trim value (a non-empty selector, a finite dB). */
export function isContentTrimValue(value) {
  return value !== null && typeof value === 'object'
    && typeof value.selector === 'string' && value.selector.length > 0 && value.selector.length <= CONTENT_TRIM_SELECTOR_MAX
    && typeof value.db === 'number' && Number.isFinite(value.db);
}
