import { progressOf } from '../../../../shared/contracts/device-activity/contexts.mjs';
import { joinParts } from '../../../../shared/contracts/device-activity/title.mjs';
import { progressText } from './progress.js';

const playback = entry => entry.schema === 'media.playback' && entry.version === 1;

/** What stands beside or below the title: its state, how far it is, and the part of it that is on. `at` is where it is now. */
export function activityLine(entry, at) {
  const progress = progressOf(entry);
  return joinParts([playback(entry) ? entry.payload.state : null, progressText(progress, at), progress?.label]);
}

/** What comes after it, by name: the next item, article or step. Null when it does not say. */
export const activityNext = entry => (playback(entry) ? entry.payload.upNext?.title : null) ?? progressOf(entry)?.next ?? null;
