import { useCallStage } from '../../../../../__capabilities/calling/browser/session.mjs';
import { useCardIsNarrow, useHasCallPlace } from './callPlaces.js';

/** Whether what is open belongs in the main area. Otherwise it is small and goes with the caller's picture. */
export function useItemInMain(compactItem) {
  const { stage } = useCallStage();
  const narrow = useCardIsNarrow(), main = useHasCallPlace('main');
  if (!stage.item || stage.size === 'away') return null;
  return !compactItem || (main && (narrow || stage.size === 'full'));
}
