// browse/ArrangeView.jsx
// Arrange: the tabs of On display and what stands on each (media-app-technical.md §2.9c).
// Every change is saved at once and can be undone; one that is not saved says so and stays
// on the page (arranging.js). Which tab is open is in the address.
import React, { useEffect, useState } from 'react';
import { IconChevronLeft } from '@tabler/icons-react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useCompactViewport } from '@/lib/ui/useCompactViewport.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import mediaLog from '../logging/mediaLog.js';
import { arrangeAt } from './arrangeAddress.js';
import { ArrangeNotices } from './ArrangeNotices.jsx';
import { ArrangeTabs } from './ArrangeTabs.jsx';
import { useDisplaysVisit } from './DisplaysProvider.jsx';
import { useArrangement, useArranging } from './useArrange.js';
import './Arrange.scss';

const ListShape = () => (
  <div className="arrange-list" aria-hidden="true">
    {Array.from({ length: 7 }, (_, i) => <div key={i} className="arrange-tab"><div className="arrange-tab__head"><span className="arrange-tab__open"><SkeletonText width="9ch" /></span></div></div>)}
  </div>
);

function Page({ visit, tab }) {
  const { pop, replace, backDestination, nameEntry } = useNav();
  const wide = !useCompactViewport();
  const { edits, problem, run } = useArranging(visit);
  const { all, outcome, refreshFailed, retry } = useArrangement(visit, edits);
  useEffect(() => { mediaLog.arrangeOpened({}); }, []);

  // The address names the tab last open; all may be closed under it.
  const [closed, setClosed] = useState(false);
  const open = (!closed && all?.tabs.find(({ id }) => (tab ? id === tab : true))) || null;
  const openTab = (id) => {
    setClosed(id === null);
    if (id !== null && id !== tab) replace(...arrangeAt(id), { keepPlace: true });
  };
  const openName = open?.name;
  useEffect(() => { if (openName) nameEntry?.(openName); }, [openName, nameEntry]);
  const state = problem ? 'Not saved' : edits.length ? 'Saving…' : 'Changes save as you go';
  return (
    <div className="arrange-view" data-testid="arrange-view">
      <PlainButton className="display-back" data-testid="arrange-back" onClick={pop}>
        <IconChevronLeft size={18} stroke={1.6} aria-hidden />{backDestination}
      </PlainButton>
      <div className="arrange-head">
        <h1 className="display-view__title">Arrange</h1>
        <span className="arrange-facts" data-problem={problem ? '' : undefined}>{state}</span>
      </div>
      <DataSlot name="the tabs" outcome={outcome} placeholder={ListShape} onRetry={retry} refreshFailed={refreshFailed}>
        {all && (
          <div className="arrange-parts">
            <ArrangeTabs all={all} open={open?.id ?? null} wide={wide} run={run} onOpen={openTab} />
          </div>
        )}
      </DataSlot>
      <ArrangeNotices visit={visit} />
    </div>
  );
}

/** @param {{tab?: string|null}} props - the open tab in the address */
export function ArrangeView({ tab = null }) {
  const { visit } = useDisplaysVisit();
  return <Page key={`${visit.key} ${visit.person}`} visit={visit} tab={tab} />;
}

export default ArrangeView;
