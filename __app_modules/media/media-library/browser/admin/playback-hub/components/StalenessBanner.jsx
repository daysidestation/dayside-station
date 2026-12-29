import React from 'react';
import { Callout } from '#frontend/lib/ui/Callout.jsx';

/**
 * StalenessBanner — visible only when the live status feed is stale.
 * Shows above the device cards so the operator knows the "BT ✓ / idle / 45/75"
 * info under each card may not reflect reality.
 *
 * Props:
 *   isStale:              boolean - from useStaleness
 *   secondsSinceUpdate:   number | null - from useStaleness
 */
export function StalenessBanner({ isStale, secondsSinceUpdate }) {
  if (!isStale) return null;
  const detail = secondsSinceUpdate == null
    ? 'no snapshot received yet'
    : `last update ${secondsSinceUpdate}s ago`;
  return (
    <Callout tone="warning">
      <strong>Live updates paused.</strong> The cards below may be out of date: {detail}.
    </Callout>
  );
}

export default StalenessBanner;
