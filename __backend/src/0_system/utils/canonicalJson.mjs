import { sha256Bytes } from './sha256.mjs';

export const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
export const canonical = value => JSON.stringify(value, (_key, entry) => isRecord(entry)
  ? Object.fromEntries(Object.keys(entry).sort().map(k => [k, entry[k]])) : entry);
export const fingerprint = value => sha256Bytes(canonical(value));
