import { daysideApiResponse } from '../api.mjs';
import { readSnapshot } from '../../../../shared/contracts/device-activity/registry.mjs';

/**
 * Reads one device's DeviceSnapshot. Every browser view of another device reads through here.
 *
 * - `summary(since)` is what the device has on now. With `since` (a revision) the station answers when that changes.
 * - `rows(view, revision)` is every row of the `detail` (activities) or `extended` (queue items) view, over its
 *   pages, all of one revision. `last` is its last page.
 *
 * A failed read throws with the answer's `status`; 409 when the device moved on to another revision meanwhile.
 */
export function deviceActivityReader(deviceId, { signal } = {}) {
  const path = `/api/v1/device/${encodeURIComponent(deviceId)}/activities?version=1`;
  const fail = (message, status) => Object.assign(new Error(message), { status });
  const get = async query => {
    const response = await daysideApiResponse(path + query, { signal, withContentType: false });
    if (!response.ok) throw fail('Activity read failed', response.status);
    const page = await response.json();
    if (page.deviceId !== deviceId || page.version !== 1) throw new Error('Unexpected device snapshot');
    return page;
  };
  return {
    summary: async since => readSnapshot(await get(since == null ? '' : `&since=${since}`)),
    async rows(view, revision) {
      const field = view === 'extended' ? 'items' : 'activities';
      const rows = [];
      let last;
      do {
        last = await get(`&view=${view}&revision=${revision}${last ? `&cursor=${encodeURIComponent(last.cursor)}` : ''}`);
        if (last.revision !== revision) throw fail('Activity revision changed', 409);
        rows.push(...last[field]);
        if (last.cursor != null && (!last[field].length || Number(last.cursor) !== rows.length)) throw new Error('Invalid cursor');
      } while (last.cursor != null);
      return { rows, last };
    },
  };
}
