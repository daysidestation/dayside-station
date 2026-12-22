import CapturePage from '../../../__capabilities/quick-input/browser/CapturePage.jsx';
import journal from '../../../__app_modules/personal/journalist/browser/capture.js';
import food from '../../../__app_modules/wellness/nutribot/browser/capture.js';

const destinations = { journal, food };

export default function Capture({ takeEntry }) {
  return <CapturePage takeEntry={takeEntry} destinations={destinations} />;
}
