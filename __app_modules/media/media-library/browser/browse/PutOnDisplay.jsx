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
import { NewName, displayFacts } from './ArrangeTabs.jsx';
import { isUnnamed, leaveOut, makeDisplay, putTitle } from './arrangeEdits.js';
import { canFaceOut, titleOf } from './displayLines.js';
import { useDisplaysVisit } from './DisplaysProvider.jsx';
import { useArranging } from './useArrange.js';
import { useAskAgain } from './useAskAgain.js';
import './Arrange.scss';

const PutContext = createContext(null);
const NOBODY = Object.freeze({ offers: () => false, open: () => {} });
/** `offers(item)`: whether its menu has the entry; `open(item)`: asks where to put it. */
export const usePutOnDisplay = () => useContext(PutContext) ?? NOBODY;

export function PutOnDisplayProvider({ children }) {
  const { mayArrange } = useDisplaysVisit();
  const [item, setItem] = useState(null);
  const offers = useCallback((each) => mayArrange === true && canFaceOut(each) && !isShowItem(each), [mayArrange]);
  const value = useMemo(() => ({ offers, open: setItem, item }), [offers, item]);
  return <PutContext.Provider value={value}>{children}</PutContext.Provider>;
}

const Wait = () => (
  <ul className="arrange-found arrange-put" aria-hidden="true">
    {Array.from({ length: 4 }, (_, i) => <li key={i}><span className="arrange-display__words"><SkeletonText width="14ch" /><SkeletonText width="8ch" /></span></li>)}
  </ul>
);

function Displays({ visit, title, onDone }) {
  const { edits, run } = useArranging(visit);
  const read = useApiResource(visit.holdingPath(title.id), { swr: true, label: 'media-put-on-display', logger: householdResourceLogger });
  const { gaveUp, retry } = useAskAgain(read);
  const all = read.data?.revision && !read.data.pending ? read.data : null;
  // What is chosen here is changed from what is shown here, not from what Arrange once read. An answer kept from
  // before may be older than the last save: only one read since this opened counts.
  const now = !read.revalidating && !read.error && all;
  // Before it can be tapped: a tap made from the older list would be refused.
  useLayoutEffect(() => { if (now && !edits.length) patchApiResource(visit.arrangePath, () => now, { create: true }); }, [now, edits.length, visit]);
  const [tab, setTab] = useState(null);
  const tabs = all?.tabs.filter(({ id }) => !isUnnamed(id)) ?? [];
  const on = tabs.find(({ id }) => id === tab) ?? tabs.find(({ hidden, now }) => !hidden && now) ?? tabs[0] ?? null;
  // Where it stands already comes first, as the server says it: nothing moves by a tap.
  const displays = useMemo(() => [...(all?.displays ?? [])].sort((a, b) => Number(b.holds) - Number(a.holds)), [all]);
  const holds = (display) => edits.findLast((edit) => edit.id === display.id && edit.title === title.id)?.holds ?? display.holds;
  const save = (edit) => { onDone(); run(edit); };
  return (
    <ReadSlot name="the displays" outcome={dataOutcome({ data: all, loading: read.loading || !gaveUp && read.data?.pending === true, error: read.error || gaveUp })} error={read.error} placeholder={Wait} onRetry={retry}>
      {all && (
        <>
          {displays.length > 0 && (
            <ul className="arrange-found arrange-put" aria-label="Displays">
              {displays.map((display) => {
                const here = holds(display);
                return (
                  <li key={display.id}>
                    <PlainButton aria-pressed={here} onClick={() => save((here ? leaveOut : putTitle)(display, title))}>
                      <span className="arrange-display__words"><span className="arrange-display__name">{display.name}</span><span className="arrange-facts">{displayFacts(display)}</span></span>
                      {here && <IconCheck size={20} stroke={1.8} aria-hidden />}
                    </PlainButton>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="arrange-put-new">
            <NewName label="New display" action="Make it" onName={(name) => save(makeDisplay(name, on, title))} />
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
        {title && <Displays key={title.id} visit={visit} title={title} onDone={close} />}
      </Sheet>
      <ArrangeNotices visit={visit} />
    </>
  );
}

export default PutOnDisplayProvider;
