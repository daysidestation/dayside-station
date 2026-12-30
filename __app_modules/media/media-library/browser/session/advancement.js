// frontend/src/modules/Media/session/advancement.js
// Picks the next queue item. Rebuilt from spec (C3.3, J2):
//
// - `reason` distinguishes natural end from explicit user skip. repeat='one'
//   repeats the item ONLY on natural advancement — an explicit skip is user
//   navigation and moves on (the previous generation trapped Skip forever).
// - The Up Next band is POSITIONAL: only the consecutive upNext run directly
//   AFTER the current index counts. Spent band members behind the cursor are
//   never revisited, so repeat='off' terminates (the previous generation
//   looped two upNext items infinitely).
// - Shuffle with repeat='off' draws only from items ahead of the cursor so
//   a shuffled session also ends; repeat='all' draws from everything.
// - `passOver(item)`: an item no advance may land on (found missing from the Library). None left is an end.

export function pickNextQueueItem(snapshot, { reason = 'item-ended', randomFn = Math.random, passOver = () => false } = {}) {
  const { items, currentIndex } = snapshot.queue;
  if (!items || items.length === 0) return null;

  const { repeat, shuffle } = snapshot.config;
  const isExplicitSkip = reason === 'skip-next';

  // repeat=one governs natural end-of-item advancement only.
  if (repeat === 'one' && !isExplicitSkip && items[currentIndex] && !passOver(items[currentIndex])) {
    return items[currentIndex];
  }

  const order = snapshot.queue.executionOrder;
  const currentId = items[currentIndex]?.queueItemId;
  if (Array.isArray(order) && order[0] === currentId) {
    if (order.length > 1) {
      const planned = order.slice(1).map((id) => items.find((item) => item.queueItemId === id)).find((item) => item && !passOver(item));
      if (planned) return planned;
      if (repeat !== 'all') return null;
    } else if (repeat !== 'all') {
      return null;
    }
  }

  // Up Next band: the item directly after current (of those still there), if it carries upNext.
  const bandHead = items.find((item, i) => i > currentIndex && !passOver(item));
  if (bandHead && bandHead.priority === 'upNext') return bandHead;

  if (shuffle) {
    const pool = items
      .map((item, i) => ({ item, i }))
      .filter(({ item }) => !passOver(item))
      .filter(({ i }) => (repeat === 'all' ? i !== currentIndex : i > currentIndex));
    if (pool.length === 0) {
      return repeat === 'all' ? items.find((item) => !passOver(item)) ?? null : null;
    }
    return pool[Math.floor(randomFn() * pool.length)].item;
  }

  if (bandHead) return bandHead;
  if (repeat === 'all') return items.find((item) => !passOver(item)) ?? null;
  return null;
}

export default pickNextQueueItem;
