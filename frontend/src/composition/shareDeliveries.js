import { deliverNote } from '../../../__app_modules/personal/notes/browser/deliver.js';
import { deliverJournal } from '../../../__app_modules/personal/journalist/browser/deliver.js';
import { deliverFood } from '../../../__app_modules/wellness/nutribot/browser/deliver.js';

/** How each app that keeps words takes one entry: `(entry, id)` answers why it was refused, or null. */
export const deliveries = { note: deliverNote, journal: deliverJournal, food: deliverFood };
