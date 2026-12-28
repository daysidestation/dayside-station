import { getApp } from '../../lib/appRegistry.js';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';

const descriptions = {
  gratitude: 'Share what you’re grateful for and hoping for.',
  'weekly-review': 'Reflect on the past week.',
  school: 'Start a school session.',
};

export function screenLinks(featuresOff = []) {
  const links = [{
    id: 'screen', label: 'Screen', href: '/screen', icon: null,
    description: 'Open a screen in this browser',
  }];
  for (const [id, description] of Object.entries(descriptions)) {
    const app = getApp(id);
    if (app?.param !== null) continue;
    links.push({ id, label: app.label, href: `/app/${id}`, description, icon: app.icon });
  }

  return links.filter(({ id, href }) => !featuresOff.some(feature =>
    feature.pages?.some(page => isUnder(href, page)) || feature.screenApps?.includes(id)
  ));
}
