import { progressOf } from '../../../../shared/contracts/device-activity/contexts.mjs';
import { joinParts } from '../../../../shared/contracts/device-activity/title.mjs';
import { progressText } from './progress.js';

const playback = entry => entry.schema === 'media.playback' && entry.version === 1;

/** How far something is and the part of it that is on, for a viewer that is given only its progress. */
export const progressLine = (progress, at) => joinParts([progressText(progress, at), progress?.label]);

/** What stands beside or below the title: its state, how far it is, and the part of it that is on. `at` is where it is now. */
export function activityLine(entry, at) {
  return joinParts([playback(entry) ? entry.payload.state : null, progressLine(progressOf(entry), at)]);
}

/** What comes after it, by name: the next item, article or step. Null when it does not say. */
export const activityNext = entry => (playback(entry) ? entry.payload.upNext?.title : null) ?? progressOf(entry)?.next ?? null;
