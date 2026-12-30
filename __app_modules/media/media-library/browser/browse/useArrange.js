// browse/useArrange.js
// What Arrange reads, with the changes not saved yet made on it (arranging.js).
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { householdResourceLogger } from '../household/useHousehold.js';
import { arrangingOf } from './arranging.js';
import { PAGE_SIZE } from './displaysMemory.js';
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
  return { all, outcome: dataOutcome({ data: told, loading: waiting, error: read.error || gaveUp }), error: read.error, refreshFailed: Boolean(told && read.error), retry };
}

/** The most titles of one display that the server lists. */
export const MOST_TITLES = 1000;

/** One display's settings, with the changes to it not saved yet made on them. `full`: with all its titles. */
export function useDisplaySettings(visit, id, { edits, full }) {
  const first = useApiResource(visit.settingsPath(id), { swr: true, label: 'media-arrange-display', logger: householdResourceLogger });
  const take = full && first.data?.total > PAGE_SIZE ? MOST_TITLES : PAGE_SIZE;
  const more = useApiResource(take > PAGE_SIZE ? visit.settingsPath(id, take) : null, { swr: true, label: 'media-arrange-display', logger: householdResourceLogger });
  const read = take > PAGE_SIZE ? more : first;
  const { gaveUp, retry } = useAskAgain(read);
  const told = [read.data, first.data].find((data) => data && !data.pending) ?? null;
  const settings = useMemo(() => told && edits.reduce((now, edit) => (edit.kind === 'display' && edit.id === id ? edit.apply(now) : now), told), [edits, id, told]);
  const waiting = read.loading || (read.data?.pending === true && !gaveUp);
  // Changes are made on what is shown, so they are saved with the same titles.
  return { settings, take: told === read.data ? take : PAGE_SIZE, outcome: dataOutcome({ data: told, loading: waiting, error: read.error || gaveUp }), error: read.error, refreshFailed: Boolean(told && read.error), retry };
}
