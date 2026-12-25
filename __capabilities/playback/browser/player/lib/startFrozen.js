/**
 * A start that reports `playing` and never leaves 0:00.
 *
 * The startup deadline guards a start that produced no progress at all; the stall ladder guards a
 * player flagged waiting or stalled. A start that fired `playing` and then never moved is neither,
 * and its black frame carried no overlay (2026-12: living-room TV, office, garage). The watch in
 * useMediaResilience retries the stream once through the recovery ledger and shows "Starting…"
 * while it waits.
 */

/** Frozen at the start this long, with nothing arriving, before the one retry. */
export const START_FROZEN_RETRY_MS = 15_000;
/** Frozen this long before the honest "Starting…" replaces the black frame (a normal start is not flashed at). */
export const START_FROZEN_OVERLAY_MS = 3_000;
export const START_FROZEN_POLL_MS = 1_000;
/** The clock counts as moved past this. Mirrors the health sample's advance epsilon. */
export const START_FROZEN_EPSILON_SEC = 0.05;

/**
 * Paths with their own start handling: DASH has its element-rekey and warm-up logic, a live or
 * continuous stream has no meaningful 0:00. A photo has no clock at all: it reads 0:00 for as
 * long as it is up, so watching it put the spinner over the end of every slide.
 * @param {object|null|undefined} meta
 */
export function hasOwnStartHandling(meta) {
  if (!meta) return false;
  if (meta.isLive || meta.continuous) return true;
  const kind = (v) => (typeof v === 'string' ? v.toLowerCase() : '');
  return [meta.format, meta.mediaType].some((v) => kind(v).includes('dash') || kind(v) === 'image');
}
