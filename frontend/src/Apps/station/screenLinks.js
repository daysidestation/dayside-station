import { IconDeviceDesktop, IconPiano, IconSchool, IconBarbell } from '@tabler/icons-react';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';

// Only standalone station routes belong in the directory. Embedded /app/ launches
// and layout widgets are chosen inside their host.
const stations = [
  { id: 'screen', label: 'Screen', href: '/screen', icon: IconDeviceDesktop, description: 'Open a screen in this browser' },
  { id: 'fitness', label: 'Fitness', href: '/fitness', icon: IconBarbell, description: 'Start a workout.' },
  { id: 'piano', label: 'Piano', href: '/piano', icon: IconPiano, description: 'Practice with a MIDI keyboard.' },
  { id: 'school', label: 'School', href: '/school', icon: IconSchool, description: 'Start a school session.' },
];

export function screenLinks(featuresOff = []) {
  return stations.filter(({ id, href }) => !featuresOff.some(feature =>
    feature.pages?.some(page => isUnder(href, page) || isUnder('/app/' + id, page)) || feature.screenApps?.includes(id)
  ));
}
