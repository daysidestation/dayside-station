// browse/ArrangeView.jsx
// Arrange: the tabs of On display, what stands on each, and one display's own settings (media-app-technical.md §2.9c).
// Every change is saved at once and can be undone; one that is not saved says so and stays
// on the page (arranging.js). Which tab is open, and which display is chosen, is in the address.
import React, { useEffect, useRef, useState } from 'react';
import { IconChevronLeft } from '@tabler/icons-react';
import { ReadSlot } from '../shared/ReadSlot.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useCompactViewport } from '@/lib/ui/useCompactViewport.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import mediaLog from '../logging/mediaLog.js';
import { arrangeAt } from './arrangeAddress.js';
import { ArrangeTabs } from './ArrangeTabs.jsx';
import { DisplaySettings } from './DisplaySettings.jsx';
import { DisplaysView } from './DisplaysView.jsx';
import { isUnnamed } from './arrangeEdits.js';
import { useDisplaysVisit } from './DisplaysProvider.jsx';
import { DISPLAYS_OF, FOR_WHOM } from './displaysMemory.js';
import { useArrangeSides } from './useArrange.js';
import './Arrange.scss';

const ListShape = () => (
  <div className="arrange-list" aria-hidden="true">
    {Array.from({ length: 7 }, (_, i) => <div key={i} className="arrange-tab"><div className="arrange-tab__head"><span className="arrange-tab__open"><SkeletonText width="9ch" /></span></div></div>)}
  </div>
);

const Head = ({ children }) => <div className="arrange-head"><h1 className="display-view__title">Arrange</h1>{children}</div>;
const Back = ({ onClick, children }) => (
  <PlainButton className="display-back" data-testid="arrange-back" onClick={onClick}>
    <IconChevronLeft size={18} stroke={1.6} aria-hidden />{children}
  </PlainButton>
);

function Page({ visit, tab, display }) {
  const { pop, push, replace, backDestination, depth, nameEntry } = useNav();
  const wide = !useCompactViewport();
  const { house, mine, all, outcome, lacking, error, refreshFailed, retry } = useArrangeSides(visit);
  const problem = house?.problem ?? mine?.problem;
  const unsaved = (house?.edits.length ?? 0) + (mine?.edits.length ?? 0);
  useEffect(() => { mediaLog.arrangeOpened({}); }, []);

  // The address names the tab last open; all may be closed under it. Without a tab it is the one the display is on.
  const [closed, setClosed] = useState(false);
  const named = all?.displays.find(({ id }) => id === display) ?? null;
  const at = all?.tabs.find(({ id, displays }) => (tab ? id === tab : !named || displays.includes(named.id))) ?? null;
  const open = closed ? null : at;
  // Back was pressed: an answer that comes before the page is gone opens nothing.
  const leaving = useRef(false);
  useEffect(() => { leaving.current = false; }, [tab, display]);
  const openTab = (id) => {
    if (leaving.current) return;
    setClosed(id === null);
    if (id !== null && id !== tab) replace(...arrangeAt(id), { keepPlace: true });
  };
  // With room for both, a display is always beside the list; without, it is a page of its own.
  const chosen = named ?? (wide ? all?.displays.find(({ id }) => id === at?.displays[0]) : null) ?? null;
  const alone = Boolean(chosen && !wide);
  const choose = (id) => {
    if (leaving.current) return;
    if (wide) replace(...arrangeAt(at?.id, id), { keepPlace: true });
    else push(...arrangeAt(at?.id, id));
  };
  // One display opened by its address has no page behind it: Back is the list it stands in.
  const toList = alone && depth === 1;
  const back = () => {
    leaving.current = true;
    if (toList) replace(...arrangeAt(at?.id));
    else pop();
  };

  // The entry of the page outlasts the person: it never says what somebody called something of their own.
  const shown = alone ? chosen : at;
  const entryName = shown?.mine ? null : shown?.name;
  useEffect(() => { if (entryName) nameEntry?.(entryName); }, [entryName, nameEntry]);
  const state = problem ? 'Not saved' : unsaved ? 'Saving…' : 'Changes save as you go';
  const facts = <span className="arrange-facts" data-problem={problem ? '' : undefined}>{state}</span>;
  const side = chosen?.mine ? mine : house;
  const beside = <>{chosen?.mine && <span className="arrange-facts">{FOR_WHOM.mine}</span>}{alone && facts}</>;
  const settings = chosen && !isUnnamed(chosen.id) && (
    <DisplaySettings key={chosen.id} visit={side.visit} display={chosen} all={side.all} edits={side.edits} wide={wide} run={side.run} as={alone ? 'h1' : 'h2'} beside={beside} />
  );
  return (
    <div className="arrange-view" data-testid="arrange-view">
      <Back onClick={back}>{toList ? at?.name ?? 'Arrange' : backDestination}</Back>
      {alone ? settings : (
        <>
          <Head>{facts}</Head>
          {!house && <p className="arrange-facts">Only you see what you put on display here.</p>}
          <ReadSlot componentId="ArrangeView.Page" regionId="List" name={DISPLAYS_OF[lacking] ?? 'the tabs'} outcome={outcome} error={error} placeholder={ListShape} onRetry={retry} refreshFailed={refreshFailed}>
            {all && (
              <div className="arrange-parts">
                <ArrangeTabs all={all} house={house} mine={mine} open={open?.id ?? null} onOpen={openTab} wide={wide} selected={chosen?.id ?? null} onDisplay={choose} />
                {settings}
              </div>
            )}
          </ReadSlot>
        </>
      )}
    </div>
  );
}

/** @param {{tab?: string|null, display?: string|null}} props - the open tab and the chosen display in the address */
export function ArrangeView({ tab = null, display = null }) {
  const { visit, mayArrange, mayArrangeMine } = useDisplaysVisit();
  const { pop, replace, backDestination } = useNav();
  const refused = mayArrange === false && !mayArrangeMine;
  useEffect(() => { if (refused) replace('displays', tab ? { tab } : {}); }, [refused, replace, tab]);
  if (refused) return <DisplaysView tab={tab} />;
  if (mayArrange === null && !visit.mayArrange() && !visit.mayArrangeMine()) return <div className="arrange-view"><Back onClick={pop}>{backDestination}</Back><Head /><ListShape /></div>;
  return <Page key={`${visit.key} ${visit.person}`} visit={visit} tab={tab} display={display} />;
}

export default ArrangeView;
