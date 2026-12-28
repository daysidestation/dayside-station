import { makeTile } from '../../../../../shared/contracts/studyDashboard.mjs';

export function defaultLayout(names, previous) {
  if (!names.length) return null;
  const ordered = [...new Set(names.includes(previous) ? [previous, ...names] : names)].slice(0, 3);
  const tiles = Object.fromEntries(ordered.map((name, i) => ['w' + (i + 1), makeTile(name)]));
  const ids = Object.keys(tiles);
  return {
    version: 1, home: 'overview',
    tabs: [{ id: 'overview', label: 'Overview', tiles,
      rows: [{ tiles: ids }], phone: ids.map(id => ({ tiles: [id] })) }],
  };
}
