// The search opened for one device and one pick (a magnifier on Devices): "Pick for Den TV". While it is on, what plays
// goes to that device and what it can't take is left out. The lasting "Plays on" is not read or changed, and the pick
// teaches no habit. The shell holds it (MediaAppShell.jsx) until something is picked or the search is closed.
import { findDevice } from '../fleet/findDevice.js';
import { createContext, useContext } from 'react';
import { canPlayOn, deviceWords, isAudioOnlyDevice, readsDocuments } from '../habits/playDestination.js';
import { itemKind } from '../habits/mediaHabits.js';
import { deviceName } from '../fleet/deviceDisplay.js';
import { thisPage } from '../fleet/thisPage.js';
import { readingOf } from '../lib/reading.js';
import { isShowItem } from './showOn.js';

export const PickForContext = createContext(null);
/** The pick in progress, or null. `clear()` ends it, and never a newer one. Whatever sends something calls it. */
export const usePickFor = () => useContext(PickForContext);

const EVERYTHING = () => true;

/**
 * @param {{ deviceId: string, name?: string, returnFocusRef?: React.RefObject }|null} request
 * @param {{ devices?: object[], screens?: Map<string, object>, localId?: string }} house
 */
export function makePick(request, { devices = [], screens, localId = null }) {
  const deviceId = request?.deviceId;
  if (typeof deviceId !== 'string' || !deviceId) return null;
  const returnFocusRef = request.returnFocusRef ?? null;
  if (deviceId === localId) {
    const { name } = thisPage();
    return { deviceId, name, said: name.toLowerCase(), device: null, targetIds: [], here: true, takes: EVERYTHING, returnFocusRef };
  }
  const device = findDevice(devices, deviceId) ?? { id: deviceId };
  const words = deviceWords(device, screens);
  const name = request.name ?? deviceName(device);
  const takes = (kind) => canPlayOn(device, kind, words) && (kind !== 'document' || readsDocuments(device, screens));
  return { deviceId, name, said: name, device, soundOnly: isAudioOnlyDevice(device, words), targetIds: [deviceId], here: false, takes, returnFocusRef };
}

const kindFor = (item) => (isShowItem(item) ? 'video' : readingOf(item) ? 'document' : itemKind(item));

/** `items` without what the picked device can't take. */
export function itemsForPick(items, pick) {
  return pick ? items.filter((item) => pick.takes(kindFor(item))) : items;
}

/** What is left out for the picked device, in a sentence, or null. */
export function leftOutNote(pick) {
  if (!pick) return null;
  if (pick.soundOnly) return `Only things to listen to: ${pick.said} has no picture.`;
  if (!pick.takes('video')) return `Films and music are left out: ${pick.said} can’t play them.`;
  if (!pick.takes('document')) return `Magazines and comics are left out: ${pick.said} can’t show them.`;
  return null;
}
