import { stationRows } from '../../composition/generated/directory.mjs';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';

// Only standalone station routes belong in the directory. Embedded /app/ launches
// and layout widgets are chosen inside their host.
export function screenLinks(featuresOff = []) {
  return stationRows.filter(({ id, href }) => !featuresOff.some(feature =>
    feature.pages?.some(page => isUnder(href, page) || isUnder('/app/' + id, page)) || feature.screenApps?.includes(id)
  ));
}
