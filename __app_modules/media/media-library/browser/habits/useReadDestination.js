// Where Read opens something. A person at their own computer (a device with their name as `owner`, whose app shows pages)
// reads on it, whatever was chosen before: a screen picked for one article, or for films, never moves the button. With
// that app not running, Read opens here. Anyone else follows the rule every play follows (playDestination.js): the
// chosen screen, else the one this browser usually reads on, else here; one that shows no pages is passed over.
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

/** This person's own computer, when they are at one: the device, or null. */
function ownComputer(devices, person) {
  if (!person || !isComputer()) return null;
  const mine = (devices ?? []).filter((device) => device.type === 'browser' && device.owner === person);
  return mine.length === 1 ? mine[0] : null;
}

const onMac = () => /Mac/.test(window.navigator?.platform ?? '');

export function useReadDestination() {
  const { dispatchToTarget } = useDispatch();
  const fleet = useContext(FleetContext);
  const aimIds = useContext(CastTargetContext)?.targetIds ?? NO_AIM;
  // `here: false`: a new browser starts on This device, which is no choice about reading.
  const aimed = usePlayDestination({ here: false });
  const usual = usePlayDestination({ aimIds: NO_AIM, here: false });
  const { snapshot } = useHabits();
  const { recordPlay } = aimed;

  const where = useMemo(() => {
    const shows = ({ devices, targetIds }) => targetIds.length > 0 && devices.length === targetIds.length
      && devices.every((device) => canPlayOn(device, 'document') && readsDocuments(device, fleet?.registry?.byId));
    const isAway = (id) => { const entry = fleet?.entries?.get?.(id); return !entry || entry.offline === true; };
    const own = ownComputer(fleet?.devices, getUser()?.username ?? getUser()?.sub);
    if (own) {
      const there = { targetIds: [own.id], source: 'own', devices: [own] };
      return shows(there) && !isAway(own.id) ? there : HERE;
    }
    const chosen = aimIds.length > 0 ? aimed.destinationFor(DOCUMENT) : HERE;
    if (shows(chosen)) return chosen;
    const learned = usual.destinationFor(DOCUMENT);
    return shows(learned) && !learned.targetIds.some((id) => fleet?.entries?.get?.(id)?.offline === true) ? learned : HERE;
  // `snapshot`: decide again when something new is learned.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aimIds, aimed, usual, snapshot, fleet?.devices, fleet?.registry?.byId, fleet?.entries]);

  const elsewhere = where.targetIds.length > 0;
  /** Sends it to the screen Read names. Resolves to the screens it was sent to. */
  const send = useCallback(async (document, title = null) => {
    await dispatchToTarget({ targetIds: where.targetIds, document, mode: 'fork', ...(title ? { title } : {}) });
    recordPlay(DOCUMENT, where.targetIds);
    return where.targetIds;
  }, [dispatchToTarget, recordPlay, where]);
  /** Reading here on purpose, with a screen on offer, counts as a choice too. */
  const choseHere = useCallback(() => recordPlay(DOCUMENT, []), [recordPlay]);

  const label = !elsewhere ? 'Read'
    : where.source === 'own' && onMac() ? 'Read on your Mac' : destinationLabels(where, { verb: 'Read' }).sentence;
  return { elsewhere, label, send, choseHere };
}

export default useReadDestination;
