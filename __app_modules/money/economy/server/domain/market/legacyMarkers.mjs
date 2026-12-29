/**
 * Zero-value markers of the earning side (a pass, its use, its refund) kept
 * beside the journal in state/legacy-markers, and the per-person read of the
 * journal in the per-user ledger's entry shape. Pure.
 *
 * A marker belongs to one person. Its row is keyed by person and ID together:
 *
 *   <userId>::<id>: { userId, txn, seq, after? }
 *
 * Older builds keyed the row by the ID alone, so two people's markers of the
 * same ID shared one row. Those rows are still read, for the person the row
 * names; nothing rewrites or removes them. A row under neither key, or with
 * no person or entry, is reported as malformed and given to nobody.
 *
 * Order: `after` is the ref of the person's journal transaction the marker
 * follows (null: before all of them). It holds when other people's older
 * transactions are filed into earlier journal days. A row without it falls
 * back to `seq`, the journal length when the marker was appended.
 */
import { journalToLegacyEntries } from './legacyMapping.mjs';

export const LEGACY_MARKERS = 'legacy-markers';

export const markerKey = (userId, id) => `${userId}::${id}`;

/**
 * @returns {{ rows: Array<{ key, format: 'compound'|'id', userId, id, txn, seq, after }>, malformed: Array<{ key, reason: 'malformed' }> }}
 * One row per person and ID: the compound row wins over an older ID-only row
 * of the same person.
 */
export function readMarkerRows(state) {
  const rows = []; const malformed = [];
  const compound = new Set();
  for (const [key, row] of Object.entries(state || {})) {
    const userId = row?.userId; const id = row?.txn?.id;
    if (typeof userId !== 'string' || !userId || id == null || typeof row.txn !== 'object') { malformed.push({ key, reason: 'malformed' }); continue; }
    const format = key === markerKey(userId, id) ? 'compound' : key === String(id) ? 'id' : null;
    if (!format) { malformed.push({ key, reason: 'malformed' }); continue; }
    if (format === 'compound') compound.add(key);
    rows.push({ key, format, userId, id: String(id), txn: row.txn, seq: row.seq, after: row.after });
  }
  return { rows: rows.filter((r) => r.format === 'compound' || !compound.has(markerKey(r.userId, r.id))), malformed };
}

export function hasMarker(state, userId, id) {
  return readMarkerRows(state).rows.some((r) => r.userId === userId && r.id === String(id));
}

/** The state with this person's marker written under the compound key. */
export function putMarker(state, userId, row) {
  return { ...(state || {}), [markerKey(userId, row.txn.id)]: { userId, ...row } };
}

/**
 * A person's entries in the per-user ledger's shape and order: their journal
 * transactions in journal order, each marker in its place among them.
 */
export function legacyEntriesOf(userId, transactions, markerState) {
  const keyed = []; const indexOfRef = new Map();
  transactions.forEach((t, i) => {
    const entries = journalToLegacyEntries(userId, [t]);
    if (entries.length) indexOfRef.set(t.ref, i);
    for (const e of entries) keyed.push([i, e]);
  });
  for (const m of readMarkerRows(markerState).rows) {
    if (m.userId !== userId) continue;
    let at = (m.seq ?? Infinity) - 0.5;
    if (m.after === null) at = -1;
    else if (m.after !== undefined && indexOfRef.has(m.after)) at = indexOfRef.get(m.after) + 0.25;
    keyed.push([at, m.txn]);
  }
  return keyed.sort((a, b) => a[0] - b[0]).map(([, e]) => e);
}
