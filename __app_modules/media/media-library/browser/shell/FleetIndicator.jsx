import { ActivityView } from '../fleet/ActivityView.jsx';
// frontend/src/modules/Media/shell/FleetIndicator.jsx
// Shared house playback summary; opens the canonical Fleet view. Nothing
// playing anywhere reads as nothing at all: the indicator hides at 0 (the
// Devices destination is always one tap away), otherwise what is on, with a
// small dot, at the same height as the other header controls. What is old is
// still counted, and says that it is old. It is muted, and the dot is hollow
// when nothing fresh is counted beside it. Where the header has no room for a
// title it says "2 on" instead (MediaShell.scss), under the same name.
import React from 'react';
import { Button } from '@mantine/core';
import { useNav } from "./NavProvider.jsx";
import { useFleetSummary } from "../fleet/useFleetSummary.js";

export function FleetIndicator() {
  const { view, push } = useNav();
  const { playing, paused, live = [], old = 0, onNow = 0, onBefore = 0 } = useFleetSummary();
  const parts = [];
  if (playing > 0) parts.push(`${playing} playing`);
  if (paused > 0) parts.push(`${paused} paused`);
  if (!onNow && !onBefore) return null;
  const summary = parts.join(', ');
  // Without the activity reads (nobody is signed in) an old report of playback still counts.
  const devices = live.length || (summary ? 0 : onNow || onBefore);
  const allOld = devices > 0 && (live.length ? old === live.length : !onNow);
  const inUse = live.length === 1 ? <ActivityView snapshot={live[0]} compact /> : devices > 0 && <>
    {allOld && <span className="media-sr-only">Out of date: </span>}
    {devices} active {devices === 1 ? 'device' : 'devices'}
    {old > 0 && !allOld && <span className="media-sr-only"> ({old} out of date)</span>}
  </>;
  return (
    <Button
      variant="subtle"
      color="gray"
      size="sm"
      className={`media-house-indicator${allOld && !summary ? ' media-house-indicator--old' : ''}${summary ? ' media-house-indicator--playback' : ''}`}
      leftSection={<span className={`media-house-dot${playing > 0 ? ' media-house-dot--playing' : ''}`} aria-hidden="true" />}
      data-testid="house-indicator"
      aria-current={view === 'fleet' ? 'page' : undefined}
      onClick={() => push('fleet', {})}
    >
      {/* One child for all the words: the label is a flex row, which drops the spaces between its parts. */}
      <span className="media-house-long">
        {allOld ? <span className="media-house-old">{inUse}</span> : inUse}
        {devices > 0 && summary && ' · '}
        {summary}
      </span>
      <span className="media-house-short" aria-hidden="true">{onNow || onBefore} on</span>
    </Button>
  );
}

export default FleetIndicator;
