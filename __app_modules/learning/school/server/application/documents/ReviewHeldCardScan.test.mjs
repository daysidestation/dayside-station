import { beforeEach, describe, expect, it, vi } from 'vitest';
import { YamlHeldCardScanStore } from "../../adapters/documents/YamlHeldCardScanStore.mjs";
import { ReviewHeldCardScan } from "./ReviewHeldCardScan.mjs";
import { RecordCardScanOutcome, scanKey } from './RecordCardScanOutcome.mjs';
import { createEvent } from '../../domain/sessions/sessionEvents.mjs';

function harness() {
  const memory = new Map();
  const heldScanStore = new YamlHeldCardScanStore({
    directory: '/docs', now: () => '2026-08-31T12:00:00.000Z',
    io: {
      load: (file) => structuredClone(memory.get(file) ?? null),
      save: (file, value) => memory.set(file, structuredClone(value)),
    },
  });
  const source = {
    cardId: '8684155', recordId: 'math-record', learnerId: 'user_4', documentId: 'math', rev: 'r1',
    rowRange: { start: 1, end: 3 }, rowItems: [
      { row: 1, itemId: 'm1', itemType: 'multiple_choice' },
      { row: 2, itemId: 'm2', itemType: 'multiple_choice' },
      { row: 3, itemId: 'm3', itemType: 'multiple_choice' },
    ],
  };
  const target = {
    cardId: '9427608', recordId: 'scripture-record', learnerId: 'user_4', documentId: 'scripture', rev: 'r1',
    rowRange: { start: 10, end: 12 }, rowItems: [
      { row: 10, itemId: 's1', itemType: 'multiple_choice' },
      { row: 11, itemId: 's2', itemType: 'multiple_choice' },
      { row: 12, itemId: 's3', itemType: 'multiple_choice' },
    ],
  };
  const allocationStore = {
    findByCard: vi.fn(async (cardId) => (cardId === source.cardId ? [source] : [target])),
    quarantineRows: vi.fn(async (args) => ({ quarantineId: `${args.heldScanId}:1-3`, rows: args.rows })),
    clearQuarantine: vi.fn(async (args) => args),
  };
  const resolveCardScan = {
    execute: vi.fn(async ({ testId, answers, identityReview }) => ({
      results: [{
        ...target, cardId: testId, recordId: identityReview.targetRecordId,
        results: Object.entries(answers).map(([row, given]) => ({
          row: Number(row), itemId: `s${row}`, itemType: 'multiple_choice', status: 'correct', given,
        })),
      }],
    })),
  };
  const outcomeRecorder = { execute: vi.fn(async () => ({ recorded: true })) };
  const teacherGate = { assert: vi.fn() };
  const repository = { getPublished: vi.fn(async (id) => ({ title: id === 'math' ? 'Math worksheet' : 'Scripture worksheet' })) };
  const useCase = new ReviewHeldCardScan({
    heldScanStore, allocationStore, repository, resolveCardScan, teacherGate, outcomeRecorder,
    clock: () => new Date('2026-08-31T12:05:00.000Z'), logger: { info: vi.fn() },
  });
  return { useCase, heldScanStore, allocationStore, resolveCardScan, outcomeRecorder, teacherGate, source, target };
}

async function seed(h) {
  const saved = await h.heldScanStore.record({
    fingerprint: 'a'.repeat(64), state: 'held', evidence: {
      reason: 'multiple-delivered-live-answer-sheets', learnerId: 'user_4', rawCardId: '8684155',
      rawRows: [{ row: 1, marks: ['A'] }, { row: 3, marks: ['B', 'C'] }],
      decodedAnswers: { 1: 'A', 3: ['B', 'C'] }, activeCardIds: ['8684155', '9427608'],
      candidateWorksheets: [
        { ...h.source, renderedAt: '2026-08-31T10:00:00.000Z', identiconVersion: 'v1', itemTypes: ['multiple_choice', 'multiple_choice', 'multiple_choice'] },
        { ...h.target, renderedAt: '2026-08-31T11:00:00.000Z', identiconVersion: 'v1', itemTypes: ['multiple_choice', 'multiple_choice', 'multiple_choice'] },
      ],
    },
  });
  return saved.record.heldScanId;
}

