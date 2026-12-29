/**
 * One-time move of the per-user ledgers into the household journal (spec §16).
 *
 *   plan()  → { users: [{ userId, entries, transactions, markers, alreadyMigrated,
 *                         legacy: {balances}, journal: {balances}, differences,
 *                         duplicateIds, parity }], flagged, ready }
 *   apply() → posts every legacy entry as a journal transaction (ref legacy:<user>:<id>)
 *             and writes every zero-value marker under its own person,
 *             idempotent: an entry already in the journal is skipped.
 *   rollbackPlan() → what the snapshot from before the first apply holds and
 *             what was written since, for an operator putting it back.
 *
 * Legacy balances are folded raw (no floor at 0) so a difference is real.
 *
 * Equal totals do not prove the move: a marker carries no amount. `parity`
 * compares each person's entries in the journal with their per-user ledger by
 * ID, order and content; `ready` is true only when every person matches, no
 * total differs, no currency is unmapped and no marker row is unreadable.
 *
 * apply() reads every ledger strictly before it writes, refuses while any
 * entry is in a currency the market does not configure (UNMAPPED_CURRENCY),
 * and records completion only after every person's entries were written.
 */
import { legacyToJournalSpec } from '../../domain/market/legacyMapping.mjs';
import { buildTransaction, applyToBalances, walletId } from '../../domain/market/journal.mjs';
import { currencyTable } from '../../domain/market/config.mjs';
import { sumOn } from '../../domain/market/amounts.mjs';
import { LEGACY_MARKERS, hasMarker, putMarker, readMarkerRows, legacyEntriesOf } from '../../domain/market/legacyMarkers.mjs';

const SNAPSHOT = 'pre-migration';

export class MigrationError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'MigrationError'; this.code = code; this.details = details; }
}

const isMarker = (e) => e.kind === 'pass' || !e.delta;
const currencyOf = (e) => e.currency || 'silver';
const legacyRef = (userId, e) => `legacy:${userId}:${e.id}`;

/** An entry as it must read back: key order and absent fields do not count. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => [k, canonical(value[k])]));
  return value;
}
const sameEntry = (a, b) => JSON.stringify(canonical({ ...a, currency: currencyOf(a) })) === JSON.stringify(canonical({ ...b, currency: currencyOf(b) }));

/**
 * Is `expected` (the per-user ledger, in order) held by `actual` (the person's
 * journal read) entry for entry? Entries only the journal has are `later`.
 */
function parityOf(expected, actual) {
  const taken = new Set();
  const missing = []; const changed = []; const outOfOrder = [];
  let from = 0;
  for (const e of expected) {
    let j = actual.findIndex((a, i) => i >= from && !taken.has(i) && String(a.id) === String(e.id));
    if (j < 0) {
      j = actual.findIndex((a, i) => !taken.has(i) && String(a.id) === String(e.id));
      if (j < 0) { missing.push(e.id); continue; }
      outOfOrder.push(e.id);
    } else from = j + 1;
    taken.add(j);
    if (!sameEntry(e, actual[j])) changed.push(e.id);
  }
  return { ok: !missing.length && !changed.length && !outOfOrder.length, missing, changed, outOfOrder, later: actual.length - taken.size };
}

export class LegacyLedgerMigration {
  #legacy; #ledger; #users; #logger;

  constructor({ legacyDatastore, ledger, listUsers, logger = null }) {
    this.#legacy = legacyDatastore; this.#ledger = ledger; this.#users = listUsers; this.#logger = logger;
  }

  #currencies() { return currencyTable(this.#ledger.config().config); }

