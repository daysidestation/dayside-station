// View season / View show from a paused TV episode.
//
// A paused episode on a screen offers its place in its show: Down opens its
// season, Up opens its show, in the screen's own browse menu (`menu:open` with
// the season's or show's content id, as `?list=` does). The ids are the ones
// the /play answer and the /queue item present (showId, seasonId:
// shared/contracts/media/episodeContext.mjs). Offered only where a screen
// handles `menu:open`: a Player in the Media app or a lesson keeps its keys.
import { getActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { presentedEpisodeContext } from '../../../../../shared/contracts/media/episodeContext.mjs';
import { playbackLog } from './playbackLogger.js';

export const OPEN_MENU_ACTION = 'menu:open';

/**
 * The paused episode's place a screen can open: `{ season?, show? }`, each
 * `{ id, title }`; null when the item is not an episode or nothing would open it.
 */
export function episodePlaceToOpen(meta, bus = getActionBus()) {
  const place = presentedEpisodeContext(meta);
  if (!place.showId && !place.seasonId) return null;
  if (typeof bus?.hasSubscribers !== 'function' || !bus.hasSubscribers(OPEN_MENU_ACTION)) return null;
  return {
    ...(place.seasonId ? { season: { id: place.seasonId, title: place.seasonTitle ?? 'Season' } } : {}),
    ...(place.showId ? { show: { id: place.showId, title: place.showTitle ?? 'Show' } } : {}),
  };
}

/** Open the season or show (`which`) in the screen's browse menu. */
export function openEpisodePlace(place, which, bus = getActionBus()) {
  const target = place?.[which];
  if (!target?.id) return false;
  playbackLog('episode-place.open', { which, contentId: target.id }, { level: 'info' });
  // `returnToPaused`: the menu replaces the Player, so the screen puts this paused episode back when the menu
  // closes without something newer starting (ScreenActionHandler, `menuReturnRef`).
  bus.emit(OPEN_MENU_ACTION, { menuId: target.id, returnToPaused: true });
  return true;
}
