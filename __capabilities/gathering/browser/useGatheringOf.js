import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebSocketSubscription } from '#frontend/hooks/useWebSocket.js';
import { lookInto, openGatherings } from './gatheringDesk.js';
import { GATHERING_POLL_MS, GATHERING_TOPIC } from './useGathering.js';

/**
 * For a screen that somebody is known to use, such as a piano: the gathering that has this person in it, as
 * `{ id, lookAgain }`. `id` is null while there is none. It stays the same until `lookAgain()`, for when that one is over.
 *
 * The list of open gatherings has no names, so the screen comes in to each one without a person, once, to see who is there.
 *
 * @param {{person: string|null, screenId: string|null}} options  nothing is asked while one of them is missing
 */
export function useGatheringOf({ person, screenId }) {
  const [found, setFound] = useState(null);
  const visits = useRef(new Map());
  const id = found?.person === person ? found.id : null;
  const looking = Boolean(person && screenId) && !id;

  const looks = useRef(null);
  const look = useCallback(() => {
    looks.current ??= (async () => {
      const open = await openGatherings();
      for (const known of visits.current.keys()) if (open && !open.includes(known)) visits.current.delete(known);
      for (const each of open ?? []) {
        const { gathering, visit } = await lookInto(each, { visit: visits.current.get(each), screenId });
        if (visit) visits.current.set(each, visit);
        if (gathering?.attendees.some(row => row.person === person)) { setFound({ person, id: each }); return; }
      }
    })().finally(() => { looks.current = null; });
  }, [person, screenId]);

  useEffect(() => {
    if (!looking) return undefined;
    look();
    const timer = setInterval(look, GATHERING_POLL_MS);
    return () => clearInterval(timer);
  }, [looking, look]);
  useWebSocketSubscription(GATHERING_TOPIC, () => { if (looking) look(); }, [looking, look]);
  return { id, lookAgain: useCallback(() => setFound(null), []) };
}