describe('ReviewHeldCardScan', () => {
  let h;
  beforeEach(() => { h = harness(); });

  it('replays a failed review append against the same recorded answers without duplicating attempts', async () => {
    const heldScanId = await seed(h);
    const args = {
      heldScanId, action: 'confirm', targetRecordId: h.source.recordId,
      reviewerId: 'parent', idempotencyKey: 'confirm-replay',
    };
    const attempts = [];
    const datastore = {
      readAllAttempts: () => structuredClone(attempts),
      appendAttempt: (_id, attempt) => { attempts.push(attempt); return attempt; },
    };
    h.useCase.bindOutcomeRecorder(new RecordCardScanOutcome({
      datastore, clock: () => new Date('2026-08-31T12:05:00.000Z'), logger: {},
    }));
    vi.spyOn(h.heldScanStore, 'appendReview').mockRejectedValueOnce(new Error('interrupted'));
    await expect(h.useCase.resolve(args)).rejects.toThrow('interrupted');
    expect(attempts).toHaveLength(2);
    const original = structuredClone(attempts);
    await expect(h.useCase.resolve({ ...args, action: 'redo', idempotencyKey: 'other' })).rejects.toThrow();
    const replay = await h.useCase.resolve({ ...args, idempotencyKey: 'fresh-click' });
    expect(replay.review.idempotencyKey).toBe(args.idempotencyKey);
    expect(replay.review.replay.recorded.reason).toBe('duplicate-scan');
    expect(scanKey(replay.review.replay.outcome)).toBe(original[0].provenance.scanKey);
    expect(attempts).toEqual(original);
    expect((await h.useCase.resolve(args)).duplicate).toBe(true);
    expect((await h.useCase.resolve({ ...args, idempotencyKey: 'fresh-click' })).duplicate).toBe(true);
    expect(h.allocationStore.quarantineRows).not.toHaveBeenCalled();
  });

  it('refuses to grade a result returned for a different learner', async () => {
    const heldScanId = await seed(h);
    h.resolveCardScan.execute.mockResolvedValueOnce({
      results: [{ ...h.source, learnerId: 'other', results: [] }],
    });
    await expect(h.useCase.resolve({
      heldScanId, action: 'confirm', targetRecordId: h.source.recordId,
      reviewerId: 'parent', idempotencyKey: 'wrong-owner',
    })).rejects.toThrow();
    expect(h.outcomeRecorder.execute).not.toHaveBeenCalled();
    expect((await h.heldScanStore.listHeld())[0].reviews).toEqual([]);
  });

  it('leaves a failed attempt write retryable and rejects a changed resolution under one key', async () => {
    const heldScanId = await seed(h);
    const args = {
      heldScanId, action: 'confirm', targetRecordId: h.source.recordId,
      reviewerId: 'parent', idempotencyKey: 'retry',
    };
    h.outcomeRecorder.execute.mockResolvedValueOnce({ recorded: false, reason: 'attempt-write-failed' });
    await expect(h.useCase.resolve(args)).rejects.toThrow();
    expect((await h.heldScanStore.listHeld()).length).toBe(1);
    expect((await h.useCase.resolve(args)).review.gradeCreated).toBe(true);
    await expect(h.useCase.resolve({ ...args, action: 'redo' })).rejects.toThrow();
    expect(h.allocationStore.quarantineRows).not.toHaveBeenCalled();
  });

  it('reports the grade created by a retried review once and retains the original attempts', async () => {
    const sessionId = 'held-session';
    h.target.sessionId = sessionId;
    const heldScanId = await seed(h);
    const args = {
      heldScanId, action: 'reassign', targetRecordId: h.target.recordId,
      reviewerId: 'parent', idempotencyKey: 'interrupted-grade',
    };
    const events = [
      { type: 'created', at: '2026-08-31T10:00:00.000Z', sessionId, unitId: 'unit-1', learnerId: h.target.learnerId },
      { type: 'issued', at: '2026-08-31T10:01:00.000Z', sessionId, artifactId: 'art-1' },
    ].map((payload, i) => ({ ...createEvent(payload).event, seq: i + 1 }));
    const attempts = [];
    let interrupted = true;
    h.useCase.bindOutcomeRecorder(new RecordCardScanOutcome({
      datastore: {
        readAllAttempts: () => structuredClone(attempts),
        appendAttempt: (_id, attempt) => { attempts.push(attempt); return attempt; },
      },
      sessions: {
        readEvents: async () => structuredClone(events),
        appendEvent: async (_id, event) => {
          if (interrupted && event.type === 'graded') { interrupted = false; throw new Error('outage'); }
          events.push({ ...event, seq: events.length + 1 });
        },
      },
      clock: () => new Date('2026-08-31T12:05:00.000Z'), logger: {},
    }));
    await expect(h.useCase.resolve(args)).rejects.toThrow('Retry the original held scan review');
    const original = structuredClone(attempts);
    expect(original).toHaveLength(2);
    const retry = await h.useCase.resolve(args);
    expect(retry.review.gradeCreated).toBe(true);
    expect(retry.review.replay.recorded.attemptIds).toEqual(original.map(attempt => attempt.id));
    expect((await h.useCase.resolve(args)).duplicate).toBe(true);
    expect(attempts).toEqual(original);
    expect(events.map(event => event.type)).toEqual(['created', 'issued', 'submitted', 'graded']);
  });

  it('keeps the original decision pending if a section lost its session update', async () => {
    const heldScanId = await seed(h);
    const args = {
      heldScanId, action: 'confirm', targetRecordId: h.source.recordId,
      reviewerId: 'parent', idempotencyKey: 'retry-session',
    };
    h.outcomeRecorder.execute.mockResolvedValueOnce({
      recorded: true, sectionOutcomes: [{ recorded: true }, { recorded: true, session: { reason: 'bridge-failed' } }],
    });
    await expect(h.useCase.resolve(args)).rejects.toThrow();
    expect((await h.heldScanStore.get(heldScanId)).pendingReview).toMatchObject({ idempotencyKey: args.idempotencyKey });
    await expect(h.useCase.resolve({ ...args, action: 'redo' })).rejects.toThrow();
    expect((await h.useCase.resolve(args)).review.terminal).toBe(true);
  });

  it('teacher-gates list/inspect and presents both deterministic identicons and titles', async () => {
    const heldScanId = await seed(h);
    const [item] = await h.useCase.list({ reviewerId: 'parent' });
    expect(h.teacherGate.assert).toHaveBeenCalledWith(expect.objectContaining({ userId: 'parent', action: 'answer-sheet-review.list' }));
    expect(item.evidence.candidateWorksheets).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'Math worksheet', identicon: expect.objectContaining({ size: 5 }) }),
      expect.objectContaining({ title: 'Scripture worksheet', identicon: expect.objectContaining({ size: 5 }) }),
    ]));
    expect((await h.useCase.inspect({ heldScanId, reviewerId: 'parent' })).heldScanId).toBe(heldScanId);
  });

  it('reassigns ordinally without compacting blanks or multiple marks and records full provenance', async () => {
    const heldScanId = await seed(h);
    const result = await h.useCase.resolve({
      heldScanId, action: 'reassign', targetRecordId: h.target.recordId,
      reviewerId: 'parent', idempotencyKey: 'reassign-1',
    });
    expect(h.resolveCardScan.execute).toHaveBeenCalledWith(expect.objectContaining({
      testId: '9427608', answers: { 10: 'A', 12: ['B', 'C'] },
      identityReview: expect.objectContaining({ action: 'reassign', targetRecordId: 'scripture-record' }),
    }));
    expect(h.allocationStore.quarantineRows).toHaveBeenCalledWith(expect.objectContaining({
      cardId: '8684155', rows: { start: 1, end: 3 }, reason: 'manual-wrong-card-reassignment',
    }));
    expect(result.review.provenance).toMatchObject({
      kind: 'manual-wrong-card-reassignment',
      source: { cardId: '8684155', rows: { start: 1, end: 3 } },
      target: { cardId: '9427608', recordId: 'scripture-record' },
      mapping: [
        { fromRow: 1, toRow: 10, marks: ['A'] },
        { fromRow: 2, toRow: 11, marks: null },
        { fromRow: 3, toRow: 12, marks: ['B', 'C'] },
      ],
    });
    expect(h.outcomeRecorder.execute.mock.calls[0][0].card.manualReviewProvenance.kind)
      .toBe('manual-wrong-card-reassignment');
  });

  it('confirms only a worksheet on the scanned card and replays it with review provenance', async () => {
    const heldScanId = await seed(h);
    const args = {
      heldScanId, action: 'confirm', targetRecordId: h.source.recordId,
      reviewerId: 'parent', idempotencyKey: 'confirm-1',
    };
    const first = await h.useCase.resolve(args);
    const duplicate = await h.useCase.resolve(args);
    expect(h.resolveCardScan.execute).toHaveBeenCalledWith(expect.objectContaining({
      testId: '8684155', answers: { 1: 'A', 3: ['B', 'C'] },
    }));
    expect(first.review.provenance.kind).toBe('manual-held-scan-confirmation');
    expect(duplicate.duplicate).toBe(true);
    expect(h.outcomeRecorder.execute).toHaveBeenCalledTimes(1);
    expect(h.allocationStore.quarantineRows).not.toHaveBeenCalled();
  });

  it('redo creates no grade, quarantines the source window, and repeated idempotency keys are no-ops', async () => {
    const heldScanId = await seed(h);
    const args = {
      heldScanId, action: 'redo', reviewerId: 'parent', idempotencyKey: 'redo-1',
    };
    const first = await h.useCase.resolve(args);
    const second = await h.useCase.resolve(args);
    expect(first.review).toMatchObject({ action: 'redo', gradeCreated: false, terminal: true });
    expect(second.duplicate).toBe(true);
    expect(h.resolveCardScan.execute).not.toHaveBeenCalled();
    expect(h.outcomeRecorder.execute).not.toHaveBeenCalled();
    expect(h.allocationStore.quarantineRows).toHaveBeenCalledTimes(1);
  });

  it('serializes competing terminal actions before either can create a second side effect', async () => {
    const heldScanId = await seed(h);
    const [confirm, redo] = await Promise.allSettled([
      h.useCase.resolve({
        heldScanId, action: 'confirm', targetRecordId: h.source.recordId,
        reviewerId: 'parent', idempotencyKey: 'race-confirm',
      }),
      h.useCase.resolve({
        heldScanId, action: 'redo', reviewerId: 'parent', idempotencyKey: 'race-redo',
      }),
    ]);
    expect(confirm.status).toBe('fulfilled');
    expect(redo.status).toBe('rejected');
    expect(redo.reason.code).toBe('HELD_SCAN_ALREADY_RESOLVED');
    expect(h.outcomeRecorder.execute).toHaveBeenCalledTimes(1);
    expect(h.allocationStore.quarantineRows).not.toHaveBeenCalled();
  });

  it('rejects companion-gated reassignment before replay', async () => {
    const heldScanId = await seed(h);
    h.target.rowItems[1].itemType = 'companion_code';
    await expect(h.useCase.resolve({
      heldScanId, action: 'reassign', targetRecordId: h.target.recordId,
      reviewerId: 'parent', idempotencyKey: 'gate-1',
    })).rejects.toThrow(/companion-gated/);
    expect(h.resolveCardScan.execute).not.toHaveBeenCalled();
  });

  it('rejects reassignment when more than one source allocation can own the marked window', async () => {
    const heldScanId = await seed(h);
    const held = await h.heldScanStore.get(heldScanId);
    held.evidence.candidateWorksheets.push({
      ...h.source, recordId: 'ambiguous-source',
      itemTypes: ['multiple_choice', 'multiple_choice', 'multiple_choice'],
    });
    const memoryRecord = await h.heldScanStore.findByFingerprint('a'.repeat(64));
    // The adapter intentionally exposes no arbitrary update. Seed a second
    // held case whose immutable evidence contains the ambiguity instead.
    const ambiguous = await h.heldScanStore.record({
      fingerprint: 'b'.repeat(64), state: 'held', evidence: held.evidence,
    });
    expect(memoryRecord.heldScanId).toBe(heldScanId);

    await expect(h.useCase.resolve({
      heldScanId: ambiguous.record.heldScanId, action: 'reassign', targetRecordId: h.target.recordId,
      reviewerId: 'parent', idempotencyKey: 'ambiguous-source-1',
    })).rejects.toThrow(/not unambiguous/);
    expect(h.resolveCardScan.execute).not.toHaveBeenCalled();
    expect(h.allocationStore.quarantineRows).not.toHaveBeenCalled();
  });

  it('teacher-gates quarantine clearance and passes through only the explicit clearance method', async () => {
    await expect(h.useCase.clearQuarantine({
      cardId: '8684155', quarantineId: 'held:1-3', method: 'verified-erased',
      reviewerId: 'parent',
    })).resolves.toMatchObject({ method: 'verified-erased', reviewerId: 'parent' });
    expect(h.teacherGate.assert).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'parent', action: 'answer-sheet-review.clear-quarantine',
    }));
    expect(h.allocationStore.clearQuarantine).toHaveBeenCalledWith(expect.objectContaining({
      cardId: '8684155', quarantineId: 'held:1-3', method: 'verified-erased', reviewerId: 'parent',
    }));
  });
});
