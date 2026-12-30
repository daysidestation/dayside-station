import { progressTime } from './captureTime.mjs';

/**
 * When a person last saved inside the game itself, as far as the captures of it show.
 *
 * Every capture holds the game's own save as it is at that moment, so its time says when it was captured, not when
 * the person saved. The save was made in the capture that first holds other bytes. That is only known when the
 * bytes rested before or after: some games write to the same memory all the time, and their captures all differ.
 *
 * @typedef {{ kind: string, createdAt: string, capturedAt?: string, batteryAt?: string, artifacts: { battery: { hash: string }|null } }} Capture
 */
const isSameSave = (a, b) => Boolean(a?.artifacts.battery && b?.artifacts.battery) && a.artifacts.battery.hash === b.artifacts.battery.hash;

/**
 * @param {Capture|null|undefined} latest  the save the next one builds on
 * @param {Capture|null|undefined} before  the save before that
 * @param {Capture} next
 * @returns {string|null} ISO time, or null when it cannot be known
 */
export function inGameSaveTime(latest, before, next) {
  if (next.kind !== 'save' || !latest?.artifacts.battery || !next.artifacts.battery) return null;
  const rested = isSameSave(before, latest);
  if (!isSameSave(latest, next)) return rested ? progressTime(next) : null;
  if (latest.batteryAt) return latest.batteryAt;
  return latest.kind === 'save' && before?.artifacts.battery && !rested ? progressTime(latest) : null;
}
