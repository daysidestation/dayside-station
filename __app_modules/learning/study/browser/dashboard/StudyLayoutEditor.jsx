import { createContext, useContext } from 'react';
import { Checkbox, NativeSelect } from '@mantine/core';
import { LayoutEditor } from '@/lib/ui/dashboard/editor/LayoutEditor.jsx';
import { canSwap, makeTile, tileTypes, validateDashboard } from '../../../../../shared/contracts/studyDashboard.mjs';

const Sources = createContext([]);

function TileOptions({ tile, configure }) {
  const sources = useContext(Sources);
  const source = sources.find(item => item.name === tile.list);
  const choices = sources.map(item => ({ value: item.name, label: item.title || item.name }));
  if (!source) choices.unshift({ value: tile.list, label: 'Watchlist unavailable', disabled: true });
  const field = (key, label, data) => <NativeSelect label={label} data={data} value={tile[key]}
    onChange={event => configure({ [key]: event.currentTarget.value })} />;
  const flag = (key, label) => <Checkbox label={label} checked={tile[key]}
    onChange={event => configure({ [key]: event.currentTarget.checked })} />;
  return <>
    <NativeSelect label="Watchlist" data={choices} value={tile.list}
      onChange={event => configure({ list: event.currentTarget.value, pacing: 'auto', action: 'auto' })} />
    {field('format', 'Format', [
      { value: 'compact', label: 'Compact' }, { value: 'detailed', label: 'Detailed' },
      { value: 'progress', label: 'Progress' },
    ])}
    {!source?.paced && field('pacing', 'Pacing', [
      { value: 'auto', label: 'Self-paced' }, { value: 'continuous', label: 'Continuous' },
    ])}
    {field('action', 'Preferred action', [
      { value: 'auto', label: 'Automatic' }, { value: 'read', label: 'Read' },
      { value: 'listen', label: 'Listen' }, { value: 'watch', label: 'Watch', disabled: source?.kind === 'scripture' },
    ])}
    {field('target', 'Playback', [
      { value: 'local', label: 'Here' }, { value: 'popup', label: 'Separate window' },
      { value: 'cast', label: 'Cast' },
    ])}
    <strong>Display</strong>
    {flag('showProgress', 'Show progress')}
    {source?.paced && flag('showUpcoming', 'Show upcoming')}
    {source?.paced && flag('showCatchUp', 'Show catch-up')}
  </>;
}

export function StudyLayoutEditor({ sources, defaults, ...props }) {
  const adapter = {
    namespace: 'study', compactTools: true, initialType: 'watchlist', manualSave: true, uniquePerTab: false, independentRows: true,
    tileTypes, canSwap, validateDashboard, defaultLayout: defaults, TileOptions,
    galleryTile: () => makeTile(sources[0].name),
    tileLabel: tile => sources.find(item => item.name === tile.list)?.title || 'Watchlist unavailable',
    summary: tile => tile.format,
    configure: (tile, options) => ({ ...tile, ...options }),
  };
  return <Sources.Provider value={sources}>
    <LayoutEditor adapter={adapter} {...props} />
  </Sources.Provider>;
}
