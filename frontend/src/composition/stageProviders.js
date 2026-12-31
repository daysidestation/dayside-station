import { countDown } from '../../../__app_modules/learning/instruct/browser/stage.mjs';
import { playChess } from '../../../__app_modules/games/chess/browser/stage.mjs';
import { shareScreen } from '../../../__app_modules/household/homeline/browser/stage.mjs';
import { readTogether, watchTogether } from '../../../__app_modules/media/media-library/browser/stage.mjs';
import { coachSets } from '../../../__app_modules/wellness/fitness/browser/stage.mjs';

/**
 * What the two people on a call can do together, in the order it is offered. Both ends load this list. To
 * add one, write it in the app that owns its material (the shape is in Calling's `portable/providers.mjs`) and add a line.
 */
export const stageProviders = new Map([
  ['library.book', readTogether],
  ['library.video', watchTogether],
  ['fitness.sets', coachSets],
  ['instruct.timer', countDown],
  ['games.chess', playChess],
  ['homeline.screen', shareScreen],
]);
