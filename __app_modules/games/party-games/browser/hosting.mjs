import { DaysideAPI } from '@/lib/api.mjs';
import { GAMING_ROUTES } from '../../../../__capabilities/gaming/browser/platform/api/gamingRoutes.js';

export async function hostedGames() {
  const [{ entries }, { PARTY_GAMES_HOST_REGISTRY }] = await Promise.all([
    DaysideAPI(GAMING_ROUTES.environmentCatalog('party-games')),
    import('./surfaces/hostPresenterRegistry.js'),
  ]);
  return entries.filter(item => item.valid && item.definition_id && Object.hasOwn(PARTY_GAMES_HOST_REGISTRY, item.experience_id));
}

export function hostScreens(signal) {
  return DaysideAPI(GAMING_ROUTES.environmentProfile('party-games') + '?view=screens', {}, 'GET', { signal });
}

export function hostLink(id, back = 'showtime') {
  return '/party-games/host/' + encodeURIComponent(id) + '?back=' + back;
}
