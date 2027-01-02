// shell/PeekLastOn.jsx
// A screen with nothing on: what it last played and when, beside its state,
// so the Remote answers "what was on here?" before any list is read. It is
// the first row of the screen's own Played earlier read (the same request,
// shared), shown as a fact; the list keeps the row and its actions.
import React from 'react';
import { CoverArt, CoverArtShape } from "../shared/CoverArt.jsx";
import { SkeletonText } from '@/lib/ui';
import { useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { READ_WAIT_MS, useOverdue } from "../fleet/useConnection.js";
import { playedEarlierPath } from "../household/householdApi.js";
import { playedAtLabel, readableTitle } from "../household/householdModel.js";
import { householdResourceLogger } from "../household/useHousehold.js";

// Played earlier's own first page (household/PlayedEarlier.jsx FIRST_PAGE), so
// the two read one request. A different size only costs a second read.
const FIRST_PAGE = 10;

/** The last play of a screen: `row` is null when it has none or could not be read, `loading` until that is known. */
export function useLastPlay(deviceId) {
  const path = deviceId ? playedEarlierPath(deviceId, { limit: FIRST_PAGE }) : null;
  const { data, loading } = useApiResource(path, { swr: true, label: 'media-played-earlier', logger: householdResourceLogger });
  const row = Array.isArray(data?.items) ? data.items[0] ?? null : null;
  const waiting = loading && !data;
  const overdue = useOverdue(waiting, path, READ_WAIT_MS);
  return { row: row?.contentId ? row : null, loading: waiting && !overdue };
}

export const useLastPlayed = (deviceId) => useLastPlay(deviceId).row;

/** Its picture and its line while they are read, in the space they will take. */
export function PeekLastArtShape({ className = 'np-art np-art--remote' }) {
  return <CoverArtShape alone className={className} />;
}
export function PeekLastLineShape() {
  return <div className="peek-last" aria-hidden="true"><SkeletonText width="16em" /></div>;
}

export function PeekLastOnArt({ row }) {
  if (!row?.thumbnail) return null;
  return <CoverArt alone item={row} iconSize={32} className="np-art np-art--remote" imgTestId="peek-last-art" />;
}

export function PeekLastOnLine({ row, label = 'Last on' }) {
  if (!row) return null;
  const when = playedAtLabel(row.startedAt ?? row.localTime);
  return (
    <div className="peek-last" data-testid="peek-last-on">
      <span className="peek-last-label">{label}</span>
      <span className="peek-last-title" title={readableTitle(row)}>{readableTitle(row)}</span>
      {when && <span className="peek-last-when">{when}</span>}
    </div>
  );
}
