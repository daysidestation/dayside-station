// Row 1 for something to read: Read opens it on the screen it names, or here with none; Read on… asks which. Nothing here plays,
// queues or shuffles. A series has only its list, and an ebook in a kind of file nothing here opens says so.
import React from 'react';
import { Button, Group, Text } from '@mantine/core';
import { IconBook, IconCast, IconHeart, IconHeartFilled } from '@tabler/icons-react';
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
  const { elsewhere, label, send, choseHere } = useReadDestination();
  const here = () => push('read', { contentId });
  return (
    <>
      {reading === 'closed' && <Text size="sm" data-testid="detail-closed-book">{closedReason(item)}</Text>}
      <Group className="detail-actions" gap="sm" data-testid="detail-read-row">
        {reading === 'pages' && (
          <>
            <Button ref={playRef} data-testid="detail-read" className="detail-play-primary" leftSection={elsewhere ? <IconCast size={18} /> : <IconBook size={18} />}
              onKeyDown={(event) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}
              onClick={() => (elsewhere ? send({ contentId }, item.title) : here())}>
              {label}
            </Button>
            {elsewhere && (
              <Button variant="default" data-testid="detail-read-here" leftSection={<IconBook size={18} />}
                onClick={() => { choseHere(); here(); }}>
                Read here
              </Button>
            )}
            <Button variant="default" data-testid="detail-read-on" aria-haspopup="dialog" leftSection={elsewhere ? null : <IconCast size={18} />}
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
