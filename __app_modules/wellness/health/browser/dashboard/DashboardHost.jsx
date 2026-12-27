import { useState } from 'react';
import { TodayView } from '../today/TodayView.jsx';
import { defaultLayout } from './defaultLayout.js';
import { MedicalTile, MedicalTilesProvider } from './MedicalTiles.jsx';
import { BalanceDetail, ProgressTile } from './ProgressTiles.jsx';

// These IDs are outside the user-configurable namespace. A visit to a
// missing tool uses the very same diary session and active date.
const fallback = {
  diary: { ...defaultLayout.tabs[0], id: '@diary' },
  medical: { ...defaultLayout.tabs[1], id: '@medical' },
  progress: { id: '@progress', label: 'Progress',
    tiles: { history: { type: 'balanceHistory' } }, rows: [{ tiles: ['history'] }] },
};

const medical = type => type === 'medicalReadings' || type === 'medicalTrend';

function renderExtra(id, tile, frame, session) {
  const Tile = medical(tile.type) ? MedicalTile : ProgressTile;
  return <Tile tile={tile} frame={frame} session={session} />;
}

function reveal(tab, type) {
  const entry = Object.entries(tab.tiles).find(([, tile]) => tile.type === type);
  if (!entry?.[1].collapsible) return tab;
  const [id, tile] = entry;
  return { ...tab, tiles: { ...tab.tiles, [id]: { ...tile, collapsible: false, collapsed: false } } };
}

export function DashboardHost({ owner, layout, tabId, detail, active = true, revealTool, ...todayProps }) {
  const [visible, setVisible] = useState(null);
  const selected = fallback[detail] ?? layout.tabs.find(tab => tab.id === tabId)
    ?? layout.tabs.find(tab => tab.id === layout.home);
  const tab = revealTool ? reveal(selected, revealTool) : selected;
  const enabled = active && visible?.id === tab.id && visible.ids.some(id => medical(tab.tiles[id]?.type));
  return <MedicalTilesProvider key={owner} enabled={enabled}>
    <TodayView {...todayProps} owner={owner} active={active} tab={tab}
      onVisibilityChange={ids => setVisible({ id: tab.id, ids })}
      detail={detail === 'balance' ? detail : null}
      renderBalanceDetail={props => <BalanceDetail {...props} />} renderExtra={renderExtra} />
  </MedicalTilesProvider>;
}
