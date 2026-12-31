/**
 * One start: a queue keeps its own while its tracks go by; one title on its own is its content id.
 * @param {Object|null} snapshot - a screen's SessionSnapshot
 */
export function playOf(snapshot) {
  const items = snapshot?.queue?.items ?? [];
  return items.length > 1 ? `${items.length} from ${items[0]?.contentId}` : snapshot?.currentItem?.contentId ?? null;
}
