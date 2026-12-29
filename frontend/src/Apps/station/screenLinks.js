import { stationRows } from '../../composition/generated/directory.mjs';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';

export function screenLinks(featuresOff = []) {
  return stationRows.filter(({ id, href }) => !featuresOff.some(feature =>
    feature.pages?.some(page => isUnder(href, page) || isUnder('/app/' + id, page)) || feature.screenApps?.includes(id)
  ));
}
