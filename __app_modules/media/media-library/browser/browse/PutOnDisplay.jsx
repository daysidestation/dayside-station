// browse/PutOnDisplay.jsx
// "Put on display" from any title's menu: the displays there are, a tick on those it stands on,
// and a new one. The one sheet and its notices are the shell's; menus only ask for them.
import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { IconCheck } from '@tabler/icons-react';
import { ReadSlot } from '../shared/ReadSlot.jsx';
import { Sheet } from '@/lib/ui/Sheet.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { patchApiResource, useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { householdResourceLogger } from '../household/useHousehold.js';
import { isShowItem } from '../search/showOn.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { ChoiceField } from './ArrangeFields.jsx';
import { ArrangeNotices } from './ArrangeNotices.jsx';
import { NewName, factsAndWhose, useForWhom } from './ArrangeTabs.jsx';
import { isUnnamed, leaveOut, makeDisplay, putTitle } from './arrangeEdits.js';
import { canFaceOut, titleOf } from './displayLines.js';
import { useDisplaysVisit } from './DisplaysProvider.jsx';
import { DISPLAYS_OF, FOR_WHOM } from './displaysMemory.js';
import { joined, useArranging, useMayArrange } from './useArrange.js';
import { useAskAgain } from './useAskAgain.js';
import './Arrange.scss';

const PutContext = createContext(null);
const NOBODY = Object.freeze({ offers: () => false, open: () => {} });
/** `offers(item)`: whether its menu has the entry; `open(item)`: asks where to put it. */
export const usePutOnDisplay = () => useContext(PutContext) ?? NOBODY;

export function PutOnDisplayProvider({ children }) {
  const { mayArrange, mayArrangeMine } = useDisplaysVisit();
  const may = mayArrange === true || mayArrangeMine === true;
  const [item, setItem] = useState(null);
  const offers = useCallback((each) => may && canFaceOut(each) && !isShowItem(each), [may]);
  const value = useMemo(() => ({ offers, open: setItem, item }), [offers, item]);
  return <PutContext.Provider value={value}>{children}</PutContext.Provider>;
}

const Wait = () => (
  <ul className="arrange-found arrange-put" aria-hidden="true">
    {Array.from({ length: 4 }, (_, i) => <li key={i}><span className="arrange-display__words"><SkeletonText width="14ch" /><SkeletonText width="8ch" /></span></li>)}
  </ul>
);

/** The displays of one of the two (useArrange.js), each with whether it holds the title; null when it is not `wanted`. */
function useHolding(visit, title, wanted) {
  const { edits, run } = useArranging(visit);
  const read = useApiResource(wanted ? visit.holdingPath(title.id) : null, { swr: true, label: 'media-put-on-display', logger: householdResourceLogger });
  const { gaveUp, retry } = useAskAgain(read);
  const all = read.data?.revision && !read.data.pending ? read.data : null;
  // What is chosen here is changed from what is shown here, not from what Arrange once read. An answer kept from
  // before may be older than the last save: only one read since this opened counts.
  const now = !read.revalidating && !read.error && all;
  // Before it can be tapped: a tap made from the older list would be refused.
  useLayoutEffect(() => { if (now && !edits.length) patchApiResource(visit.arrangePath, () => now, { create: true }); }, [now, edits.length, visit]);
  const holds = (display) => edits.findLast((edit) => edit.id === display.id && edit.title === title.id)?.holds ?? display.holds;
  return wanted ? {
    all, run, holds, error: read.error, retry,
    outcome: dataOutcome({ data: all, loading: read.loading || !gaveUp && read.data?.pending === true, error: read.error || gaveUp }),
  } : null;
}

function Displays({ visit, title, onDone }) {
  const may = useMayArrange();
  const house = useHolding(visit, title, may.house || !may.mine);
  const mine = useHolding(visit.mine, title, may.mine);
  const { outcome, lacking, error, refreshFailed, retry } = joined(house, mine);
  const sides = { house: house?.all && house, mine: mine?.all && mine };
  const kinds = Object.keys(FOR_WHOM).filter((each) => sides[each]);
  const { kind, field } = useForWhom(kinds);
  const [tab, setTab] = useState(null);
  const tabs = sides[kind]?.all.tabs.filter(({ id }) => !isUnnamed(id)) ?? [];
  const on = tabs.find(({ id }) => id === tab) ?? tabs.find(({ hidden, now }) => !hidden && now) ?? tabs[0] ?? null;
  // Where it stands already comes first, as the server says it: nothing moves by a tap.
  const [ofHouse, ofMine] = [house?.all, mine?.all];
  const displays = useMemo(() => [...(ofHouse?.displays ?? []), ...(ofMine?.displays ?? []).map((display) => ({ ...display, mine: true }))].sort((a, b) => Number(b.holds) - Number(a.holds)), [ofHouse, ofMine]);
  const save = (side, edit) => { onDone(); side.run(edit); };
  return (
    <ReadSlot componentId="PutOnDisplay.Displays" regionId="content" name={DISPLAYS_OF[lacking] ?? 'the displays'} outcome={outcome} error={error} placeholder={Wait} onRetry={retry} refreshFailed={refreshFailed}>
      {kinds.length > 0 && (
        <>
          {displays.length > 0 && (
            <ul className="arrange-found arrange-put" aria-label="Displays">
              {displays.map((display) => {
                const side = display.mine ? mine : house;
                const here = side.holds(display);
                return (
                  <li key={display.id}>
                    <PlainButton aria-pressed={here} onClick={() => save(side, (here ? leaveOut : putTitle)(display, title))}>
                      <span className="arrange-display__words"><span className="arrange-display__name">{display.name}</span><span className="arrange-facts">{factsAndWhose(display)}</span></span>
                      {here && <IconCheck size={20} stroke={1.8} aria-hidden />}
                    </PlainButton>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="arrange-put-new">
            <NewName label="New display" action="Make it" onName={(name) => save(sides[kind], makeDisplay(name, on, title))} />
            {field}
            {tabs.length > 1 && <ChoiceField label="On tab" value={on.id} choices={tabs.map(({ id, name }) => [id, name])} onSave={setTab} />}
          </div>
        </>
      )}
    </ReadSlot>
  );
}

/** The sheet, and what became of the last change to what is on display. Once, in the shell. */
export function PutOnDisplayHost() {
  const { visit } = useDisplaysVisit();
  const { item, open } = usePutOnDisplay();
  const title = useMemo(() => item && titleOf(item), [item]);
  const close = () => open(null);
  return (
    <>
      <Sheet open={Boolean(title)} onClose={close} title={title ? `Put ${title.title ?? 'this'} on display` : 'Put on display'}>
        {/* The next person finds nothing of what this one typed or chose. */}
        {title && <Displays key={`${visit.key} ${visit.person} ${title.id}`} visit={visit} title={title} onDone={close} />}
      </Sheet>
      <ArrangeNotices visit={visit} />
    </>
  );
}

export default PutOnDisplayProvider;
