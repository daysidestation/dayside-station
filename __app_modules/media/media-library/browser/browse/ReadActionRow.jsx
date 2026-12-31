// Row 1 for something to read: Read opens it on the screen it names, or here with none; the arrow beside it has the
// other ways. Nothing here plays, queues or shuffles. A series has only its list, and an ebook in a kind of file nothing here opens says so.
import React, { useState } from 'react';
import { Text } from '@mantine/core';
import { IconAppWindow, IconCarouselHorizontal } from '@tabler/icons-react';
import { ActionRow, MainAction } from '@/lib/ui/ActionRow.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import { useOpenWindow } from '../cast/useOpenWindow.js';
import { useItemVerbs } from '../household/useItemVerbs.jsx';
import { usePutOnDisplay } from './PutOnDisplay.jsx';
import { useFavourites } from '../household/useHousehold.js';
import { MENU_LABELS } from '../actions/itemMenuTable.js';
import { useReadDestination } from '../habits/useReadDestination.js';
import { closedReason, readingOf } from '../lib/reading.js';
import { progressLine, verbsOf } from '../shared/itemVerbs.js';

export function ReadActionRow({ item, contentId, entry = null, pendingResume = false, playRef = null, children = null }) {
  const { push } = useNav();
  const { run, overlays } = useItemVerbs();
  const putOnDisplay = usePutOnDisplay();
  const { offered: windows } = useOpenWindow();
  const own = { ...item, id: contentId };
  const favourite = useFavourites().has(contentId);
  const reading = readingOf(item);
  const { verb, resumeVerb } = verbsOf(item);
  const { elsewhere, asks, label, send, choseHere } = useReadDestination({ verb: progressLine(item, entry) ? resumeVerb : verb });
  // The place is read after the button is drawn: it has the wider words' room from the start.
  const [waitedFor, setWaitedFor] = useState(null);
  if (pendingResume && waitedFor !== contentId) setWaitedFor(contentId);
  const words = waitedFor !== contentId ? label : (
    <span className="detail-read-label">
      <span>{label}</span>
      <span className="detail-play-label-spare" aria-hidden="true">{label.startsWith(verb) ? label.replace(verb, resumeVerb) : label}</span>
    </span>
  );
  const here = () => push('read', { contentId, ...(item.title ? { label: item.title } : {}) });
  const choose = () => run('playOn', own);
  return (
    <>
      {reading === 'closed' && <Text size="sm" data-testid="detail-closed-book">{closedReason(item)}</Text>}
      <ActionRow className="detail-actions" data-testid="detail-read-row"
        main={reading === 'pages' && (
          <MainAction ref={playRef} data-testid="detail-read" label={words} icon={elsewhere || asks ? 'cast' : 'notebook'}
            onKeyDown={(event) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}
            onClick={() => (asks ? choose() : elsewhere ? send({ contentId }, item.title) : here())}
            othersLabel="Other ways to read" others={[
              (elsewhere || asks) && { label: `${verb} here`, icon: 'notebook', onSelect: () => { choseHere(); here(); } },
              { label: 'Another screen…', icon: 'cast', onSelect: choose },
            ]} />
        )}>
        <Button variant="plain" density="compact" tone="muted" wrapLabel={false} data-testid="detail-favourite" aria-pressed={favourite}
          onClick={() => run(favourite ? 'unfavourite' : 'favourite', own)}>
          <UiIcon name="heart" size={18} />{favourite ? MENU_LABELS.unfavourite : MENU_LABELS.favourite}
        </Button>
        {windows && (
          <Button variant="plain" density="compact" tone="muted" wrapLabel={false} data-testid="detail-open-window" onClick={() => run('openWindow', own)}>
            <IconAppWindow size={18} aria-hidden />{MENU_LABELS.openWindow}
          </Button>
        )}
        {putOnDisplay.offers(own) && (
          <Button variant="plain" density="compact" tone="muted" wrapLabel={false} data-testid="detail-put-on-display" onClick={() => run('putOnDisplay', own)}>
            <IconCarouselHorizontal size={18} aria-hidden />{MENU_LABELS.putOnDisplay}
          </Button>
        )}
      </ActionRow>
      {children}
      {overlays}
    </>
  );
}

export default ReadActionRow;
