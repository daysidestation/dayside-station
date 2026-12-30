// What is on in the house, in the header; a press opens Devices. It counts what Devices shows under "Playing now", from the
// same summary, so with nothing on there it is not here. Out of touch with the house it says that what is on is not known. One thing on is named by its title, more are counted. Where the
// header has no room for a title it says "1 on" (MediaShell.scss), under the same name.
import React from 'react';
import { Button } from '@mantine/core';
import { useNav } from './NavProvider.jsx';
import { useFleetSummary } from '../fleet/useFleetSummary.js';
import { houseWords, UNKNOWN_WORDS } from '../fleet/houseNow.js';

export function FleetIndicator() {
  const { view, push } = useNav();
  const house = useFleetSummary();
  const { playing, paused, total, title } = house;
  const lost = !total && house.unknown === 'lost';
  if (!total && !lost) return null;
  const words = lost ? UNKNOWN_WORDS : title ? <>{title}{paused > 0 && ' · Paused'}{playing > 0 && <span className="media-sr-only">, playing</span>}</> : houseWords(house);
  return (
    <Button
      variant="subtle"
      color="gray"
      size="sm"
      className={`media-house-indicator${playing || paused ? ' media-house-indicator--playback' : ''}`}
      leftSection={<span className={`media-house-dot${lost ? ' media-house-dot--unknown' : playing > 0 ? ' media-house-dot--playing' : ''}`} aria-hidden="true" />}
      data-testid="house-indicator"
      aria-current={view === 'devices' ? 'page' : undefined}
      onClick={() => push('devices', {})}
    >
      {/* One child for all the words: the label is a flex row, which drops the spaces between its parts. */}
      <span className="media-house-long">{words}</span>
      <span className="media-house-short" aria-hidden="true">{lost ? 'Not known' : `${total} on`}</span>
    </Button>
  );
}

export default FleetIndicator;
