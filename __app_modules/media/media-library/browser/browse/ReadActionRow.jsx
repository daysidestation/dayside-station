// Row 1 for something to read: Read opens it here, Read on… sends it to a screen that shows pages. Nothing here plays,
// queues or shuffles. A series has only its list, and an ebook that is not an EPUB says it cannot be opened yet.
import React from 'react';
import { Button, Group, Text } from '@mantine/core';
import { IconBook, IconCast, IconHeart, IconHeartFilled } from '@tabler/icons-react';
import { useNav } from '../shell/NavProvider.jsx';
import { useItemVerbs } from '../household/useItemVerbs.jsx';
import { useFavourites } from '../household/useHousehold.js';
import { MENU_LABELS } from '../actions/itemMenuTable.js';
import { closedReason, readingOf } from '../lib/reading.js';

export function ReadActionRow({ item, contentId, playRef = null, children = null }) {
  const { push } = useNav();
  const { run, overlays } = useItemVerbs();
  const favourite = useFavourites().has(contentId);
  const reading = readingOf(item);
  return (
    <>
      {reading === 'closed' && <Text size="sm" data-testid="detail-closed-book">{closedReason(item)}</Text>}
      <Group className="detail-actions" gap="sm" data-testid="detail-read-row">
        {reading === 'pages' && (
          <>
            <Button ref={playRef} data-testid="detail-read" className="detail-play-primary" leftSection={<IconBook size={18} />}
              onKeyDown={(event) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}
              onClick={() => push('read', { contentId })}>
              {MENU_LABELS.read}
            </Button>
            <Button variant="default" data-testid="detail-read-on" aria-haspopup="dialog" leftSection={<IconCast size={18} />}
              onClick={() => run('playOn', { ...item, id: contentId })}>
              {MENU_LABELS.readOn}
            </Button>
          </>
        )}
        <Button variant="subtle" color="gray" data-testid="detail-favourite"
          leftSection={favourite ? <IconHeartFilled size={16} /> : <IconHeart size={16} />}
          onClick={() => run(favourite ? 'unfavourite' : 'favourite', { ...item, id: contentId })}>
          {favourite ? MENU_LABELS.unfavourite : MENU_LABELS.favourite}
        </Button>
      </Group>
      {children}
      {overlays}
    </>
  );
}

export default ReadActionRow;
