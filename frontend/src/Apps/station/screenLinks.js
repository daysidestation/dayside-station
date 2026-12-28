import { stationPreviews, stationTypes } from '../../../../shared/registration/generated/catalog.mjs';
import { getApp } from '../../lib/appRegistry.js';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';

const descriptions = {
  gratitude: 'Share what you’re grateful for and hoping for.',
  ...stationPreviews,
};

export function screenLinks(featuresOff = []) {
  const { id, label, home, description } = stationTypes.screen;
  const links = [{ id, label, href: home, description, icon: null }];
  for (const [id, description] of Object.entries(descriptions)) {
    const app = getApp(id);
    if (app?.param !== null) continue;
    links.push({ id, label: app.label, href: `/app/${id}`, description, icon: app.icon });
  }

  return links.filter(({ id, href }) => !featuresOff.some(feature =>
    feature.pages?.some(page => isUnder(href, page)) || feature.screenApps?.includes(id)
  ));
}
