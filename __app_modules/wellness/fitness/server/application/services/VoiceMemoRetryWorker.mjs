import {
  ARTIFACT_STATES, isDue, isLeaseStale, retentionDecision,
  ATTEMPT_LEASE_MS, RAW_AUDIO_RETENTION_MS, RECORD_RETENTION_MS,
} from "../../domain/services/voiceMemoArtifactLifecycle.mjs";

/**
 * VoiceMemoRetryWorker — turns a stored capture back into a memo after the
 * provider recovers, and makes sure nobody's voice outlives its retention.
 *
 * Retention runs synchronously across households before provider work,
 * including when a prior tick is still waiting for a provider.
 * Retry batches never overlap: a slow provider must not stack workers on top
 * of each other, all racing for the same leases. The lease in the store is the second
 * line of defence for the multi-process case.
 */
export class VoiceMemoRetryWorker {
  #artifacts;
  #memos;
  #clock;
  #logger;
  #leaseMs;
  #policy;
  #batchSize;
  #ticking = false;

  constructor({ artifacts, memos, clock = { now: () => Date.now() }, logger = console,
    leaseMs = ATTEMPT_LEASE_MS, batchSize = 5,
    rawAudioRetentionMs = RAW_AUDIO_RETENTION_MS, recordRetentionMs = RECORD_RETENTION_MS } = {}) {
    this.#artifacts = artifacts;
    this.#memos = memos;
    this.#clock = clock;
    this.#logger = logger;
    this.#leaseMs = leaseMs;
    this.#batchSize = batchSize;
    this.#policy = { rawAudioRetentionMs, recordRetentionMs };

    this.#cleanup();
  }

