import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

// Bound to the frozen activity and the newly authorized endpoint. Only an
// explicit cancellation proves absence. A miss or malformed reply is unknown.
export function resultReceipts(provider, snapshot, actors, current) {
  return {
    async lookup(idempotencyKey) {
      const receipt = provider?.reconcile
        ? await provider.reconcile(idempotencyKey, snapshot, actors, current)
        : await provider?.lookup?.(idempotencyKey);
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return null;
      if ('cancelled' in receipt) return receipt.cancelled === true && Object.keys(receipt).length === 1 ? receipt : null;
      if (receipt.status !== undefined && receipt.status !== 'accepted') return null;
      if (receipt.idempotencyKey !== undefined && receipt.idempotencyKey !== idempotencyKey) return null;
      const refs = [receipt.resumeRef, receipt.attemptId, receipt.receiptId].filter(ref => ref !== undefined);
      if (!refs.length || refs.some(ref => typeof ref !== 'string' || !ref.trim())) return null;
      if (receipt.revision !== undefined && (!Number.isSafeInteger(receipt.revision)
          || receipt.revision < (snapshot.providerRevision ?? 0))) return null;
      return receipt;
    },
  };
}

// A missing acknowledgement cannot monopolize a session's command queue.
// Never retry the underlying operation here.
export async function awaitReceipt(schedule, operation) {
  let cancel;
  const deadline = new Promise((_, reject) => {
    cancel = schedule(() => reject(new ApplicationError('Activity receipt unavailable', { code: 'receipt_timeout' })), 10_000);
  });
  try { return await Promise.race([operation, deadline]); }
  finally { cancel(); }
}
