/**
 * When a reader saw a tag. A sender that holds taps while the app is away ends
 * the tap's `scan_id` with `-<epoch ms>` of the read, so a tap delivered a
 * minute late still says when it happened. Any other id is opaque, and the
 * arrival time stands in for it (`source: 'arrival'`).
 */
const OLDEST_HELD_MS = 10 * 60_000;
const CLOCK_SKEW_MS = 5_000;

/** @returns {{at: number, source: 'reader'|'arrival'}} */
export function scanTimeOf(scanId, arrivedAt) {
  const at = Number(/-(\d{13})$/.exec(scanId ?? '')?.[1] ?? NaN);
  if (at >= arrivedAt - OLDEST_HELD_MS && at <= arrivedAt + CLOCK_SKEW_MS) {
    return { at: Math.min(at, arrivedAt), source: 'reader' };
  }
  return { at: arrivedAt, source: 'arrival' };
}

export default scanTimeOf;
