/**
 * Two screens can share a room, and then only one of them has the sound: the one in charge.
 * These answer for a computer that is about to share. A station that does not know, or does not
 * answer, rules nothing out.
 */
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

const pairOf = ({ id }) => DaysideAPI(`api/v1/device/${encodeURIComponent(id)}/pair`).catch(() => null);
const follows = pair => pair?.paired === true && pair.lead === false;

/** `screens` without those that only go along with another. */
export async function screensInCharge(screens) {
  const pairs = await Promise.all(screens.map(pairOf));
  return screens.filter((_, index) => !follows(pairs[index]));
}

/** `screen`, or the one that has taken charge of its room since it was listed. */
export async function inChargeNow(screen, screens) {
  const pair = await pairOf(screen);
  return (follows(pair) && screens.find(({ id }) => id === pair.other)) || screen;
}
