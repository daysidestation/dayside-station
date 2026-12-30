/**
 * When progress was made, which is not when it arrived: a device without a connection keeps its saves and sends them
 * later. The device says when it captured each one (`capturedAt`). Its clock may be wrong, so the server keeps that
 * time between the save before it and now. `createdAt` stays the time of arrival, and puts the saves in order.
 *
 * @typedef {{ kind: string, createdAt: string, capturedAt?: string }} Timed
 */

/**
 * @param {Timed} record
 * @returns {string|null} ISO time, or null when nobody knows: a save that was moved here says only when it was moved
 */
export const progressTime = (record) => record.capturedAt ?? (record.kind === 'save' ? record.createdAt : null);

/**
 * @param {object} input
 * @param {unknown} input.claimed        what the device says
 * @param {Timed|null} input.latest      the save it builds on
 * @param {string} input.now             ISO time
 * @returns {string} ISO time
 */
export function captureTime({ claimed, latest, now }) {
  const arrival = Date.parse(now);
  const said = typeof claimed === 'string' ? Date.parse(claimed) : NaN;
  if (Number.isNaN(said)) return now;
  // Whoever put a save back, or started a new game, did that when it arrived.
  const before = latest ? Date.parse(latest.kind === 'save' ? progressTime(latest) : latest.createdAt) : -Infinity;
  return new Date(Math.min(arrival, Math.max(before, said))).toISOString();
}