  get enabled() { return Boolean(this.#artifacts); }

  #guard(operation, ref = null) {
    try {
      return operation();
    } catch (error) {
      this.#logger.error?.('fitness.voice_memo.worker.cleanup_failed', { ref, code: error?.code });
      return null;
    }
  }

  #cleanup(stats = null) {
    const households = this.#guard(() => this.#artifacts?.householdIds?.()) ?? [];
    for (const householdId of households) {
      const records = this.#guard(() => this.#artifacts.list(householdId));
      if (!records) continue;
      for (const record of records) {
        const ref = record?.ref;
        const discarded = this.#guard(() => this.#memos?.applyMemoDecision?.(householdId, record), ref);
        if (discarded && !stats) continue;
        this.#guard(() => {
          // Discarding rewrites the record, so retention must judge the current one.
          // The session keeps the decision after the record itself ages out.
          const current = discarded ? this.#artifacts.get(householdId, ref) : record;
          if (!current) return;
          if (stats) this.#retain(householdId, current, stats);
          else if (record.audioPurgedAt == null && record.reviewUntil != null && record.reviewUntil <= this.#clock.now()) {
            this.#artifacts.purgeAudio(householdId, ref, this.#clock.now());
          }
        }, ref);
      }
      if (!stats) continue;
      const orphans = this.#guard(() => this.#artifacts.listOrphanAudio(householdId)) ?? [];
      for (const orphan of orphans) {
        this.#guard(() => {
          this.#artifacts.deleteRecord(householdId, orphan.ref);
          this.#logger.warn?.('fitness.voice_memo.artifact.orphan_removed', { ref: orphan.ref });
          stats.orphansRemoved += 1;
        }, orphan.ref);
      }
    }
    return households;
  }

  /**
   * Run one sweep across every household.
   * @returns {Promise<Object>} per-tick counters, also emitted as telemetry
   */
  async tick() {
    if (!this.enabled) return null;
    const stats = {
      reclaimed: 0, attempted: 0, transcribed: 0, failed: 0,
      expired: 0, purged: 0, deleted: 0, orphansRemoved: 0,
    };
    const households = this.#cleanup(stats);
    if (this.#ticking || !this.#memos?.available) return stats;
    this.#ticking = true;
    try {
      for (const householdId of households) {
        try {
          await this.#sweepHousehold(householdId, stats);
        } catch (error) {
          this.#logger.error?.('fitness.voice_memo.worker.tick_failed', { code: error?.code });
        }
      }
      if (Object.values(stats).some((n) => n > 0)) {
        this.#logger.info?.('fitness.voice_memo.worker.tick', stats);
      }
      return stats;
    } finally {
      this.#ticking = false;
    }
  }

  async #sweepHousehold(householdId, stats) {
    const now = this.#clock.now();
    const records = this.#artifacts.list(householdId);

    // 1. Crash recovery. A `processing` record whose lease has gone stale is
    //    not being worked on by anyone — without this it would sit there
    //    forever and the recording would be as lost as before the store.
    for (const record of records) {
      this.#guard(() => {
        if (!isLeaseStale(record, now, this.#leaseMs)) return;
        this.#artifacts.update(householdId, record.ref, {
          state: ARTIFACT_STATES.RETRYABLE, attemptStartedAt: null, nextAttemptAt: now, updatedAt: now,
        });
        this.#logger.warn?.('fitness.voice_memo.artifact.lease_reclaimed', {
          ref: record.ref, attempts: record.attempts ?? 0,
          heldForMs: now - (record.attemptStartedAt ?? now),
        });
        stats.reclaimed += 1;
      }, record?.ref);
    }

    // 2. Due work. Bounded per tick so a backlog drains steadily instead of
    //    firing a hundred provider requests the moment credit is restored.
    const due = this.#artifacts.list(householdId)
      .filter((record) => isDue(record, now))
      .sort((a, b) => (a.nextAttemptAt ?? a.capturedAt ?? 0) - (b.nextAttemptAt ?? b.capturedAt ?? 0))
      .slice(0, this.#batchSize);

    for (const record of due) {
      stats.attempted += 1;
      try {
        const result = await this.#memos.runAttempt(householdId, record.ref, { trigger: 'retry' });
        if (result?.kind === 'transcribed') stats.transcribed += 1;
        else if (result?.kind === 'transcription_failed') stats.failed += 1;
      } catch (error) {
        this.#logger.error?.('fitness.voice_memo.worker.attempt_failed', { ref: record.ref, code: error?.code });
        stats.failed += 1;
      }
    }
  }

  #retain(householdId, record, stats) {
    switch (retentionDecision(record, this.#clock.now(), this.#policy)) {
      case 'purge_audio': {
        const removed = this.#artifacts.purgeAudio(householdId, record.ref, this.#clock.now());
        if (removed) {
          this.#logger.info?.('fitness.voice_memo.artifact.audio_purged', {
            ref: record.ref, reason: `retention:${record.state}`, removed,
          });
          stats.purged += 1;
        }
        break;
      }
      case 'expire': {
        const now2 = this.#clock.now();
        this.#artifacts.purgeAudio(householdId, record.ref, now2);
        this.#artifacts.update(householdId, record.ref, {
          state: ARTIFACT_STATES.EXPIRED, attemptStartedAt: null, nextAttemptAt: null, updatedAt: now2,
        });
        // Error, not warn: a recording aged out without ever becoming a memo
        // is the exact outcome this system exists to prevent, and it should
        // be findable in the log store without knowing to look for it.
        this.#logger.error?.('fitness.voice_memo.artifact.expired', {
          ref: record.ref, sessionId: record.sessionId || null, attempts: record.attempts ?? 0,
          ageMs: now2 - (record.capturedAt ?? now2),
          lastClassification: record.lastFailure?.classification || null,
        });
        stats.expired += 1;
        break;
      }
      case 'delete_record': {
        this.#artifacts.deleteRecord(householdId, record.ref);
        this.#logger.info?.('fitness.voice_memo.artifact.record_deleted', {
          ref: record.ref, state: record.state,
        });
        stats.deleted += 1;
        break;
      }
      default:
        break;
    }
  }
}

export default VoiceMemoRetryWorker;
