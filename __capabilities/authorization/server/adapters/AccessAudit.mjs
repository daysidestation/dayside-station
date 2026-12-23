import { randomUUID } from 'node:crypto';

const fields = ['requestId', 'realActor', 'effectiveActor', 'approver', 'householdId', 'action', 'reason', 'effect',
  'subjectKind', 'subjectId', 'reviewedAction', 'membershipRevision', 'policyRevision', 'expiresAt', 'approverRevision', 'requesterRevision',
  // Set by test runs in a synthetic installation only.
  'runId', 'capability', 'operation'];

// Synchronous persistence keeps the final freshness check and the effect in one turn.
export function createAccessAudit(append, clock = Date.now) {
  return event => {
    const record = { receipt: randomUUID(), at: clock() };
    for (const key of fields) {
      const value = event[key];
      if (Number.isSafeInteger(value) || (typeof value === 'string' && /^[\w.-]{1,128}$/.test(value))) {
        record[key] = value;
      }
    }
    const saved = append(record);
    if (saved !== true && !(Number.isInteger(saved) && saved > 0)) throw Error('Audit unavailable');
    return record.receipt;
  };
}
