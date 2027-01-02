import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebSocketSubscription } from '#frontend/hooks/useWebSocket.js';
import { lookInto, openGatherings } from './gatheringDesk.js';
import { holdsSeat, isInProgress } from './inProgress.js';
import { GATHERING_POLL_MS, GATHERING_TOPIC } from './useGathering.js';

const isIn = (gathering, person) => Boolean(gathering?.attendees.some(row => row.person === person));

/**
 * For a screen that somebody is known to use, such as a piano: the gathering to follow for this person.
 *
 * It stays in a gathering while something is in progress there with this person (`isInProgress`). Otherwise it goes to the
 * newest one where something is. When there is none, it stays where they hold a seat, or goes to where they hold one, or
 * else to the newest one they are in. A person can be in an old one that everybody left, so the others are looked at again
 * and again until something is in progress.
 *
 * The list of open gatherings has no names, so the screen comes in to each one without a person, once, to see who is there.
 *
 * @param {Object} options  nothing is asked while `person` or `screenId` is missing
 * @param {string|null} options.person
 * @param {string|null} options.screenId
 * @returns {{id: string|null, read: (gathering: Object) => void, lookAgain: () => void}}  `read` takes every snapshot of the
 *   gathering that is followed. `lookAgain` is for when that one is over
 */
export function useGatheringOf({ person, screenId }) {
  const [found, setFound] = useState(null);
  const id = found?.person === person ? found.id : null;
  const following = useRef(id);
  following.current = id;
  /** id → the visit of this screen without a person, and id → what was last seen there */
  const visits = useRef(new Map()), seen = useRef(new Map());

  const looks = useRef(null);
  const look = useCallback(() => {
    const isBusy = each => isInProgress(seen.current.get(each), person);
    const isSeated = each => holdsSeat(seen.current.get(each), person);
    const pick = async () => {
      const here = following.current;
      if (here && isBusy(here)) return;
      const open = await openGatherings();
      if (!open) return;
      for (const known of [visits.current, seen.current]) for (const each of known.keys()) if (!open.includes(each)) known.delete(each);
      for (const each of open) {
        // Looking into the one that is followed would put this screen's own visit out.
        if (each === following.current) continue;
        const { gathering, visit } = await lookInto(each, { visit: visits.current.get(each), screenId });
        if (visit) visits.current.set(each, visit);
        if (gathering) seen.current.set(each, gathering);
      }
      // Somebody else may have come to this screen in the meantime, or a game may have begun here.
      if (following.current !== here || (here && isBusy(here))) return;
      const mine = open.filter(each => isIn(seen.current.get(each), person));
      const best = mine.find(isBusy) ?? (here && isSeated(here) ? here : mine.find(isSeated) ?? mine[0]);
      if (best && best !== here) setFound({ person, id: best });
    };
    looks.current ??= pick().finally(() => { looks.current = null; });
  }, [person, screenId]);

  const active = Boolean(person && screenId);
  useEffect(() => {
    if (!active) return undefined;
    look();
    const timer = setInterval(look, GATHERING_POLL_MS);
    return () => clearInterval(timer);
  }, [active, id, look]);
  useWebSocketSubscription(GATHERING_TOPIC, message => { if (active && message?.id !== id) look(); }, [active, id, look]);
  return {
    id,
    read: useCallback(gathering => { seen.current.set(gathering.id, gathering); }, []),
    lookAgain: useCallback(() => setFound(null), []),
  };
}
