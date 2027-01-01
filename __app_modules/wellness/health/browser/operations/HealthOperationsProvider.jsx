import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { onResourceSessionChange, resourceSession } from '../../../../../frontend/src/lib/resourceSession.js';
import { foodOperationScope } from "./foodOperationScope.js";
import { createHealthOperations } from './healthOperations.js';
import { createHealthReconciliation } from './healthReconciliation.js';
import { normalizeFoodOperationResult } from './healthOperationResults.js';
import { beginIndependentApiRead, peekApiResource, patchApiResource, onApiResourceRefused, reportApiResourceRefusal } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";
import { healthDayPath, refreshHealthResources } from '../healthResources.js';

const Context = createContext(null);
const EMPTY = { operations: new Map(), revision: 0 };
const subscribeEmpty = () => () => {};
const getEmpty = () => EMPTY;
const alwaysActive = () => true;
const makeUndoScope = (operation, relatedIds = []) => ({
  ids: [...new Set([...(operation.targetIds || []), ...relatedIds].filter(id => id != null).map(String))],
  date: operation.date,
  bucket: operation.bucket,
});

export function HealthOperationsProvider({ userId, children, send = DaysideAPI }) {
  // The keyed owner also disposes requests when the confirmed user changes.
  const generation = useSyncExternalStore(onResourceSessionChange, resourceSession);
  return <Session key={JSON.stringify([userId, generation])} userId={userId} send={send}>{children}</Session>;
}
function Session({ userId, children, send }) {
  const store = useMemo(() => {
    let durableStorage;
    try { durableStorage = globalThis.localStorage; } catch { /* Storage can be disabled for this browser. */ }
    return createHealthOperations({ userId, durableStorage });
  }, [userId]);
  const running = useRef(new Map());
  const continuations = useRef(new Map());
  const reconciliation = useMemo(createHealthReconciliation, [userId]);
  const lease = useRef(null);
  const knownRows = useRef(new Map());
  useEffect(() => onApiResourceRefused(path => {
    const prefix = healthDayPath('');
    if (!path.startsWith(prefix)) return;
    const date = path.slice(prefix.length);
    reconciliation.refuse(date);
    for (const [id, row] of knownRows.current) {
      if (!row.date || row.date === date) knownRows.current.delete(id);
    }
    // Preserve operation receipts for read-only recovery. Their old labels
    // and provisional rows no longer belong in the diary.
    for (const op of store.getSnapshot().operations.values()) {
      if (op.date === date && !op.revoked) store.transition(op.id, { revoked: true });
    }
  }), [reconciliation, store]);
  const undoScopes = useMemo(() => {
    const scopes = new Map();
    for (const operation of store.getSnapshot().operations.values()) {
      if (operation.kind !== 'barcode-commit' || operation.reversed) continue;
      const response = operation.response || {};
      const undoToken = operation.receipt?.undoToken || response.undoToken;
      if (!undoToken) continue;
      const relatedIds = [
        operation.receipt?.entryId,
        ...(response.entryIds || []),
        ...(response.affectedIds || []),
      ];
      scopes.set(undoToken, makeUndoScope(operation, relatedIds));
    }
    return scopes;
  }, [store]);
  const logger = useMemo(() => createAppLogger("health").child("food-operations"), []);
  useEffect(() => {
    const generation = resourceSession();
    let live = true;
    const token = { get active() { return live && resourceSession() === generation; } };
    lease.current = token;
    return () => {
      live = false;
      // StrictMode can replay an effect; disposal belongs to the departed session.
      queueMicrotask(() => { if (lease.current === token) { store.dispose(); reconciliation.dispose(); continuations.current.clear(); } });
    };
  }, [store, reconciliation]);
  const value = useMemo(() => {
    // A conflict rebase and a cross-day move also read the dated log outside SWR.
    const readDay = async (date, apply = fresh => fresh) => {
      const owner = lease.current;
      const path = healthDayPath(date);
      const readToken = reconciliation.beginRead();
      const read = beginIndependentApiRead(path);
      try {
        const fresh = await send(path);
        if (!owner?.active || store.disposed) return;
        if (!read.current()) throw new Error('Saved changes need a fresh read. Retry refresh.');
        if (fresh?.ok === false) throw Object.assign(new Error('Refresh failed'), { status: fresh.status, body: fresh });
        // Validate and publish in this turn, before another read can start.
        return apply(fresh, readToken, path);
      } catch (error) {
        if (!owner?.active || store.disposed) return;
        if (read.current()) reportApiResourceRefusal(path, error);
        throw error;
      } finally {
        read.release();
      }
    };
    const accept = async (response, op, owner) => {
      if (!op.date || !op.request.path.startsWith('api/v1/health/')) return;
      let result = normalizeFoodOperationResult(op, response);
      if (response.undoToken) undoScopes.set(response.undoToken, makeUndoScope(op, [...result.resultIds, ...(response.affectedIds || [])]));
      if (result.outcome !== 'committed') return;
      reconciliation.acknowledge(op, result);
      if (result.readRequired) {
        store.transition(op.id, { phase: 'reconciling', response });
        // A failed refresh retries THIS read, never a write already acknowledged.
        const dates = result.affectedDates.length ? result.affectedDates : [op.date];
        const rows = [];
        for (const date of dates) {
          await readDay(date, (fresh, readToken, path) => {
            const current = fresh.items || fresh.data || [];
            if (Object.entries(result.versions).some(([id, version]) => {
              const row = current.find(row => String(row.uuid ?? row.id) === String(id));
              return row?.date === date && (row.version ?? 0) < version;
            })) throw new Error('Saved changes are still refreshing. Retry refresh.');
            const projected = reconciliation.reconcile({ date, rows: current, budget: fresh.budget, readToken });
            const snapshot = { ...fresh, items: projected.rows, budget: projected.budget };
            patchApiResource(path, () => snapshot, { create: true });
            rows.push(...current);
          });
          if (!owner?.active || store.disposed) return;
        }
        result = { ...result, rows, removedIds: (op.targetIds || []).filter(id => !rows.some(row => String(row.uuid ?? row.id) === id)) };
        reconciliation.acknowledge(op, result);
      }
      store.transition(op.id, { normalizedResult: result });
    };
    const execute = (id, onResult) => {
      if (onResult) continuations.current.set(id, onResult);
      if (running.current.has(id)) return running.current.get(id);
      const op = store.getSnapshot().operations.get(id);
      if (!op || store.disposed || (op.kind === 'barcode-commit' && op.phase === 'succeeded')) return Promise.resolve(op?.response);
      const owner = lease.current;
      const submittedEpoch = op.submittedEpoch ?? reconciliation.beginRead();
      const submitted = { ...op, submittedEpoch };
      store.transition(id, { phase: 'pending', error: null, submittedEpoch });
      logger.info('operation.pending', { operationId: id, kind: op.kind, affected: op.targetIds.length });
      const timeout = op.kind === 'barcode-commit' && !op.response ? new AbortController() : null;
      const timer = timeout && setTimeout(() => timeout.abort(), 15000);
      const request = op.response ? Promise.resolve(op.response) : timeout
        ? send(op.request.path, structuredClone(op.request.body), op.request.method, { signal: timeout.signal })
        : send(op.request.path, structuredClone(op.request.body), op.request.method);
      const promise = Promise.resolve(request).then(async response => {
        if (!owner?.active || store.disposed) return;
        if (op.kind === 'barcode-commit' && !(response?.committed === true && response.entryIds?.length === 1 && response.undoToken)) {
          throw new Error('Could not confirm this barcode log. Retry to check its result.');
        }
        if (op.kind === 'barcode-commit') store.transition(id, { response });
        await accept(response, submitted, owner);
        if (!owner?.active || store.disposed) return;
        const continuation = continuations.current.get(id);
        if (continuation && !reconciliation.revoked(op.date, submittedEpoch)) {
          store.transition(id, { response }); // resume application from this exact proposal
          await continuation(response, op);
        }
        if (owner.active) {
          const outcome = normalizeFoodOperationResult(op, response).outcome;
          store.transition(id, ['committed', 'proposal'].includes(outcome) ? { phase: 'succeeded', response } : {
            phase: outcome, response, error: response.message || response.responseText || 'No food was logged. Review the submitted sentence and try a new entry.',
          });
        }
        if (owner.active && normalizeFoodOperationResult(op, response).outcome === "committed") refreshHealthResources();
        logger.info("operation.finished", { operationId: id, kind: op.kind, affected: op.targetIds.length, elapsedMs: Date.now() - op.startedAt });
        continuations.current.delete(id);
        return response;
      }).catch(error => {
        if (owner?.active && !store.disposed) store.transition(id, { phase: error.status === 409 ? 'conflict' : 'error', error: error.message });
        throw error;
      }).finally(() => { clearTimeout(timer); running.current.delete(id); });
      running.current.set(id, promise);
      return promise;
    };
    const submitSentence = ({ text, date, bucket, clarification, onResult }) => {
      const id = crypto.randomUUID();
      const day = peekApiResource(healthDayPath(date));
      const expectedVersions = Object.fromEntries((day?.items || []).map(row => [String(row.uuid ?? row.id), row.version ?? 1]));
      const body = { type: 'text', content: text, operationId: id, ...(clarification ? { clarification } : {}), ...(date ? { date } : {}), ...(bucket ? { bucket } : {}), ...(day?.items ? { expectedVersions } : {}) };
      const targetIds = clarification ? foodOperationScope({ action: 'edit', rows: [...knownRows.current.values()], selectedIds: [clarification] }) : [];
      if (!store.begin({ id, kind: 'sentence', date, bucket, targetIds, request: { path: 'api/v1/health/nutrition/input', method: 'POST', body } }).ok) return null;
      execute(id, onResult).catch(() => {});
      return id;
    };
    return { store, reconciliation, readDay, knownRows: knownRows.current, undoScopes, execute, submitSentence, retry: execute, isActive: () => Boolean(lease.current?.active) && !store.disposed };
  }, [store, send, reconciliation, logger]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Check the submitting session before applying an async result to Health. */
export function useHealthSessionGuard() {
  return useContext(Context)?.isActive ?? alwaysActive;
}

export function useHealthOperations() {
  const context = useContext(Context);
  const snapshot = useSyncExternalStore(context?.store.subscribe || subscribeEmpty, context?.store.getSnapshot || getEmpty);
  return context ? { ...context, snapshot } : null;
}
