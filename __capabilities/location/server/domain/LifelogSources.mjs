/**
 * The lifelog sources the location capability writes. Lifelog extractors read
 * them by these names.
 * @module location/domain/LifelogSources
 */
export const LOCATION_LIFELOG_SOURCES = Object.freeze({
  /** Stays from the location store, saved by the location-history harvest */
  waypoints: 'location-waypoints',
  /** Manual check-ins from the phone */
  checkins: 'dayside-checkins',
});
