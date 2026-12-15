/**
 * Launch context policy: the named times a launch is judged by. Each carries its reason.
 */

/**
 * A `reserved` launch older than this has died with its process (an item type's begin takes
 * seconds), so it is expired and never reused (C2).
 */
export const RESERVATION_TTL_MS = 2 * 60 * 1000;

/**
 * A `started` launch with an equal payload digest is reused by an `open` tap within this long
 * of its start: taps on two devices at once share one launch (Review Focus 4). A tap later
 * than this is a new game or a resume choice, as before the launch context.
 */
export const LAUNCH_REUSE_WINDOW_MS = 2 * 60 * 1000;

/** How often stale reservations are expired and launches past their retention removed. */
export const LAUNCH_EXPIRE_INTERVAL_MS = 15 * 60 * 1000;

/**
 * The configured retention minimum when the household sets none (H10): a week, the fixed
 * cleanup it replaces, long enough to look at a launch after a bad evening.
 */
export const DEFAULT_LAUNCH_RETENTION_MIN_HOURS = 7 * 24;
