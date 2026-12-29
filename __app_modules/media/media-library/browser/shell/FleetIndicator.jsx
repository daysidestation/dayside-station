import { ActivityView } from '../fleet/ActivityView.jsx';
// frontend/src/modules/Media/shell/FleetIndicator.jsx
// Shared house playback summary; opens the canonical Fleet view. Nothing
// playing anywhere reads as nothing at all: the indicator hides at 0 (the
// Devices destination is always one tap away), otherwise "N playing" with a
// small dot, at the same height as the other header controls. Old activity is
// still counted, and says that it is old. It is muted, and the dot is hollow
// when nothing fresh is counted beside it.
import React from 'react';
import { Button } from '@mantine/core';
import { useNav } from "./NavProvider.jsx";
import { useFleetSummary } from "../fleet/useFleetSummary.js";

export function FleetIndicator() {
  const { view, push } = useNav();
  const { playing, paused, live = [], old = 0 } = useFleetSummary();
  const parts = [];
  if (playing > 0) parts.push(`${playing} playing`);
  if (paused > 0) parts.push(`${paused} paused`);
  if (!live.length && parts.length === 0) return null;
  const summary = parts.join(', ');
  const allOld = live.length > 0 && old === live.length;
  const inUse = live.length === 1 ? <ActivityView snapshot={live[0]} compact /> : live.length > 1 && <>
    {allOld && <span className="media-sr-only">Out of date: </span>}
    {live.length} active devices
    {old > 0 && !allOld && <span className="media-sr-only"> ({old} out of date)</span>}
  </>;
  return (
    <Button
      variant="subtle"
      color="gray"
      size="sm"
      className={`media-house-indicator${allOld && !summary ? ' media-house-indicator--old' : ''}`}
      leftSection={<span className={`media-house-dot${playing > 0 ? ' media-house-dot--playing' : ''}`} aria-hidden="true" />}
      data-testid="house-indicator"
      aria-current={view === 'fleet' ? 'page' : undefined}
      onClick={() => push('fleet', {})}
    >
      {/* One child: the label is a flex row, which drops the spaces between its parts. */}
      <span>
        {allOld ? <span className="media-house-old">{inUse}</span> : inUse}
        {live.length > 0 && summary && ' · '}
        {summary}
      </span>
    </Button>
  );
}

export default FleetIndicator;
