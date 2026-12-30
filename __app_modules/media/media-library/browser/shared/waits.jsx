// Every wait of the Library ends in something known, in nothing, or in a failure that can be
// asked again. A read that never answers is a failure once its time is up; an answer that
// comes later still takes its place.
import React, { useReducer } from 'react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { READ_WAIT_MS, useOverdue } from '../fleet/useConnection.js';

/**
 * `outcome` with an end to its loading, and the `retry` that starts the time again.
 * `of` names what is read, where one component reads one thing after another.
 */
export function useEnded(outcome, reload, { of = '', limit = READ_WAIT_MS } = {}) {
  const [attempt, next] = useReducer((n) => n + 1, 0);
  const overdue = useOverdue(outcome === 'loading', `${attempt} ${of}`, limit);
  const retry = () => { next(); return reload?.(); };
  return { outcome: overdue ? 'failed' : outcome, retry };
}

/** A DataSlot whose wait ends. */
export function WaitSlot({ outcome, onRetry, of, limit, ...props }) {
  const ended = useEnded(outcome, onRetry, { of, limit });
  return <DataSlot {...props} outcome={ended.outcome} onRetry={ended.retry} />;
}

/**
 * The answer of `promise`, or a failure when it takes longer than `limit`. What must also happen for
 * an answer that comes later belongs in `promise` itself.
 */
export function inTime(promise, limit = READ_WAIT_MS) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('No answer in time')), limit); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
