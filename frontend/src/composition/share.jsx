import SharePage from '../../../__app_modules/media/media-library/browser/share/SharePage.jsx';
import { deliveries } from './shareDeliveries.js';
import { destinationsWith } from './shareDestinations.js';

const destinations = destinationsWith(name => deliveries[name]);

export default function Share({ takeEntry }) {
  return <SharePage takeEntry={takeEntry} destinations={destinations} />;
}
