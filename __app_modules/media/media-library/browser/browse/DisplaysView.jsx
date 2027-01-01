// browse/DisplaysView.jsx
// On display: shelves of covers facing out, on tabs the household named
// (media-app-technical.md §2.9c). Which tab is open is in the address; a switch
// replaces the address, so Back leaves the page and never walks through tabs. The
// tab row stays in place while a tab loads.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Tabs } from '@mantine/core';
import { Button } from '@/lib/ui/Button.jsx';
import { ReadSlot } from '../shared/ReadSlot.jsx';
import { StateMessage } from '@/lib/ui/states.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import mediaLog from '../logging/mediaLog.js';
import { arrangeAt } from './arrangeAddress.js';
import { DisplayShelves, ShelvesShape, coversAtOnce, shelfCode } from './CoverShelf.jsx';
import { DisplayTabs } from './DisplayTabs.jsx';
import { useDisplaysVisit } from './DisplaysProvider.jsx';
import { DISPLAYS_OF, isOwnId } from './displaysMemory.js';
import { useDisplayTab, useTabsAhead } from './useDisplays.js';
import { useOpenTitle, ShelfPlayback } from './useOpenTitle.js';

// A tab never seen on this device: as many shelves as fill a screen, of the most usual cover.
const USUAL_SHAPES = Object.freeze(Array(4).fill('t12'));
const NO_TABS = Object.freeze([]);

function Page({ tab: addressed }) {
  const { visit } = useDisplaysVisit();
  const { push, replace, nameEntry, goToArea } = useNav();
  // From the menu the address names no tab: the last one of today, else the first.
  const [remembered] = useState(() => visit.tab());
  const asked = addressed ?? remembered;
  const { page, outcome, error, refreshFailed, retry } = useDisplayTab(visit, asked);
  const lacking = page?.unread?.[0] ?? null;
  const lacksHouse = lacking === 'house';
  const [tabs, setTabs] = useState(NO_TABS);
  if (page && !page.pending && page.tabs !== tabs) setTabs(page.tabs);
  else if (page?.tabs.length > tabs.length) setTabs(page.tabs);
  const open = page?.tab ?? asked;
  const name = tabs.length > 1 ? tabs.find(({ id }) => id === open)?.name : null;
  // The entry of the page outlasts the person: it never says what somebody called a tab of their own.

  // The Back button of a page opened from here names the tab.
  useEffect(() => { if (name && !isOwnId(open)) nameEntry?.(name); }, [name, nameEntry, open, addressed]);
  useEffect(() => {
    // While the household's tabs cannot be read, what is remembered of them stays.
    if (!page?.tab || lacksHouse) return;
    visit.keepTab(page.tab);
    if (page.pending) return;
    visit.keepShapes(page.tab, page.displays.map(shelfCode), page.tabs.map(({ id }) => id));
  }, [lacksHouse, page, visit]);
  const shownTab = page?.tab ?? null;
  useEffect(() => { if (shownTab) mediaLog.displaysShown({ tab: shownTab }); }, [shownTab]);
  useEffect(() => { if (outcome === 'failed') mediaLog.displaysFailed({ tab: asked }); }, [asked, outcome]);

  // A tab that is gone shows the first in its place: the address says so too.
  const stoodIn = addressed && page && !page.pending && !lacksHouse && page.tab !== addressed ? page.tab : null;
  useEffect(() => { if (stoodIn) replace('displays', { tab: stoodIn }); }, [stoodIn, replace]);
  // Known from the last visit, so the row of tabs keeps its width when the answer comes.
  const mayArrange = page ? page.mayArrange === true || page.mayArrangeMine === true : visit.mayArrange() || visit.mayArrangeMine();
  const arrange = mayArrange ? () => push(...arrangeAt(page?.tab)) : null;

  const panel = useRef(null);
  const coversOf = useCallback((other) => coversAtOnce(other.displays, panel.current?.clientWidth), []);
  const ids = useMemo(() => tabs.map(({ id }) => id), [tabs]);
  const reach = useTabsAhead({ visit, ids, open: outcome === 'loaded' ? shownTab : null, rootRef: panel, coversOf });

  const shapes = visit.shapesOf(asked) ?? USUAL_SHAPES;
  const shapeKey = shapes.join('|');
  const Shape = useMemo(() => () => <ShelvesShape shapes={shapeKey.split('|')} />, [shapeKey]);
  const { openTitle, playTitle, overlays } = useOpenTitle();
  const pick = (id) => {
    if (!id || id === open) return;
    mediaLog.displaysTabPicked({ from: open, to: id });
    replace('displays', { tab: id });
  };

  return (
    <Tabs className="displays-view" data-testid="displays-view" unstyled keepMounted={false} value={open} onChange={pick}>
      <DisplayTabs tabs={tabs} open={open} expected={visit.tabCount()} onReach={reach} onArrange={arrange} />
      <Panel value={open} tabbed={tabs.length > 1} panelRef={panel}>
        <ReadSlot componentId="DisplaysView.Page" regionId="content" name={DISPLAYS_OF[lacking] ?? 'what is on display'} outcome={outcome} error={error} placeholder={Shape} onRetry={retry} refreshFailed={refreshFailed || Boolean(lacking)}
          empty={(
            <StateMessage state="empty" data-testid="displays-empty" title="Nothing is on display" detail="Shelves the household puts out stand here.">
              {arrange && <Button density="compact" variant="secondary" onClick={arrange}>Arrange what is on display</Button>}
              <Button density="compact" variant="secondary" onClick={() => goToArea('catalog')}>Browse the catalog</Button>
            </StateMessage>
          )}>
          {page?.tab && (
            <ShelfPlayback.Provider value={playTitle}>
              <DisplayShelves key={page.tab} shelves={page.displays}
                onShelf={({ id, name: label }) => { mediaLog.displayOpened({ display: id, tab: page.tab }); visit.keepName(id, label); push('display', { display: id }); }}
                onTitle={(title, position, shelf) => openTitle(title, { display: shelf.id, tab: page.tab, position })} />
              {overlays}
            </ShelfPlayback.Provider>
          )}
        </ReadSlot>
      </Panel>
    </Tabs>
  );
}

/** What a tab holds; with one tab there is no row, so nothing is a tab's panel. */
function Panel({ value, tabbed, panelRef, children }) {
  return tabbed && value
    ? <Tabs.Panel value={value} ref={panelRef} className="displays-panel">{children}</Tabs.Panel>
    : <div ref={panelRef} className="displays-panel">{children}</div>;
}

/** @param {{tab?: string|null}} props - the tab in the address */
export function DisplaysView({ tab = null }) {
  const { visit } = useDisplaysVisit();
  return <Page key={`${visit.key} ${visit.person}`} tab={tab} />;
}

export default DisplaysView;
