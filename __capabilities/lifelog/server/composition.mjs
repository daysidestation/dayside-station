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

export function createSavedWaypointsReader({ load }) {
  return async (username, date, excludeSource) => {
    const saved = await load(username, 'location-waypoints');
    const history = excludeSource === undefined ? saved : saved?.filter(item => item.sourceKey !== excludeSource);
    return locationWaypointsExtractor.extractForDate(history, date) ?? [];
  };
}
