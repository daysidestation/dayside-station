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
 * @returns {{ batteryAt?: string, batteryIsNew?: true }} `batteryAt`: ISO time, missing when it cannot be known.
 *   `batteryIsNew`: `next` is the very capture the save was made in, so what followed it is at most the time of one
 *   autosave. Times cannot say that: a device with a slow clock gives a later capture the same one.
 */
export function inGameSave(latest, before, next) {
  if (next.kind !== 'save' || !latest?.artifacts.battery || !next.artifacts.battery) return {};
  const rested = isSameSave(before, latest);
  if (!isSameSave(latest, next)) return rested ? { batteryAt: progressTime(next), batteryIsNew: true } : {};
  if (latest.batteryAt) return { batteryAt: latest.batteryAt };
  return latest.kind === 'save' && before?.artifacts.battery && !rested ? { batteryAt: progressTime(latest) } : {};
}
