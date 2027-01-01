import path from 'node:path';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { answerSheetHistory } from './answerSheetHistory.mjs';
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';

const states = ['held', 'seen', 'shadow'];
const nonblank = value => typeof value === 'string' && value.trim().length > 0;

function validHistory(rows) {
  if (!Array.isArray(rows)) return false;
  const ids = new Set();
  const observations = new Set();
  for (const row of rows) {
    if (!isRecord(row) || !nonblank(row.fingerprint) || !states.includes(row.state)
        || !nonblank(row.heldScanId) || ids.has(row.heldScanId)
        || !isRecord(row.evidence) || !Array.isArray(row.reviews)) return false;
    const base = `answer-sheet-${row.fingerprint.slice(0, 20)}`;
    if (row.heldScanId !== base && row.heldScanId !== `${base}-${row.state}`) return false;
    ids.add(row.heldScanId);
    // A shadow may precede a held/seen observation. A second enforced
    // observation, or a shadow that hides it from findLast, is ambiguous.
    const shadow = row.fingerprint + ':shadow';
    const enforced = row.fingerprint + ':enforced';
    if (observations.has(enforced) || (row.state === 'shadow' && observations.has(shadow))) return false;
    observations.add(row.state === 'shadow' ? shadow : enforced);
    const keys = new Set();
    let resolved = false;
    for (const review of row.reviews) {
      if (resolved || !isRecord(review) || !nonblank(review.idempotencyKey)
          || keys.has(review.idempotencyKey) || typeof review.terminal !== 'boolean') return false;
      keys.add(review.idempotencyKey);
      if (review.retryKey != null) {
        if (!nonblank(review.retryKey) || keys.has(review.retryKey)) return false;
        keys.add(review.retryKey);
      }
      resolved = review.terminal;
    }
    const pending = row.pendingReview;
    if (pending != null && (resolved || row.state !== 'held' || !isRecord(pending)
        || !['confirm', 'reassign'].includes(pending.action) || !nonblank(pending.targetRecordId)
        || !nonblank(pending.targetCardId) || !nonblank(pending.scanKey)
        || !nonblank(pending.idempotencyKey) || keys.has(pending.idempotencyKey))) return false;
  }
  return true;
}

function requireSameReview(prior, next) {
  if (prior.action !== next.action || prior.reviewerId !== next.reviewerId
      || (prior.targetRecordId ?? null) !== (next.targetRecordId ?? null)) {
    throw new Error('This held scan already has a different review. Verify the original decision.');
  }
}

/** Append-preserving evidence store for answer-sheet identity holds/reviews. */
export class YamlHeldCardScanStore {
  #file; #io; #now;

  constructor({ directory, io = {}, now = () => new Date().toISOString() } = {}) {
    if (typeof directory !== 'string' || !directory.trim()) {
      throw new Error('YamlHeldCardScanStore requires directory');
    }
    this.#file = path.join(directory, 'scan-protection', 'held-scans.yml');
    this.#io = {
      ...answerSheetHistory(path.dirname(this.#file), io, 'held scan history', validHistory),
      save: io.save ?? saveYamlToPathAtomic,
    };
    this.#now = now;
  }

  async findByFingerprint(fingerprint) {
    return structuredClone(this.#load().findLast((record) => record.fingerprint === fingerprint) ?? null);
  }

  async record({ fingerprint, state, evidence } = {}) {
    if (typeof fingerprint !== 'string' || !fingerprint) throw new Error('held scan fingerprint required');
    if (!states.includes(state)) throw new Error(`unknown held scan state '${state}'`);
    return this.#io.enqueue(() => {
      const records = this.#load();
      const duplicateStates = state === 'shadow'
        ? new Set(['shadow', 'held', 'seen'])
        : new Set(['held', 'seen']);
      const existing = records.findLast((record) => record.fingerprint === fingerprint
        && duplicateStates.has(record.state));
      if (existing) return { record: structuredClone(existing), duplicate: true };
      const at = this.#now();
      const record = {
        // Keep a shadow observation and a later enforced hold distinct. The
        // rollout intentionally runs shadow first, so reusing one deterministic
        // id here made `get(id)` return the older shadow record after enforce
        // appended the real hold for the same scan fingerprint.
        heldScanId: `answer-sheet-${fingerprint.slice(0, 20)}-${state}`,
        fingerprint,
        state,
        createdAt: at,
        evidence: structuredClone(evidence),
        reviews: [],
      };
      records.push(record);
      this.#save(records);
      return { record: structuredClone(record), duplicate: false };
    });
  }

