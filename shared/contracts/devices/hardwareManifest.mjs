/**
 * The hardware a device can see, in one shape for every platform (hardware-manifest.v1). A device lists what is there
 * now. An interface it cannot read says why, which is different from an empty list. `readAt` is left out when there is
 * no usable time, because some boards have no clock: whoever receives the manifest knows when it came.
 */
import { INTERFACES, interfaceOf, keyFits } from './hardwareKey.mjs';

export const MANIFEST_SCHEMA = 'hardware-manifest.v1';
export const REASONS = Object.freeze(['permission', 'unsupported', 'failed', 'not_reported']);
export const FUNCTIONS = Object.freeze(['ant-receiver', 'audio-input', 'audio-output', 'bluetooth', 'display-output',
  'fingerprint', 'gamepad', 'keyboard', 'midi', 'mouse', 'network', 'serial', 'storage', 'video-input']);
const TYPES = Object.freeze(['device', 'hub', 'adapter', 'display']);
const MAX_ITEMS = 256;

const line = (value, max) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && !/[\x00-\x1f\x7f]/.test(text) ? text.slice(0, max) : undefined;
};
// A full time with its zone, on a day that exists. Date.parse alone would guess the rest and read 30 February as 2 March.
const TIME = /^(\d{4}-\d\d-\d\d)T.*(?:Z|[+-]\d\d:\d\d)$/;
const time = value => {
  const day = typeof value === 'string' ? TIME.exec(value)?.[1] : undefined;
  const at = day ? Date.parse(value) : NaN;
  return Number.isFinite(at) && new Date(day).toISOString().startsWith(day) ? new Date(at).toISOString() : undefined;
};
const compact = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

function item(raw, kind) {
  if (interfaceOf(raw?.key) !== kind || !keyFits(raw.key, raw.basis) || !TYPES.includes(raw.type)
    || typeof raw.connected !== 'boolean') return null;
  const functions = Array.isArray(raw.functions) ? FUNCTIONS.filter(name => raw.functions.includes(name)) : [];
  return compact({ key: raw.key, basis: raw.basis, type: raw.type, name: line(raw.name, 120), connected: raw.connected,
    lastSeenAt: time(raw.lastSeenAt), place: line(raw.place, 80), functions: functions.length ? functions : undefined });
}

function section(raw, kind) {
  if (raw?.state === 'read' && Array.isArray(raw.items)) {
    // A cut list would make the rest look unplugged.
    if (raw.items.length > MAX_ITEMS) return { state: 'not_readable', reason: 'failed' };
    const items = new Map();
    for (const entry of raw.items) {
      const read = item(entry, kind);
      if (read && !items.has(read.key)) items.set(read.key, read);
    }
    return { state: 'read', items: [...items.values()] };
  }
  return { state: 'not_readable', reason: REASONS.includes(raw?.reason) ? raw.reason : 'not_reported' };
}

/** @returns {object | null} the manifest with every interface present, or null when its schema is not this one. */
export function parseManifest(raw) {
  if (raw?.schema !== MANIFEST_SCHEMA) return null;
  return compact({ schema: MANIFEST_SCHEMA, readAt: time(raw.readAt),
    interfaces: Object.fromEntries(INTERFACES.map(kind => [kind, section(raw.interfaces?.[kind], kind)])) });
}
