// browse/DisplayView.jsx
// One shelf of On display opened whole: what fills it in words, then every title in
// full rows, sixty at a time.
import React, { useEffect, useRef } from 'react';
import { IconChevronLeft } from '@tabler/icons-react';
import { Button } from '@/lib/ui/Button.jsx';
import { ReadSlot } from '../shared/ReadSlot.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { StateMessage } from '@/lib/ui/states.jsx';
import { PlainButton } from '../shared/PlainButton.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import { arrangeAt } from './arrangeAddress.js';
import { ArrangeButton } from './DisplayTabs.jsx';
import { CoverRows, CoverRowsShape } from './CoverShelf.jsx';
import { howMany } from './displayLines.js';
import { useDisplaysVisit } from './DisplaysProvider.jsx';
import { FOR_WHOM, isOwnId } from './displaysMemory.js';
import { useMayArrange } from './useArrange.js';
import { useDisplayTitles } from './useDisplays.js';
import { useOpenTitle, ShelfPlayback } from './useOpenTitle.js';

// The next page is asked for this far before the end comes into sight.
const AHEAD_PX = 800;

const aboutShelf = ({ id, filledWith, note, total }) => `${[isOwnId(id) && FOR_WHOM.mine, ...filledWith, note, howMany(total)].filter(Boolean).join('. ')}.`;
const OneRow = () => <CoverRowsShape rows={1} />;

/** Stands where the next titles will, and asks for them as it comes near. */
function MoreTitles({ more, onNear }) {
  const ref = useRef(null);
  const { busy, failed, error } = more;
  useEffect(() => {
    if (busy || failed) return undefined;
    if (typeof IntersectionObserver !== 'function') { onNear(); return undefined; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) onNear();
    }, { root: ref.current.closest('.media-canvas'), rootMargin: `${AHEAD_PX}px 0px` });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [busy, failed, onNear]);
  return (
    <div ref={ref} className="display-more" data-testid="display-more">
      <ReadSlot componentId="DisplayView.MoreTitles" regionId="OneRow" name="more titles" outcome={failed ? 'failed' : 'loading'} error={error} placeholder={OneRow} onRetry={onNear} />
    </div>
  );
}

function Opened({ visit, mayArrange, id }) {
  const { pop, push, backDestination, nameEntry, goToArea } = useNav();
  const { shelf, titles, outcome, error, gone, refreshFailed, retry, hasMore, more, loadMore } = useDisplayTitles(visit, id);
  const { openTitle, playTitle, overlays } = useOpenTitle();
  const name = shelf?.name ?? visit.nameOf(id);
  useEffect(() => {
    if (!shelf?.name) return;
    visit.keepName(id, shelf.name);
    // The entry of the page outlasts the person.
    if (!isOwnId(id)) nameEntry?.(shelf.name);
  }, [id, nameEntry, shelf?.name, visit]);
  return (
    <div className="display-view" data-testid="display-view">
      <PlainButton className="display-back" data-testid="display-back" onClick={pop}>
        <IconChevronLeft size={18} stroke={1.6} aria-hidden />{backDestination}
      </PlainButton>
      {gone ? (
        <StateMessage state="empty" titleAs="h1" data-testid="display-gone" title="This shelf is not on display" detail="It may have been taken down.">
          <Button density="compact" variant="secondary" onClick={() => goToArea('display')}>See what is on display</Button>
        </StateMessage>
      ) : (
        <>
          <div className="display-view__head">
            <h1 className="display-view__title">{name ?? <SkeletonText width="12ch" />}</h1>
            {mayArrange && <ArrangeButton onClick={() => push(...arrangeAt(null, id))} />}
          </div>
          <p className="display-view__about">{shelf ? aboutShelf({ ...shelf, id }) : <SkeletonText width="24ch" />}</p>
          <ReadSlot componentId="DisplayView.Opened" regionId="CoverRows" name={name ?? 'this shelf'} outcome={outcome} error={error} placeholder={CoverRowsShape} onRetry={retry} refreshFailed={refreshFailed}>
            {titles && (
              <ShelfPlayback.Provider value={playTitle}>
                <CoverRows titles={titles} more={hasMore} onTitle={(title, position) => openTitle(title, { display: id, position })} />
                {overlays}
              </ShelfPlayback.Provider>
            )}
            {titles && hasMore && <MoreTitles key={titles.length} more={more} onNear={loadMore} />}
          </ReadSlot>
        </>
      )}
    </div>
  );
}

/** @param {{display: string}} props - its id */
export function DisplayView({ display }) {
  const { visit } = useDisplaysVisit();
  const may = useMayArrange();
  return <Opened key={`${visit.key} ${visit.person}`} visit={visit} mayArrange={isOwnId(display) ? may.mine : may.house} id={display} />;
}

export default DisplayView;
