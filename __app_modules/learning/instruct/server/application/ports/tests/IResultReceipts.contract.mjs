import { expect } from 'vitest';

export const receiptContract = {
  async 'checks only the given idempotency key and returns the same result on a repeat'(make) {
    const saved = { status: 'accepted', receiptId: 'one', attemptId: 'attempt', revision: 4 };
    const receipts = make(saved);
    expect(await receipts.lookup('run:other')).toBeNull();
    expect(await receipts.lookup('run:save')).toEqual(saved);
    expect(await receipts.lookup('run:save')).toEqual(saved);
  },
  async 'distinguishes definitive cancellation from missing, stale and ambiguous replies'(make) {
    expect(await make({ cancelled: true }).lookup('run:save')).toEqual({ cancelled: true });
    for (const reply of [undefined, null, {}, { status: 'unknown' }, { status: 'accepted' }, { attemptId: 5 },
      { status: 'denied', resumeRef: 'a' }, { cancelled: true, receiptId: 'one' },
      { cancelled: 'true', receiptId: 'one' }, { cancelled: 1, resumeRef: 'a' }, { cancelled: false, resumeRef: 'a' },
      { revision: 2, resumeRef: 'a' }, { attemptId: 'a', idempotencyKey: 'run:other' }]) {
      expect(await make(reply).lookup('run:save')).toBeNull();
    }
  },
};
