// shell/PeekLastOn.jsx
// A screen with nothing on: what it last played and when, beside its state,
// so the Remote answers "what was on here?" before any list is read. It is
// the first row of the screen's own Played earlier read (the same request,
// shared), shown as a fact; the list keeps the row and its actions.
import React, { useState } from 'react';
import { normalizeImageUrl } from '../../../../../frontend/src/lib/api.mjs';
import { useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { playedEarlierPath } from "../household/householdApi.js";
import { playedAtLabel, readableTitle } from "../household/householdModel.js";
import { householdResourceLogger } from "../household/useHousehold.js";

// Played earlier's own first page (household/PlayedEarlier.jsx FIRST_PAGE), so
// the two read one request. A different size only costs a second read.
const FIRST_PAGE = 10;

/** The last play of a screen, or null while unknown or when it has none. */
export function useLastPlayed(deviceId) {
  const path = deviceId ? playedEarlierPath(deviceId, { limit: FIRST_PAGE }) : null;
  const { data } = useApiResource(path, { swr: true, label: 'media-played-earlier', logger: householdResourceLogger });
  const row = Array.isArray(data?.items) ? data.items[0] ?? null : null;
  return row?.contentId ? row : null;
}

export function PeekLastOnArt({ row }) {
  const [failed, setFailed] = useState(null);
  if (!row?.thumbnail || failed === row.thumbnail) return null;
  return (
    <img className="np-art np-art--remote" data-testid="peek-last-art" src={normalizeImageUrl(row.thumbnail)} alt=""
      onError={() => setFailed(row.thumbnail)} />
  );
}

export function PeekLastOnLine({ row, label = 'Last on' }) {
  if (!row) return null;
  const when = playedAtLabel(row.startedAt ?? row.localTime);
  return (
    <div className="peek-last" data-testid="peek-last-on">
      <span className="peek-last-label">{label}</span>
      <span className="peek-last-title">{readableTitle(row)}</span>
      {when && <span className="peek-last-when">{when}</span>}
    </div>
  );
}