  /** A person's per-user ledger, oldest first. A ledger that does not parse throws. */
  #entries(userId) {
    return this.#legacy.readAllTransactions(userId, { strict: true })
      .slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }

  /** Build every user's journal transactions (in order) without writing. */
  #specs(userId) {
    const entries = this.#entries(userId);
    const cfg = this.#ledger.config().config;
    const cur = this.#currencies();
    const folded = {};
    const specs = []; const markers = [];
    for (const e of entries) {
      if (isMarker(e)) { markers.push(e); continue; }
      const currency = currencyOf(e);
      if (!cur[currency]) { this.#logger?.warn?.('economy.migration.unknown-currency', { userId, id: e.id, currency }); continue; }
      const bal = folded[walletId(userId, currency)]?.tranches || {};
      const spec = legacyToJournalSpec(userId, e, { trancheBalances: { ...bal }, spendOrder: cfg.tranches.spend_order });
      specs.push(spec);
      applyToBalances(folded, [buildTransaction({ ...spec, id: spec.id || `m_${specs.length}` }, cur)], cur);
    }
    return { entries, specs, markers, folded };
  }

  /** Entries the market has no currency for, per person and currency. */
  #unmapped(userId, entries) {
    const cur = this.#currencies();
    const counts = {};
    for (const e of entries) if (!isMarker(e) && !cur[currencyOf(e)]) counts[currencyOf(e)] = (counts[currencyOf(e)] || 0) + 1;
    return Object.entries(counts).map(([currency, n]) => ({ userId, currency, entries: n }));
  }

  plan() {
    const cur = this.#currencies();
    const users = [];
    const markerState = this.#ledger.store.readState(LEGACY_MARKERS);
    const { rows, malformed } = readMarkerRows(markerState);
    const transactions = this.#ledger.transactions();
    const markerOwners = new Map(); // marker ID → the people whose per-user ledger holds it
    for (const userId of this.#users()) {
      const { entries, specs, markers, folded } = this.#specs(userId);
      if (!entries.length) continue;
      for (const m of markers) markerOwners.set(String(m.id), [...(markerOwners.get(String(m.id)) || []), userId]);
      const legacy = {};
      for (const c of Object.keys(cur)) legacy[c] = sumOn(entries.filter((e) => currencyOf(e) === c).map((e) => e.delta || 0), cur[c].precision);
      const journal = {};
      for (const c of Object.keys(cur)) journal[c] = folded[walletId(userId, c)]?.total ?? 0;
      const already = specs.filter((s) => this.#ledger.findByRef(s.ref)).length;
      // A currency in the ledgers that the market does not configure would be
      // dropped by the move, and later payouts in it would fail: a difference.
      const unconfigured = [...new Set(entries.map(currencyOf))].filter((c) => !cur[c]);
      const differences = Object.keys(cur).filter((c) => Math.abs((legacy[c] || 0) - (journal[c] || 0)) > 1e-6).map((c) => ({ currency: c, legacy: legacy[c], journal: journal[c] }));
      for (const c of unconfigured) differences.push({ currency: c, legacy: sumOn(entries.filter((e) => currencyOf(e) === c).map((e) => e.delta || 0), 6), journal: null, reason: 'currency not configured in market.currencies' });
      const seen = new Set(); const duplicateIds = new Set();
      for (const e of entries) { if (seen.has(String(e.id))) duplicateIds.add(e.id); seen.add(String(e.id)); }
      const parity = parityOf(entries, legacyEntriesOf(userId, transactions, markerState));
      users.push({ userId, entries: entries.length, transactions: specs.length, markers: markers.length, alreadyMigrated: already, legacy, journal, differences, duplicateIds: [...duplicateIds], parity });
    }
    // A row under the old ID-only key whose ID more than one person holds: it
    // names one of them, and the others' markers are written beside it on apply.
    const shared = rows.filter((r) => r.format === 'id' && (markerOwners.get(r.id) || []).length > 1)
      .map((r) => ({ key: r.key, reason: 'shared-id', holder: r.userId, claimants: markerOwners.get(r.id) }));
    const ready = malformed.length === 0 && users.every((u) => u.differences.length === 0 && u.parity.ok);
    return { users, flagged: [...malformed, ...shared], ready };
  }

  async apply() {
    const store = this.#ledger.store;
    // Read everything first: a ledger that does not parse, or an entry with
    // no currency to land in, stops the move before it writes.
    const people = this.#users().map((userId) => ({ userId, entries: this.#entries(userId) }));
    const unmapped = people.flatMap((p) => this.#unmapped(p.userId, p.entries));
    if (unmapped.length) {
      this.#logger?.warn?.('economy.migration.refused', { reason: 'unmapped-currency', unmapped });
      throw new MigrationError('UNMAPPED_CURRENCY', `The migration cannot run: ${[...new Set(unmapped.map((u) => u.currency))].join(', ')} is not in market.currencies. Add it, then apply again.`, { unmapped });
    }
    const snapshot = await this.#snapshot();
    const report = [];
    for (const { userId, entries } of people) {
      const cfg = this.#ledger.config().config;
      let posted = 0; let marked = 0;
      // Interleave in the original order so markers keep their place: each
      // marker names the person's transaction it follows.
      let after = null;
      for (const e of entries) {
        if (isMarker(e)) {
          const anchor = after;
          await store.withLock(async () => {
            if (hasMarker(store.readState(LEGACY_MARKERS), userId, e.id)) return;
            await store.updateState(LEGACY_MARKERS, (st) => putMarker(st, userId, { txn: e, seq: this.#ledger.transactions().length, after: anchor }));
            marked++;
          });
          continue;
        }
        const ref = legacyRef(userId, e);
        if (!this.#ledger.findByRef(ref)) {
          const spec = legacyToJournalSpec(userId, e, { trancheBalances: this.#ledger.tranches(walletId(userId, currencyOf(e))), spendOrder: cfg.tranches.spend_order });
          await this.#ledger.post(spec, { bypassMode: true });
          posted++;
        }
        after = ref;
      }
      report.push({ userId, posted, markers: marked });
      this.#logger?.info?.('economy.migration.applied', { userId, posted, markers: marked });
    }
    const verified = this.plan().ready;
    if (!verified) this.#logger?.warn?.('economy.migration.not-verified', {});
    await store.writeState('migration', { appliedAt: new Date(this.#ledger.now()).toISOString(), report, verified, snapshot });
    return report;
  }

  /** The journal and markers as they were before the first apply, kept once. */
  async #snapshot() {
    const m = await this.#ledger.store.snapshot(SNAPSHOT, { states: [LEGACY_MARKERS], takenAt: new Date(this.#ledger.now()).toISOString() });
    return { name: m.name, takenAt: m.takenAt, transactions: m.transactions, markers: m.states?.[LEGACY_MARKERS] ?? 0 };
  }

  /**
   * For putting the snapshot back: what it holds, how much the migration
   * moved since, and every posting and marker written since that the
   * migration did not move. Those `later` ones are lost by a restore unless
   * they are entered again. Reads only.
   */
  rollbackPlan() {
    const store = this.#ledger.store;
    const kept = store.readSnapshot(SNAPSHOT, { states: [LEGACY_MARKERS] });
    if (!kept) return { snapshot: null };
    const snapshot = { name: kept.manifest.name, takenAt: kept.manifest.takenAt, transactions: kept.manifest.transactions, markers: kept.manifest.states?.[LEGACY_MARKERS] ?? 0 };
    const movedRefs = new Set(); const movedMarkers = new Set();
    for (const userId of this.#users()) {
      for (const e of this.#entries(userId)) (isMarker(e) ? movedMarkers : movedRefs).add(isMarker(e) ? `${userId}\n${e.id}` : legacyRef(userId, e));
    }
    const hadRef = new Set(kept.journal.map((t) => t.ref));
    const since = this.#ledger.transactions().filter((t) => !hadRef.has(t.ref));
    const hadMarker = new Set(readMarkerRows(kept.states[LEGACY_MARKERS]).rows.map((r) => `${r.userId}\n${r.id}`));
    const markersSince = readMarkerRows(store.readState(LEGACY_MARKERS)).rows.filter((r) => !hadMarker.has(`${r.userId}\n${r.id}`));
    return {
      snapshot,
      moved: { transactions: since.filter((t) => movedRefs.has(t.ref)).length, markers: markersSince.filter((r) => movedMarkers.has(`${r.userId}\n${r.id}`)).length },
      later: {
        transactions: since.filter((t) => !movedRefs.has(t.ref)).map((t) => ({ id: t.id, ref: t.ref, type: t.type, at: t.at })),
        markers: markersSince.filter((r) => !movedMarkers.has(`${r.userId}\n${r.id}`)).map((r) => ({ userId: r.userId, id: r.id })),
      },
    };
  }

  status() { return this.#ledger.store.readState('migration'); }
}
