import { useEffect, useState } from 'react';
import { daysideApiResponse } from '../../../../frontend/src/lib/api.mjs';
import { readSnapshot } from '../../../../shared/contracts/device-activity/registry.mjs';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { readActivity } from './companionView.js';

const AGAIN_MS = 100;
const FAILED_MS = 3000;
const REFUSED_MS = 30_000;
/** A list edited behind the same item is read again this often. */
const QUEUE_MS = 30_000;

/** Where the current item stands in the list, and what follows. The item may be missing from the list. */
export function listAround(activity, items = []) {
  const item = activity?.item;
  const at = items.findIndex(row => (item?.queueItemId ? row.queueItemId === item.queueItemId : row.contentId === item?.contentId));
  return at < 0 ? { position: null, total: null, next: [] } : { position: at + 1, total: items.length, next: items.slice(at + 1) };
}

/**
 * What another screen says it has on, read from its DeviceSnapshot while `enabled`.
 * @returns {{ activity: object|null, seenAt: number, readAt: number, items: object[] }|null} `seenAt` is when a newer
 *   report last came in, by this screen's clock; `readAt` when the position in it was read
 */
export function useOtherScreen(deviceId, enabled) {
  const [frame, setFrame] = useState(null);
  useEffect(() => {
    setFrame(null);
    if (!enabled || !deviceId) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const path = `/api/v1/device/${encodeURIComponent(deviceId)}/activities?version=1`;
    let timer = null;
    let failing = false;
    let last = null; // { revision, observedAt, seenAt }
    let list = { key: null, readAt: 0, items: [] };
    const get = async query => {
      const response = await daysideApiResponse(path + query, { signal, withContentType: false });
      if (!response.ok) throw Object.assign(new Error('Snapshot read failed'), { status: response.status });
      return response.json();
    };
    const readList = async revision => {
      const items = [];
      let cursor = null;
      do {
        const page = await get(`&view=extended&revision=${revision}${cursor == null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
        if (page.revision !== revision || !Array.isArray(page.items) || (page.cursor != null && !page.items.length)) throw new Error('Unexpected list');
        items.push(...page.items);
        cursor = page.cursor ?? null;
      } while (cursor != null);
      return items;
    };
    const take = async snapshot => {
      const now = Date.now();
      const restarted = last && snapshot.revision < last.revision;
      if (last && !restarted && snapshot.revision === last.revision) return;
      const newer = !last || restarted || snapshot.observedAt !== last.observedAt;
      last = { revision: snapshot.revision, observedAt: snapshot.observedAt, seenAt: newer ? now : last.seenAt };
      const { seenAt } = last;
      const activity = readActivity(snapshot.activities.find(entry => entry.primary));
      const key = activity?.item ? `${activity.id}:${activity.item.queueItemId ?? activity.item.contentId}` : null;
      const put = () => setFrame({ activity, seenAt, readAt: now, items: key ? list.items.filter(row => row.activityId === activity.id) : [] });
      put();
      if (!key || (key === list.key && now - list.readAt < QUEUE_MS)) return;
      try {
        list = { key, readAt: now, items: await readList(snapshot.revision) };
        if (!signal.aborted) put();
      } catch { /* The page is right without its list. A list that moved on meanwhile is read with the next report. */ }
    };
    const turn = async () => {
      let wait = AGAIN_MS;
      try {
        const snapshot = readSnapshot(await get(last ? `&since=${last.revision}` : ''));
        if (snapshot.deviceId !== deviceId) throw new Error('Unexpected device');
        await take(snapshot);
        failing = false;
      } catch (error) {
        if (signal.aborted) return;
        const refused = [401, 403, 404].includes(error.status);
        wait = refused ? REFUSED_MS : FAILED_MS;
        if (refused) { last = null; setFrame(null); }
        if (!failing) getLogger().child({ component: 'screen-companion' }).warn('screen.companion.unread', { deviceId, status: error.status ?? null, error: error.message });
        failing = true;
      }
      if (!signal.aborted) timer = setTimeout(turn, wait);
    };
    void turn();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [deviceId, enabled]);
  return frame;
}
