import { GridShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useState } from 'react';
import { EmptyState, ErrorState, LoadingState, Sheet } from '@/lib/ui';
import { Button } from '@/lib/ui/Button.jsx';
import { DashboardGrid } from '@/lib/dashboard/DashboardGrid.jsx';
import { canSwap, tileTypes } from '../../../../../shared/contracts/studyDashboard.mjs';
import Watchlist from '../Watchlist.jsx';
import { StudyLayoutEditor } from './StudyLayoutEditor.jsx';

const catalog = { tileTypes, canSwap };

function Board({ tab, scope, sources, openSettings }) {
  const byName = new Map(sources.map(item => [item.name, item]));
  // Titles are display data. Never persist them in the layout.
  const tiles = Object.fromEntries(Object.entries(tab.tiles).map(([id, tile]) => {
    const source = byName.get(tile.list);
    return [id, { ...tileTypes.watchlist.defaults, ...tile,
      title: source ? source.title || source.name : 'Watchlist' }];
  }));
  return <DashboardGrid namespace="study" catalog={catalog} classes={{ grid: 'study-grid' }}
    owner={JSON.stringify([scope.household, scope.owner])} tab={{ ...tab, tiles }}
    renderTile={(id, tile, { visible }) => {
      if (!visible) return null;
      const source = byName.get(tile.list);
      if (!source) return <EmptyState title="Watchlist unavailable"
        action={sources.length ? { label: 'Replace in settings', onClick: openSettings } : undefined} />;
      return <Watchlist key={JSON.stringify([tab.id, id, tile.list])} tileId={id} tile={tile} source={source} scope={scope} />;
    }} />;
}

function InvalidLayout({ server, save, reload, onDirtyChange }) {
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState(null);
  const [pending, setPending] = useState(false);
  async function reset() {
    setConfirm(false);
    setPending(true);
    onDirtyChange('saving');
    try {
      await save({ baseRevision: server.revision, reset: true });
    } catch (error) {
      setFailure(error);
    } finally {
      onDirtyChange(false);
      setPending(false);
    }
  }
  return <div role="alert">
    Your saved layout is invalid. Showing the default dashboard.
    {failure ? <ErrorState title="Could not reset layout" error={failure} retryLabel="Reload"
      onRetry={() => reload().then(() => setFailure(null), setFailure)} />
      : <Button variant="plain" disabled={pending} onClick={() => setConfirm(true)}>Reset to defaults</Button>}
    <Sheet title="Replace this layout with the default dashboard?" open={confirm} onClose={() => setConfirm(false)}>
      <Button onClick={reset}>Confirm reset</Button>
    </Sheet>
  </div>;
}

export function StudyDashboard({ tab, scope, sources, server, settings, canEdit, openSettings, error,
  catalogError, refreshCatalog, defaults, save, reload, done, setDirty }) {
  return <>
    {!server && error && <ErrorState title="Layout unavailable" error={error} onRetry={() => reload().catch(() => {})} />}
    {server?.status === 'invalid' && <InvalidLayout {...{ server, save, reload }} onDirtyChange={setDirty} />}
    {catalogError ? <ErrorState label="Watchlists" error={catalogError} onRetry={refreshCatalog} />
      : !sources || (!server && !error) ? <LoadingState componentId="StudyDashboard" regionId="grid"
        placeholder={StudyDashboardGridShape} label="watchlists" />
      : !tab ? <EmptyState title="No study watchlists yet" hint="Set up a watchlist in Admin to start studying."
          action={{ label: 'Refresh', onClick: refreshCatalog }} />
      : settings && canEdit ? <StudyLayoutEditor {...{ sources, defaults, server }}
          onSave={save} onReload={reload} onDirtyChange={setDirty} onDone={done} />
      : <Board {...{ scope, sources, tab, openSettings }} />}
  </>;
}

function StudyDashboardGridShape() {
  return <GridShape count={4} ratio="2 / 1" />;
}
