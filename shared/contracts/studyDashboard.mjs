import { createDashboardRules } from './dashboard.mjs';

const defaults = {
  list: '', format: 'compact', pacing: 'auto', action: 'auto', target: 'local',
  showProgress: true, showUpcoming: true, showCatchUp: true, collapsible: true, collapsed: false,
};

export const tileTypes = {
  watchlist: { label: 'Watchlist', widths: [2, 3, 4, 6], minWidth: 288, phoneHalf: false, defaults },
};

export const { validateDashboard, canSwap } = createDashboardRules(tileTypes, {
  validSettings: tile => typeof tile.list === 'string' && /^[\w-]+$/.test(tile.list)
    && ['compact', 'detailed', 'progress'].includes(tile.format)
    && ['auto', 'continuous'].includes(tile.pacing)
    && ['auto', 'read', 'listen', 'watch'].includes(tile.action)
    && ['local', 'popup', 'cast'].includes(tile.target)
    && ['showProgress', 'showUpcoming', 'showCatchUp'].every(key => typeof tile[key] === 'boolean'),
});

export function makeTile(list) {
  return { type: 'watchlist', ...defaults, list };
}
