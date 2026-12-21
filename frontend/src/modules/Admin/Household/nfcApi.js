import { DaysideAPI } from '../../../lib/api.mjs';

export function nfcRequest(command, signal) {
  return DaysideAPI('/api/v1/admin/household/nfc', command, 'POST', { signal });
}

// Allow legacy short IDs only when the registry identifies the exact tag.
export function lookupUid(value, tags) {
  const raw = value.trim();
  if (!/^[a-f0-9]{2}(?:[_:\s-]?[a-f0-9]{2}){1,9}$/i.test(raw)) return null;
  const uid = raw.toLowerCase().replace(/[:_\s-]/g, '');
  return [8, 14, 20].includes(uid.length) || tags?.some((tag) => tag.uid === uid) ? uid : null;
}
