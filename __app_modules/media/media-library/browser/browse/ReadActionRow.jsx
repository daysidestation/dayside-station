// Row 1 for something to read: Read opens it on the screen it names, or here with none; the arrow beside it has the
// other ways. Nothing here plays, queues or shuffles. A series has only its list, and an ebook in a kind of file nothing here opens says so.
import React from 'react';
import { Text } from '@mantine/core';
import { ActionRow, MainAction } from '@/lib/ui/ActionRow.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useNav } from '../shell/NavProvider.jsx';
import { useItemVerbs } from '../household/useItemVerbs.jsx';
import { useFavourites } from '../household/useHousehold.js';
import { MENU_LABELS } from '../actions/itemMenuTable.js';
import { useReadDestination } from '../habits/useReadDestination.js';
import { closedReason, readingOf } from '../lib/reading.js';

export function ReadActionRow({ item, contentId, playRef = null, children = null }) {
  const { push } = useNav();
  const { run, overlays } = useItemVerbs();
  const favourite = useFavourites().has(contentId);
  const reading = readingOf(item);
  const { elsewhere, asks, label, send, choseHere } = useReadDestination();
  const here = () => push('read', { contentId });
  const choose = () => run('playOn', { ...item, id: contentId });
  return (
    <>
      {reading === 'closed' && <Text size="sm" data-testid="detail-closed-book">{closedReason(item)}</Text>}
      <ActionRow className="detail-actions" data-testid="detail-read-row"
        main={reading === 'pages' && (
          <MainAction ref={playRef} data-testid="detail-read" label={label} icon={elsewhere || asks ? 'cast' : 'notebook'}
            onKeyDown={(event) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}
            onClick={() => (asks ? choose() : elsewhere ? send({ contentId }, item.title) : here())}
            othersLabel="Other ways to read" others={[
              (elsewhere || asks) && { label: 'Read here', icon: 'notebook', onSelect: () => { choseHere(); here(); } },
              { label: 'Another screen…', icon: 'cast', onSelect: choose },
            ]} />
        )}>
        <Button variant="plain" density="compact" tone="muted" wrapLabel={false} data-testid="detail-favourite" aria-pressed={favourite}
          onClick={() => run(favourite ? 'unfavourite' : 'favourite', { ...item, id: contentId })}>
          <UiIcon name="heart" size={18} />{favourite ? MENU_LABELS.unfavourite : MENU_LABELS.favourite}
        </Button>
      </ActionRow>
      {children}
      {overlays}
    </>
  );
}

export default ReadActionRow;
