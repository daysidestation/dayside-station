/**
 * The format of an item on its way to a player, for an item that may not name one yet (a search row, an old
 * snapshot). A game says it is one by its type. Anything else is taken for a video until its /play answer
 * names the format.
 */
export function formatOf(item) {
  return item?.format ?? ((item?.type ?? item?.metadata?.type) === 'game' ? 'game' : 'video');
}
