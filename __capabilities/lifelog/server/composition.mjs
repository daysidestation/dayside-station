import { locationWaypointsExtractor } from './adapters/extractors/LocationWaypointsExtractor.mjs';
import { LifelogAggregator } from "./application/LifelogAggregator.mjs";
import { HarvestedLifelogSourceRegistry } from "./adapters/HarvestedLifelogSourceRegistry.mjs";

export function createLifelogServices(config) {
  const { userLoadFile, logger = console, workActivityReader, pianoSessionReader, userTimezone } = config;

  const lifelogAggregator = new LifelogAggregator({
    sourceRegistry: new HarvestedLifelogSourceRegistry({ userLoadFile, logger, workActivityReader, pianoSessionReader, userTimezone }),
    logger
  });

  return {
    lifelogAggregator
  };
}

export function createHarvestedLifelogAggregator({ dataService, logger, workActivityReader, pianoSessionReader, userTimezone }) {
  return new LifelogAggregator({
    sourceRegistry: new HarvestedLifelogSourceRegistry({ dataService, logger, workActivityReader, pianoSessionReader, userTimezone }), logger,
  });
}

/**
 * Saved stays for a local day. With `live` (the current account's answer for
 * that day) only what the live answer does not already hold is returned: the
 * account's own saved rows are left out, and so are copies of its stays kept
 * under an earlier account.
 * @returns {(username: string, date: string, live?: { sourceKey: string, timezone: string, waypoints: Object[] }) => Promise<Object[]>}
 */
export function createSavedWaypointsReader({ load }) {
  return async (username, date, live) => {
    const saved = await load(username, 'location-waypoints');
    if (!live) return locationWaypointsExtractor.extractForDate(saved, date) ?? [];
    const current = live.waypoints.map(waypoint => ({ ...waypoint, sourceKey: live.sourceKey, timezone: live.timezone }));
    const earlier = (Array.isArray(saved) ? saved : []).filter(item => item.sourceKey !== live.sourceKey);
    return locationWaypointsExtractor.extractEarlier(earlier, current, date);
  };
}
