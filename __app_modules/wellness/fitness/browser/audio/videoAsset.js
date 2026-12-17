/**
 * The audio-mix asset of whatever the fitness player shows. Everything it
 * plays is Video, so the id is always under `plex:` (the declaration routes
 * `plex:*` to Video); content trims apply per episode, then per show.
 * @param {object|null} item the player's current item
 * @returns {{assetId: string, contentSelectors: string[]}}
 */
export function videoAssetOf(item) {
  const raw = item?.plex ?? item?.contentId ?? item?.assetId ?? item?.id ?? null;
  const id = raw == null || raw === '' ? 'unknown' : String(raw).replace(/^plex:/, '');
  const show = item?.grandparentId ?? null;
  return {
    assetId: `plex:${id}`,
    contentSelectors: id === 'unknown' ? [] : [`plex:${id}`, ...(show != null && show !== '' ? [`plex:show:${show}`] : [])],
  };
}
