// Row 1 for a game: one button that opens it on a screen. Which screen, and whose game, is asked by the one dialog
// (actions/ItemDestinationPicker.jsx); nothing here plays it on this page or queues it.
// A window of its own is the emulator's page, on this computer.
import React from 'react';
import { ActionRow, MainAction } from '@/lib/ui/ActionRow.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { IconAppWindow } from '@tabler/icons-react';
import { useOpenWindow } from '../cast/useOpenWindow.js';
import { useItemVerbs } from '../household/useItemVerbs.jsx';
import { useFavourites } from '../household/useHousehold.js';
import { MENU_LABELS } from '../actions/itemMenuTable.js';
import { itemLabels } from '../shared/itemVerbs.js';
import { usePlayDestination } from '../habits/usePlayDestination.js';

export function GameActionRow({ item, contentId, playRef = null, children = null }) {
  const { run, overlays } = useItemVerbs();
  const { destinationFor } = usePlayDestination();
  const { offered: windows } = useOpenWindow();
  const favourite = useFavourites().has(contentId);
  const game = { ...item, id: contentId };
  return (
    <>
      <ActionRow className="detail-actions" data-testid="detail-game-row"
        main={(
          <MainAction ref={playRef} data-testid="detail-play" label={itemLabels(game, destinationFor(game)).sentence} icon="cast"
            onKeyDown={(event) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}
            onClick={() => run('playNow', game)} />
        )}>
        <Button variant="plain" density="compact" tone="muted" wrapLabel={false} data-testid="detail-favourite" aria-pressed={favourite}
          onClick={() => run(favourite ? 'unfavourite' : 'favourite', game)}>
          <UiIcon name="heart" size={18} />{favourite ? MENU_LABELS.unfavourite : MENU_LABELS.favourite}
        </Button>
        {windows && (
          <Button variant="plain" density="compact" tone="muted" wrapLabel={false} data-testid="detail-open-window" onClick={() => run('openWindow', game)}>
            <IconAppWindow size={18} aria-hidden />{MENU_LABELS.openWindow}
          </Button>
        )}
      </ActionRow>
      {children}
      {overlays}
    </>
  );
}

export default GameActionRow;
