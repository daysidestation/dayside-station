// Where Read opens something. A person at their own computer (a device with their name as `owner`, whose app shows pages)
// reads on it, whatever was chosen before: a screen picked for one article, or for films, never moves the button. With
// that app not running, Read opens here. Anyone else follows the rule every play follows (playDestination.js): the
// chosen screen, else the one this browser usually reads on, else here; one that shows no pages is passed over. While
// the chosen one cannot be named (its list is read, failed, or came without it), Read asks where.
import { useCallback, useContext, useMemo } from 'react';
import { getUser } from '@/lib/auth.js';
import { CastTargetContext } from '../cast/CastTargetProvider.jsx';
import { useDispatch } from '../cast/useDispatch.js';
import { usePickFor } from '../search/pickFor.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { AIM_UNKNOWN, canPlayOn, destinationLabels, deviceWords, ownComputer, readsDocuments } from './playDestination.js';
import { ITEM_VERBS } from '../shared/itemVerbs.js';
import { useHabits, usePlayDestination } from './usePlayDestination.js';

const DOCUMENT = Object.freeze({ mediaType: 'document' });
const HERE = Object.freeze({ targetIds: [], source: 'here', devices: [] });
const NO_AIM = Object.freeze([]);

const onMac = () => /Mac/.test(window.navigator?.platform ?? '');

/** @param {{ verb?: string }} [options] what the button says it does: "Read", or "Continue reading" */
export function useReadDestination({ verb = ITEM_VERBS.reading.verb } = {}) {
  const { dispatchToTarget } = useDispatch();
  const fleet = useContext(FleetContext);
  const pick = usePickFor();
  const chosenIds = useContext(CastTargetContext)?.targetIds ?? NO_AIM;
  const aimIds = pick?.targetIds ?? chosenIds;
  // `here: false`: a new browser starts on This device, which is no choice about reading.
  const aimed = usePlayDestination({ here: false });
  const usual = usePlayDestination({ aimIds: NO_AIM, here: false });
  const { snapshot } = useHabits();
  const { recordPlay } = aimed;

  const where = useMemo(() => {
    const shows = ({ devices, targetIds }) => targetIds.length > 0 && devices.length === targetIds.length
      && devices.every((device) => canPlayOn(device, 'document', deviceWords(device, fleet?.registry?.byId)) && readsDocuments(device, fleet?.registry?.byId));
    const isAway = (id) => { const entry = fleet?.entries?.get?.(id); return !entry || entry.offline === true; };
    // Searching for one device: there, or here when the pick is for this page.
    const chosen = aimIds.length > 0 ? aimed.destinationFor(DOCUMENT) : HERE;
    if (pick) return chosen.aimUnknown || shows(chosen) ? chosen : HERE;
    const own = ownComputer(fleet?.devices, getUser()?.username ?? getUser()?.sub);
    if (own) {
      const there = { targetIds: [own.id], source: 'own', devices: [own] };
      return shows(there) && !isAway(own.id) ? there : HERE;
    }
    if (chosen.aimUnknown || shows(chosen)) return chosen;
    const learned = usual.destinationFor(DOCUMENT);
    return shows(learned) && !learned.devices.some(({ id }) => fleet?.entries?.get?.(id)?.offline === true) ? learned : HERE;
  // `snapshot`: decide again when something new is learned.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, aimIds, aimed, usual, snapshot, fleet?.devices, fleet?.registry?.byId, fleet?.entries]);

  const elsewhere = where.targetIds.length > 0;
  /** Sends it to the screen Read names. Resolves to the screens it was sent to. */
  const send = useCallback(async (document, title = null) => {
    await dispatchToTarget({ targetIds: where.targetIds, document, mode: 'fork', ...(title ? { title } : {}) });
    recordPlay(DOCUMENT, where.targetIds);
    pick?.clear();
    return where.targetIds;
  }, [dispatchToTarget, recordPlay, where, pick]);
  /** Reading here on purpose, with a screen on offer, counts as a choice too. */
  const choseHere = useCallback(() => recordPlay(DOCUMENT, []), [recordPlay]);

  const asks = where === AIM_UNKNOWN;
  const label = asks ? `${verb} on…` : !elsewhere ? verb
    : where.source === 'own' && onMac() ? `${verb} on your Mac` : destinationLabels(where, { verb }).sentence;
  return { elsewhere, asks, label, send, choseHere };
}

export default useReadDestination;
