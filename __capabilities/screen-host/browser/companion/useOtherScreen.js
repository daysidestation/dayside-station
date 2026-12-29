import { useEffect, useState } from 'react';
import { deviceActivityReader } from '../../../../frontend/src/lib/deviceActivity/readDeviceActivity.js';
import { readSnapshot } from '../../../../shared/contracts/device-activity/registry.mjs';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { readActivity } from './companionView.js';

const AGAIN_MS = 100;
const FAILED_MS = 3000;
const REFUSED_MS = 30_000;
/** A list edited behind the same item is read again this often. */
const QUEUE_MS = 30_000;
/** A new item can be reported before the list it stands in: the list is asked for again, this often and this many times. */
const LIST_AGAIN_MS = 1000;
const LIST_TRIES = 6;

const DETAILED = ['game.session', 'reading.session'];
/** What is on. A game's scores and a document's pages are in the detailed view alone; the short one still says what it is. */
async function primaryOf(snapshot, reader) {
  const entry = snapshot.activities.find(row => row.primary);
  if (!DETAILED.includes(entry?.schema)) return entry;
  try {
    const { rows, last } = await reader.rows('detail', snapshot.revision);
    return readSnapshot({ ...last, activities: rows }).activities.find(row => row.id === entry.id) ?? entry;
  } catch { return entry; }
}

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
    const reader = deviceActivityReader(deviceId, { signal });
    let timer = null;
    let failing = false;
    let last = null; // { revision, observedAt, seenAt }
    let list = { key: null, readAt: 0, items: [] };
    let shown = null; // { activity, seenAt, readAt }
    let missing = { key: null, tries: 0 };
    const listWanted = () => missing.key !== null && missing.tries < LIST_TRIES;
    const take = async snapshot => {
      const now = Date.now();
      const restarted = last && snapshot.revision < last.revision;
      const same = last && !restarted && snapshot.revision === last.revision;
      if (same && !listWanted()) return;
      if (!same) {
        const primary = await primaryOf(snapshot, reader);
        if (signal.aborted) return;
        const newer = !last || restarted || snapshot.observedAt !== last.observedAt;
        last = { revision: snapshot.revision, observedAt: snapshot.observedAt, seenAt: newer ? now : last.seenAt };
        shown = { activity: readActivity(primary), seenAt: last.seenAt, readAt: now };
      }
      const { activity } = shown;
      const key = activity?.item ? `${activity.id}:${activity.item.queueItemId ?? activity.item.contentId}` : null;
      const put = () => setFrame({ ...shown, items: key ? list.items.filter(row => row.activityId === activity.id) : [] });
      if (!same) put();
      if (missing.key !== key) missing = { key: null, tries: 0 };
      if (!key || (key === list.key && now - list.readAt < QUEUE_MS && !listWanted())) return;
      try {
        const items = (await reader.rows('extended', snapshot.revision)).rows;
        list = { key, readAt: now, items };
        const found = listAround(activity, items.filter(row => row.activityId === activity.id)).position !== null;
        missing = found ? { key: null, tries: 0 } : { key, tries: missing.tries + 1 };
        if (!signal.aborted) put();
      } catch { missing = { key, tries: missing.tries + 1 }; /* The page is right without its list. */ }
    };
    const turn = async () => {
      let wait = AGAIN_MS;
      try {
        await take(await reader.summary(listWanted() ? undefined : last?.revision));
        if (listWanted()) wait = LIST_AGAIN_MS;
        failing = false;
      } catch (error) {
        if (signal.aborted) return;
        const refused = [401, 403, 404].includes(error.status);
        wait = refused ? REFUSED_MS : FAILED_MS;
        if (refused) { last = null; shown = null; setFrame(null); }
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
