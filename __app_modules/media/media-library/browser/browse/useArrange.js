// browse/useArrange.js
// What Arrange reads, with the changes not saved yet made on it (arranging.js).
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { householdResourceLogger } from '../household/useHousehold.js';
import { arrangingOf } from './arranging.js';
import { useAskAgain } from './useAskAgain.js';

/** The changes under way: `{edits, problem, done, run, undo, retry, drop, dismiss}`. */
export function useArranging(visit) {
  const arranging = arrangingOf(visit);
  const state = useSyncExternalStore(arranging.subscribe, arranging.snapshot);
  const { run, undo, retry, drop, dismiss } = arranging;
  return { ...state, run, undo, retry, drop, dismiss };
}

/** The browser asks before a change that is not saved is lost with the page. */
export function useUnsavedWarning(unsaved) {
  useEffect(() => {
    if (!unsaved) return undefined;
    const ask = (event) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [unsaved]);
}

/**
 * Every tab and display, as they shall be. While some displays are not read yet the list is
 * there without their numbers; a caller it cannot be checked for is told nothing, and waits.
 */
export function useArrangement(visit, edits) {
  const read = useApiResource(visit.arrangePath, { swr: true, label: 'media-arrange', logger: householdResourceLogger });
  const { gaveUp, retry } = useAskAgain(read);
  const told = read.data && (read.data.revision || read.data.tabs?.length) ? read.data : null;
  const all = useMemo(() => told && edits.reduce((now, edit) => (edit.kind === 'display' ? edit.over?.(now) : edit.apply(now)) ?? now, told), [told, edits]);
  const waiting = read.loading || (read.data?.pending === true && !gaveUp);
  return { all, outcome: dataOutcome({ data: told, loading: waiting, error: read.error || gaveUp }), refreshFailed: Boolean(told && read.error), retry };
}
