/**
 * label, about, icon, words        how it is offered, as today
 * Picker({ picked, onPick })       gives { id, title, from?, image?, data? }
 * readData(raw)                    checks `data`, for an item that carries its own content, such as a set list
 * start(item), readPlace(raw, item)  where it begins; a place from outside, or null
 * View({ item, place, leading, onMove, compact })   one end's view
 * summary(place, item)             what the lineup notes when something was done
 * ownsArrows                       it uses the arrow keys itself (today's turnsWithArrows)
 * compact                          it can be shown small, such as a timer
 * useLive(item, { end })           optional: for a provider with a server or connection of its own.
 *                                  Runs while the item is open, also while hidden. Its result goes to View as `live`
 * inCallOnly                       what is picked is live: it is offered during a call only, opens at once and is not kept.
 *                                  Its Picker may name the `opening` that its own server gave, and `onPick` answers
 *                                  whether it opened
 * onClose(item)                    optional: the caller pressed close. Let go of what this page holds, also while the
 *                                  station cannot be reached
 */
const text = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit;

/** Only stage items have an opening. Picker metadata and lineup notes stay on this device. */
export function readItem(providers, raw) {
  const { provider, id, title, opening } = raw ?? {};
  const offered = providers.get(provider);
  if (!offered || !text(provider, 100) || !text(id, 300) || !text(title, 300)) return null;
  if (opening !== undefined && !text(opening, 100)) return null;
  let data;
  try { data = offered.readData?.(raw.data); } catch { return null; }
  if (offered.readData && data == null) return null;
  return { provider, id, title, ...(opening && { opening }), ...(data != null && { data }) };
}

/** A newly opened item has a null place. Invalid moves return null. */
export function readPlace(providers, item, raw) {
  const offered = providers.get(item?.provider);
  if (!offered) return null;
  return raw === null ? offered.start(item) : offered.readPlace(raw, item);
}
