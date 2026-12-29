import { ActivityView } from '../fleet/ActivityView.jsx';
// frontend/src/modules/Media/shell/FleetIndicator.jsx
// Shared house playback summary; opens the canonical Fleet view. Nothing
// playing anywhere reads as nothing at all: the indicator hides at 0 (the
// Devices destination is always one tap away), otherwise "N playing" with a
// small dot, at the same height as the other header controls. Old activity is
// counted in the same words, muted and with a hollow dot, so nothing moves.
import React from 'react';
import { Button } from '@mantine/core';
import { useNav } from "./NavProvider.jsx";
import { useFleetSummary } from "../fleet/useFleetSummary.js";

export function FleetIndicator() {
  const { view, push } = useNav();
  const { playing, paused, live = [], old = false } = useFleetSummary();
  const parts = [];
  if (playing > 0) parts.push(`${playing} playing`);
  if (paused > 0) parts.push(`${paused} paused`);
  if (!live.length && parts.length === 0) return null;
  const summary = parts.join(', ');
  return (
    <Button
      variant="subtle"
      color="gray"
      size="sm"
      className={`media-house-indicator${old ? ' media-house-indicator--old' : ''}`}
      title={old ? 'Out of date' : undefined}
      leftSection={<span className={`media-house-dot${playing > 0 ? ' media-house-dot--playing' : ''}`} aria-hidden="true" />}
      data-testid="house-indicator"
      aria-current={view === 'fleet' ? 'page' : undefined}
      onClick={() => push('fleet', {})}
    >
      {live.length === 1 && <ActivityView snapshot={live[0]} compact />}
      {live.length > 1 && live.length + ' active devices'}
      {live.length > 0 && summary && ' · '}
      {summary}
    </Button>
  );
}

export default FleetIndicator;
