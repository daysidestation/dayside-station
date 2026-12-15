/**
 * Named agenda policy constants. Each carries the reason for its value; no
 * other module writes these numbers inline.
 */

/** How long a housekeeping step's archive is kept before it is expired: a month to notice a wrong deletion. */
export const ARCHIVE_RETENTION_DAYS = 30;

/**
 * The least time between two keep passes a screen may ask for, per series. A
 * pass that writes no list a screen can show (a source down, a broken program)
 * would otherwise run again on every menu read, and screens retry within
 * seconds; a minute keeps a stuck series to one pass a minute.
 */
export const KEEP_REQUEST_INTERVAL_MS = 60 * 1000;
