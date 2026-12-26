/**
 * The audio-mix asset of whatever the fitness player shows. Everything it
 * plays is Video, so the id is always under `plex:` (the declaration routes
 * `plex:*` to Video); content trims apply per episode, then per show.
 * The in-player volume control moves the show's trim (the old per-show
 * level was keyed by show), or the episode's when there is no show.
 * @param {object|null} item the player's current item
 * `label` is the show's title (the episode's when there is no show), for the
 * controls that show the saved level.
 * @returns {{assetId: string, contentSelectors: string[], trimSelector: string|null, label: string|null}}
 */
export function videoAssetOf(item) {
  const raw = item?.plex ?? item?.contentId ?? item?.assetId ?? item?.id ?? null;
  const id = raw == null || raw === '' ? 'unknown' : String(raw).replace(/^plex:/, '');
  const show = item?.grandparentId ?? null;
  if (id === 'unknown') return { assetId: 'plex:unknown', contentSelectors: [], trimSelector: null, label: null };
  const showSelector = show != null && show !== '' ? `plex:show:${show}` : null;
  return {
    assetId: `plex:${id}`,
    contentSelectors: [`plex:${id}`, ...(showSelector ? [showSelector] : [])],
    trimSelector: showSelector ?? `plex:${id}`,
    label: (showSelector ? item?.grandparentTitle : null) || item?.title || item?.label || null,
  };
}
