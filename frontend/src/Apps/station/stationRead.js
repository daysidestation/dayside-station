import { dataOutcome } from '../../lib/ui/dataOutcome.js';

export const denied = error => [401, 403].includes(error?.status);

// A malformed successful response is a failed read, never a confirmed empty list.
export function stationRead({ loading, error }, items) {
  const known = !denied(error) && Array.isArray(items);
  return {
    outcome: dataOutcome({ data: known ? items : null, loading, error: error || !loading }),
    refreshing: known && Boolean(loading),
    refreshFailed: known && Boolean(error),
  };
}
