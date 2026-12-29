// Where Read opens something, by the rule every play follows (playDestination.js): the screen that is chosen, else the
// one this browser usually reads on, else the signed-in person's own computer (a device with their name as `owner`),
// else here. A chosen screen that shows no pages is passed over, and so is a usual
// one that is not connected. A document sent to a screen opens there as a film does: the screen decides how it shows.
import { useCallback, useContext, useMemo } from 'react';
import { getUser } from '@/lib/auth.js';
import { CastTargetContext } from '../cast/CastTargetProvider.jsx';
import { useDispatch } from '../cast/useDispatch.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { canPlayOn, destinationLabels, readsDocuments } from './playDestination.js';
import { useHabits, usePlayDestination } from './usePlayDestination.js';

const DOCUMENT = Object.freeze({ mediaType: 'document' });
const HERE = Object.freeze({ targetIds: [], source: 'here', devices: [] });
const NO_AIM = Object.freeze([]);

/** A phone or tablet in the hand is read on; its owner's computer is not where they are. */
const isComputer = () => !!window.matchMedia?.('(hover: hover) and (pointer: fine)')?.matches;

/** The connected screen of this person's own computer, when its app shows pages. */
function ownScreen(devices, person, connected) {
  if (!person || !isComputer()) return HERE;
  const mine = (devices ?? []).filter((device) => device.type === 'browser' && device.owner === person && connected(device));
  return mine.length === 1 ? { targetIds: [mine[0].id], source: 'own', devices: mine } : HERE;
}

export function useReadDestination() {
  const { dispatchToTarget } = useDispatch();
  const fleet = useContext(FleetContext);
  const aimIds = useContext(CastTargetContext)?.targetIds ?? NO_AIM;
  // `here: false`: a new browser starts on This device, which is no choice about reading.
  const aimed = usePlayDestination({ here: false });
  const usual = usePlayDestination({ aimIds: NO_AIM, here: false });
  const { store, snapshot } = useHabits();
  const { recordPlay } = aimed;

  const where = useMemo(() => {
    const shows = ({ devices, targetIds }) => targetIds.length > 0 && devices.length === targetIds.length
      && devices.every((device) => canPlayOn(device, 'document') && readsDocuments(device, fleet?.registry?.byId));
    const chosen = aimIds.length > 0 ? aimed.destinationFor(DOCUMENT) : HERE;
    if (shows(chosen)) return chosen;
    const entryOf = (id) => fleet?.entries?.get?.(id);
    if (store.screenFor('document')) {
      const learned = usual.destinationFor(DOCUMENT);
      return shows(learned) && !learned.targetIds.some((id) => entryOf(id)?.offline === true) ? learned : HERE;
    }
    const own = ownScreen(fleet?.devices, getUser()?.username ?? getUser()?.sub, ({ id }) => !!entryOf(id) && entryOf(id).offline !== true);
    return shows(own) ? own : HERE;
  // `snapshot`: decide again when something new is learned.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aimIds, aimed, usual, store, snapshot, fleet?.devices, fleet?.registry?.byId, fleet?.entries]);

  const elsewhere = where.targetIds.length > 0;
  /** Sends it to the screen Read names. Resolves to the screens it was sent to. */
  const send = useCallback(async (document, title = null) => {
    await dispatchToTarget({ targetIds: where.targetIds, document, mode: 'fork', ...(title ? { title } : {}) });
    recordPlay(DOCUMENT, where.targetIds);
    return where.targetIds;
  }, [dispatchToTarget, recordPlay, where]);
  /** Reading here on purpose, with a screen on offer, counts as a choice too. */
  const choseHere = useCallback(() => recordPlay(DOCUMENT, []), [recordPlay]);

  return { elsewhere, label: elsewhere ? destinationLabels(where, { verb: 'Read' }).sentence : 'Read', send, choseHere };
}

export default useReadDestination;
