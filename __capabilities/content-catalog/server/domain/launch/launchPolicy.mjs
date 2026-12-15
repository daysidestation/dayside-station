/**
 * Launch context policy: the named times a launch is judged by. Each carries its reason.
 */

/**
 * A `reserved` launch older than this has died with its process (an item type's begin takes
 * seconds), so it is expired and never reused (C2).
 */
export const RESERVATION_TTL_MS = 2 * 60 * 1000;

/** An hour, for retention set in hours. */
export const HOUR_MS = 60 * 60 * 1000;

/**
 * The configured retention minimum when the household sets none (H10): a week, the fixed
 * cleanup it replaces, long enough to look at a launch after a bad evening.
 */
export const DEFAULT_LAUNCH_RETENTION_MIN_HOURS = 7 * 24;
