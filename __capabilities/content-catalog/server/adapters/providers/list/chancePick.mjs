// What a programme starts with is chance when its first slot is shuffled or draws at random: the next read of the same
// programme can begin with another item, so no page may name this one as next.
import { ItemSelectionService } from '../../../domain/services/ItemSelectionService.mjs';

/** Whether chance picks what this slot of a programme starts with. In a slot that picks one, a strategy outweighs `shuffle`. */
export function picksByChance({ queue, shuffle, strategy }) {
  if (queue || !strategy) return !!shuffle;
  try { return ItemSelectionService.getStrategy(strategy).sort === 'random'; } catch { return false; }
}

/** The slot's task, its first item marked `byChance`. The item may be shared by its source, so a copy carries the mark. */
export const markByChance = (task) => async () => {
  const [first, ...rest] = await task() ?? [];
  if (!first) return [];
  return [Object.assign(Object.create(Object.getPrototypeOf(first)), first, { byChance: true }), ...rest];
};
