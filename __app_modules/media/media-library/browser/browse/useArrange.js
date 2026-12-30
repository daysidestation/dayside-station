// browse/useArrange.js
// What Arrange reads, with the changes not saved yet made on it (arranging.js).
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { peekApiResource, useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { householdResourceLogger } from '../household/useHousehold.js';
import { arrangingOf } from './arranging.js';
import { useDisplaysVisit } from './DisplaysProvider.jsx';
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
 * What a read has. The answer to a save is kept (`Arranging`) before the page hears that the change is made, and
 * the read says it only a moment later: without this the page would draw what was before the change once more.
 */
const newestOf = (path, read) => (read.data && peekApiResource(path)) ?? read.data;

/**
 * Every tab and display, as they shall be. While some displays are not read yet the list is
 * there without their numbers; a caller it cannot be checked for is told nothing, and waits.
 */
export function useArrangement(visit, edits, { wanted = true } = {}) {
  const read = useApiResource(wanted ? visit.arrangePath : null, { swr: true, label: 'media-arrange', logger: householdResourceLogger });
  const { gaveUp, retry } = useAskAgain(read);
  const newest = newestOf(visit.arrangePath, read);
  const told = newest && (newest.revision || newest.tabs?.length) ? newest : null;
  const all = useMemo(() => told && edits.reduce((now, edit) => (edit.kind === 'display' ? edit.over?.(now) : edit.apply(now)) ?? now, told), [told, edits]);
  const waiting = read.loading || (read.data?.pending === true && !gaveUp);
  return { all, outcome: dataOutcome({ data: told, loading: waiting, error: read.error || gaveUp }), error: read.error, refreshFailed: Boolean(told && read.error), retry };
}

/** Which of the two this person may arrange, `{house, mine}`: as remembered until the server has said. */
export function useMayArrange() {
  const { visit, mayArrange, mayArrangeMine } = useDisplaysVisit();
  return { house: mayArrange ?? visit.mayArrange(), mine: mayArrangeMine ?? visit.mayArrangeMine() };
}

/**
 * How two reads stand as one, each null where it is not asked for. They come together, so nothing moves when the
 * second does; when only one cannot be read, the other is still there to arrange, and `lacking` says which it is.
 */
export function joined(house, mine) {
  const sides = [house, mine].filter(Boolean);
  const is = (outcome) => sides.some((side) => side.outcome === outcome);
  const outcome = is('loading') ? 'loading' : is('loaded') ? 'loaded' : 'failed';
  const failed = [['house', house], ['mine', mine]].find(([, side]) => side?.outcome === 'failed');
  // A person's own list has the household's tabs in it: the server says when it could not read those.
  const lacking = outcome === 'loaded' ? failed?.[0] ?? mine?.all?.unread?.[0] ?? null : null;
  return {
    outcome, lacking, error: (failed?.[1] ?? sides.find((side) => side.error))?.error ?? null,
    refreshFailed: Boolean(lacking) || sides.some((side) => side.refreshFailed),
    retry: () => { for (const side of sides) side.retry(); },
  };
}

/** One of the two, with its changes under way; null when it is not `wanted`. */
function useSide(visit, wanted) {
  const { edits, problem, run } = useArranging(visit);
  const read = useArrangement(visit, edits, { wanted });
  return wanted ? { visit, edits, problem, run, ...read } : null;
}

/** The household's tabs, each with this person's own displays behind the household's; then their own tabs. */
function together(house, mine) {
  if (!house && !mine) return null;
  const own = (mine?.displays ?? []).map((display) => ({ ...display, mine: true }));
  const on = new Map((mine?.tabs ?? []).map((tab) => [tab.id, tab.displays]));
  const placed = new Set([...on.values()].flat());
  return {
    date: (house ?? mine).date, displays: [...(house?.displays ?? []), ...own],
    tabs: house ? [...house.tabs.map((tab) => ({ ...tab, displays: [...tab.displays, ...(on.get(tab.id) ?? [])] })), ...(mine?.tabs ?? []).filter((tab) => tab.mine)] : mine.tabs,
    nowhere: own.filter(({ id }) => !placed.has(id)),
  };
}

/** All that Arrange shows: `{house, mine}`, each with its own list and changes, and `all`, the two as one page. */
export function useArrangeSides(visit) {
  const may = useMayArrange();
  // Nothing is known and nothing remembered: the read itself says what is wrong.
  const house = useSide(visit, may.house || !may.mine);
  const mine = useSide(visit.mine, may.mine);
  const [a, b] = [house?.all ?? null, mine?.all ?? null];
  const all = useMemo(() => together(a, b), [a, b]);
  return { house, mine, all, ...joined(house, mine) };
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
  const newest = newestOf(visit.settingsPath(id, take), read);
  const told = [newest, newestOf(visit.settingsPath(id), first)].find((data) => data && !data.pending) ?? null;
  const settings = useMemo(() => told && edits.reduce((now, edit) => (edit.kind === 'display' && edit.id === id ? edit.apply(now) : now), told), [edits, id, told]);
  const waiting = read.loading || (read.data?.pending === true && !gaveUp);
  // Changes are made on what is shown, so they are saved with the same titles.
  return { settings, take: told === newest ? take : PAGE_SIZE, outcome: dataOutcome({ data: told, loading: waiting, error: read.error || gaveUp }), error: read.error, refreshFailed: Boolean(told && read.error), retry };
}
