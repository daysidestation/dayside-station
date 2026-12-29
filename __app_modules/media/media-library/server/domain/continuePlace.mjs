/**
 * Where a Continue row's item is: the device it last played on, when that is not
 * the asking device, and what that device is doing with it now. The phone says it
 * on the row ("… · In office") and opens that device's Now playing on a tap.
 *
 *   device:      {id, name, shortName, preposition}   (preposition 'in' | 'on')
 *   deviceState: 'playing' | 'paused' | 'idle'         (the item on that device;
 *                                                       left out when live state is unknown)
 *
 * Pure: the caller reads the screen places (ScreenRegistryService.places), the
 * asking device's ids (itself plus merged duplicates) and the live list.
 *
 * @module domains/media/continuePlace
 */

/** A screen's short name when none is configured: "Office Screen" → "Office", "Den TV" → "Den". */
export function guessShortName(name) {
  const n = typeof name === 'string' ? name.trim() : '';
  const s = n.replace(/\s+(screen|tv|display)$/i, '').trim();
  return s || n;
}

/**
 * @param {Object} row - a Continue row (contentId, playContentId?)
 * @param {{lastDevice?: string|null, places?: Object<string, {id, name, shortName?, preposition?}>,
 *   askingIds?: string[], live?: {known: boolean, list: Array<{deviceId, contentId, state}>}}} where
 * @returns {Object} the row, with `device` (and `deviceState` when live state is known) when it
 *   last played on another known device; else the row unchanged
 */
export function withPlace(row, { lastDevice = null, places = {}, askingIds = [], live = null } = {}) {
  if (!row || typeof lastDevice !== 'string' || !lastDevice) return row;
  const place = places?.[lastDevice];
  if (!place?.id) return row;
  const asking = new Set(askingIds || []);
  if (asking.has(lastDevice) || asking.has(place.id)) return row;
  const device = {
    id: place.id,
    name: place.name ?? place.id,
    shortName: (typeof place.shortName === 'string' && place.shortName.trim()) || guessShortName(place.name ?? ''),
    preposition: place.preposition === 'in' ? 'in' : 'on',
  };
  if (!live?.known) return { ...row, device };
  const ids = new Set([row.contentId, row.playContentId].filter(Boolean));
  const there = (live.list || []).find((np) => np?.contentId && ids.has(np.contentId)
    && (np.deviceId === place.id || places?.[np.deviceId]?.id === place.id));
  const deviceState = !there ? 'idle' : there.state === 'paused' ? 'paused' : 'playing';
  return { ...row, device, deviceState };
}
