import { countDown } from '../../../__app_modules/learning/instruct/browser/visit-activities.mjs';
import { readTogether } from '../../../__app_modules/media/media-library/browser/visit.mjs';
import { coachSets } from '../../../__app_modules/wellness/fitness/browser/visit.mjs';

/**
 * What an instructor and a learner can do together on a visit, in the order it is offered. Both ends load this list. To
 * add one, write it in the app that owns its material (the shape is in Calling's `portable/providers.mjs`) and add a line.
 */
export const visitActivities = new Map([
  ['library.book', readTogether],
  ['fitness.sets', coachSets],
  ['instruct.timer', countDown],
]);
