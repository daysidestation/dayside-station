// browse/DisplaysProvider.jsx
// On display for the whole Library: whether the menu has the entry, and whose
// answers are read (displaysMemory.js). The entry is there while something is
// on display for this person, and for who may arrange it: they put the first thing there. It holds its place from the first paint when it
// was there last time, so the menu does not move when the answer comes.
import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { getUser, subscribeToken } from '@/lib/auth.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { useVisibleRefresh } from '../../../../../frontend/src/lib/hooks/useVisibleRefresh.js';
import { answersAreFor } from '../household/personsAnswers.js';
import { householdResourceLogger } from '../household/useHousehold.js';
import { clockFor } from '../shared/refusal.js';
import { enterArranging } from './arranging.js';
import { answersKey, displaysVisit } from './displaysMemory.js';
import { isNotServed } from './useDisplays.js';
import { useAskAgain } from './useAskAgain.js';

const REFRESH_MS = 30 * 60 * 1000;

/**
 * `{shown, visit, mayArrange, mayArrangeMine}`: is there an entry, what is remembered for whom, and whether they may arrange the
 * household's and their own: null while that is asked, undefined when it could not be.
 */
export const DisplaysContext = createContext(null);
const NO_VISIT = Object.freeze({ shown: false, visit: displaysVisit('') });
export const useDisplaysVisit = () => useContext(DisplaysContext) ?? NO_VISIT;

/** Who the server says is signed in. `change` counts the sign-ins and sign-outs of this visit. */
function usePerson() {
  const said = useContext(PublicAuthContext)?.owner;
  // While the sign-in is being read again nobody is named: it is still the same person until the answer.
  const [owner, setOwner] = useState(said);
  if (said !== undefined && said !== owner) setOwner(said);
  const [change, setChange] = useState(0);
  useEffect(() => subscribeToken(() => setChange((n) => n + 1)), []);
  return { person: JSON.stringify([said ?? owner ?? null, getUser()?.sub ?? null]), change };
}

function DisplaysOf({ person, answers, children }) {
  const visit = useMemo(() => displaysVisit(person, answers), [person, answers]);
  useEffect(() => enterArranging(visit), [visit]);
  // As they were when this person came. The tab is the one the menu would open: its answer is then there already.
  const [start, setStart] = useState(() => ({ visit, expected: visit.on(), tab: visit.tab() }));
  if (start.visit !== visit) setStart({ visit, expected: visit.on(), tab: visit.tab() });
  const { expected, tab } = start;
  const read = useApiResource(visit.tabPath(tab), { swr: true, label: 'media-displays', logger: householdResourceLogger });
  useAskAgain(read);
  useVisibleRefresh({ ...clockFor(read.error, REFRESH_MS), reload: read.poll });
  const { data } = read;
  // A server without On display (one put back to an older version) has nothing on display.
  const none = isNotServed(read.error);
  const known = none ? false : data && (data.tabs?.length > 0 || !data.pending) ? data.tabs?.length > 0 || data.mayArrange === true || data.mayArrangeMine === true : null;
  const said = (may) => (none ? false : data ? may === true : read.error ? undefined : null);
  const [mayArrange, mayArrangeMine] = [said(data?.mayArrange), said(data?.mayArrangeMine)];
  useEffect(() => { if (known !== null) visit.keepOn(known); }, [known, visit]);
  useEffect(() => { if (typeof mayArrange === 'boolean') visit.keepMayArrange(mayArrange); }, [mayArrange, visit]);
  useEffect(() => { if (typeof mayArrangeMine === 'boolean') visit.keepMayArrangeMine(mayArrangeMine); }, [mayArrangeMine, visit]);
  const shown = known ?? expected;
  const value = useMemo(() => ({ shown, visit, mayArrange, mayArrangeMine }), [shown, visit, mayArrange, mayArrangeMine]);
  return <DisplaysContext.Provider value={value}>{children}</DisplaysContext.Provider>;
}

export function DisplaysProvider({ children }) {
  const { person, change } = usePerson();
  // Before the pages first read, then before anything is painted for the next person.
  useState(() => answersAreFor(person));
  useLayoutEffect(() => { answersAreFor(person); }, [person]);
  return <DisplaysOf person={person} answers={answersKey(`${person}|${change}`)}>{children}</DisplaysOf>;
}

export default DisplaysProvider;