  async listHeld() {
    return structuredClone(this.#load().filter((record) => (
      record.state === 'held' && !record.reviews.some((review) => review.terminal === true)
    )));
  }

  async get(heldScanId) {
    const record = this.#load().find((entry) => entry.heldScanId === heldScanId);
    if (!record) throw new EntityNotFoundError('HeldCardScan', heldScanId);
    return structuredClone(record);
  }

  // The attempt ledger and review history cannot be committed with one
  // rename. Persist the chosen result before grading so a failed final
  // append cannot be retried as a different action or a different grade.
  async reserveGrade({ heldScanId, ...intent }) {
    return this.#io.enqueue(() => {
      const records = this.#load();
      const held = records.find(entry => entry.heldScanId === heldScanId);
      if (!held) throw new EntityNotFoundError('HeldCardScan', heldScanId);
      if (held.state !== 'held' || held.reviews.some(entry => entry.terminal)) {
        throw new Error('This scan is no longer awaiting review.');
      }
      if (held.pendingReview) {
        requireSameReview(held.pendingReview, intent);
        if (held.pendingReview.targetCardId !== intent.targetCardId || held.pendingReview.scanKey !== intent.scanKey) {
          throw new Error('The held result changed. Verify the recorded answers before retrying.');
        }
        return structuredClone(held.pendingReview);
      }
      held.pendingReview = structuredClone(intent);
      this.#save(records);
      return structuredClone(intent);
    });
  }

  async appendReview({ heldScanId, idempotencyKey, review } = {}) {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
      throw new Error('held scan review requires idempotencyKey');
    }
    return this.#io.enqueue(() => {
      const records = this.#load();
      const index = records.findIndex((entry) => entry.heldScanId === heldScanId);
      if (index < 0) throw new EntityNotFoundError('HeldCardScan', heldScanId);
      const existing = records[index].reviews.find((entry) => (
        entry.idempotencyKey === idempotencyKey || entry.retryKey === idempotencyKey
      ));
      if (existing) {
        requireSameReview(existing, review);
        return { review: structuredClone(existing), duplicate: true };
      }
      if (records[index].state !== 'held') throw new Error('Only a held scan can receive a review.');
      const pending = records[index].pendingReview;
      if (pending) {
        requireSameReview(pending, review);
        if (pending.idempotencyKey !== idempotencyKey || !review.terminal) {
          throw new Error('Retry the original held scan review.');
        }
      }
      if (records[index].reviews.some((entry) => entry.terminal === true)) {
        const error = new Error(`held scan '${heldScanId}' is already resolved`);
        error.code = 'HELD_SCAN_ALREADY_RESOLVED';
        throw error;
      }
      const appended = { ...structuredClone(review), idempotencyKey, at: review.at ?? this.#now() };
      if (pending) delete records[index].pendingReview;
      records[index].reviews.push(appended);
      this.#save(records);
      return { review: structuredClone(appended), duplicate: false };
    });
  }

  #load() {
    return this.#io.load(this.#file);
  }

  #save(records) {
    this.#io.beforeSave(this.#file, records);
    if (this.#io.save(this.#file, records, { noRefs: true, durable: true, preserveMode: true }) === false) {
      throw new Error('Could not save held scan history.');
    }
  }
}

export default YamlHeldCardScanStore;
