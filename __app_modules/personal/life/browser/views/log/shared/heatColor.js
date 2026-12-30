// heatColor.js — count-to-color scale for ActivityHeatmap.jsx, split out so
// Fast Refresh can hot-reload the heatmap component on its own.

export function getHeatColor(count) {
  return count ? 'var(--ds-chart-success)' : 'var(--ds-border)';
}

// Four activity bands share one chart hue across light and dark packs.
export function getHeatOpacity(count, max) {
  return count && max ? Math.ceil(count / max * 4) / 4 : 1;
}
