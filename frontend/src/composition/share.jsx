import SharePage from '../../../__app_modules/media/media-library/browser/share/SharePage.jsx';
import note from '../../../__app_modules/personal/notes/browser/capture.js';
import journal from '../../../__app_modules/personal/journalist/browser/capture.js';
import food from '../../../__app_modules/wellness/nutribot/browser/capture.js';

const destinations = { note, journal, food };

export default function Share({ takeEntry }) {
  return <SharePage takeEntry={takeEntry} destinations={destinations} />;
}
