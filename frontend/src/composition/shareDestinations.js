import note from '../../../__app_modules/personal/notes/browser/capture.js';
import journal from '../../../__app_modules/personal/journalist/browser/capture.js';
import food from '../../../__app_modules/wellness/nutribot/browser/capture.js';

/** The apps that keep words, for the share page. `saver(name)` answers `save(entry, id)` for each. */
export const destinationsWith = saver => Object.fromEntries(
  Object.entries({ note, journal, food }).map(([name, app]) => [name, { ...app, save: saver(name) }]));
