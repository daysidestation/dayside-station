// catalog/FavouritesView.jsx
// The household's favourites, all of them, under the Catalog's "Your lists". With
// nothing saved the page says how one is made and offers what has been playing.
import React, { useEffect } from 'react';
import { IconHeart, IconHeartPlus } from '@tabler/icons-react';
import { Button } from '@/lib/ui/Button.jsx';
import { Callout } from '@/lib/ui/Callout.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { getDeviceId } from "../../../../../frontend/src/lib/deviceIdentity.js";
import { useNav } from "../shell/NavProvider.jsx";
import { CoverArtSet } from "../shared/CoverArtSet.jsx";
import { TileGrid } from "../browse/TileLine.jsx";
import { PICKS_PATH } from "../today/TodayView.jsx";
import { rowItems, useHomeTiles } from "../browse/useHomeTiles.jsx";
import { tileName } from "../browse/tilePresentation.js";
import { HOUSEHOLD_PATHS, suggestionsPath } from "../household/householdApi.js";
import { toItem } from "../household/householdModel.js";
import { householdResourceLogger } from "../household/useHousehold.js";
import { useRetryDegradedResource } from "../household/useRetryDegradedResource.js";
import "../today/Today.scss";

const TITLE = 'Favourites';

export function FavouritesView() {
  const deviceId = getDeviceId();
  const suggestions = useApiResource(suggestionsPath(deviceId), { swr: true, label: 'media-suggestions', logger: householdResourceLogger });
  const carryOn = useApiResource(HOUSEHOLD_PATHS.carryOn, { swr: true, label: 'media-carry-on', logger: householdResourceLogger });
  const picks = useApiResource(PICKS_PATH, { swr: true, label: 'media-picks', logger: householdResourceLogger });
  useRetryDegradedResource(suggestions, deviceId);
  const { tileFor, tilesFor, run, overlays } = useHomeTiles({ carryOn: carryOn.data, section: 'favourites' });
  const { pop, goToArea, backDestination, nameEntry } = useNav();
  useEffect(() => { nameEntry?.(TITLE); }, [nameEntry]);
  const saved = rowItems(suggestions.data, 'favourites');
  const slot = {
    name: TITLE, error: suggestions.error, onRetry: suggestions.reload, refreshFailed: Boolean(suggestions.error) && !suggestions.revalidating,
    outcome: dataOutcome({ ...suggestions, isEmpty: () => saved.length === 0 }),
  };
  const grid = {
    id: 'favourites', title: TITLE, slot, backTo: backDestination,
    onBack: () => (typeof pop === 'function' ? pop() : goToArea('catalog')),
  };
  const nothingSaved = () => {
    const carryItems = rowItems(suggestions.data, 'carry-on');
    const pickItems = (Array.isArray(picks.data?.items) ? picks.data.items : []).filter(tileName);
    // Nothing saved yet: say how a favourite is made, and offer what the
    // household has been playing, each one step from being a favourite.
    const seen = new Set();
    const offered = [...carryItems.map(raw => ['carry-on', raw]), ...pickItems.map(raw => ['picks', raw])]
      .filter(([, raw]) => { const id = raw?.contentId ?? raw?.id; if (!id || seen.has(id)) return false; seen.add(id); return true; })
      .slice(0, 8);
    const add = (item) => ({
      words: 'Add', label: `Add ${item.title ?? 'this'} to favourites`, icon: IconHeartPlus,
      onClick: () => run('favourite', item, { entryPoint: { point: 'home', section: 'favourites-empty' } }),
    });
    // Two short lists by where each came from, side by side when there is room.
    const offers = [
      { id: 'carry-on', title: 'You have been playing' },
      { id: 'picks', title: 'Today’s picks' },
    ].map(group => ({ ...group, rows: offered.map(([rowId, raw], position) => ({ rowId, raw, position })).filter(row => row.rowId === group.id) }))
      .filter(group => group.rows.length);
    return (
      <div className="home-empty" data-testid="home-favourites-empty" data-offers={offers.length}>
        <Callout icon={IconHeart} className="home-empty-note"
          action={<Button density="compact" variant="primary" data-testid="home-favourites-browse" onClick={() => goToArea('catalog')}>Browse the catalog</Button>}>
          <strong>No favourites yet.</strong> Open ⋯ on anything and choose Add to favourites. A favourite is kept here for the whole household.
        </Callout>
        {offers.map(group => (
          <section key={group.id} className={`home-empty-offer home-empty-offer--${group.id}`} data-testid={`home-favourites-offer-${group.id}`} aria-labelledby={`home-empty-offer-${group.id}`}>
            <h2 className="home-group-label" id={`home-empty-offer-${group.id}`}>{group.title}</h2>
            <CoverArtSet className="home-grid-rows" items={group.rows.map(({ raw }) => toItem(raw))}>
              {group.rows.map(({ rowId, raw, position }) => tileFor(rowId, raw, null, position, { quick: add }))}
            </CoverArtSet>
          </section>
        ))}
      </div>
    );
  };
  return (
    <div data-testid="home-section-view" className="home-view home-view--section">
      <TileGrid {...grid} tiles={slot.outcome === 'loaded' ? tilesFor('favourites', saved, { firstLarge: true }) : []}
        empty={slot.outcome === 'empty' ? nothingSaved() : undefined} />
      {overlays}
    </div>
  );
}

export default FavouritesView;
