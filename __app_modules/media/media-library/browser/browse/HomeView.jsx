// browse/HomeView.jsx
// The start page, laid out by job (__docs/reference/media/media-app.md, "Jobs
// to be done" and "The start page and the household's memory"), most urgent
// first: Playing now (dense rows, only when something is on), Carry on (its
// first item large with the page's one filled button, the rest as rows; absent
// when empty), Occasions (OccasionTiles.jsx: the household's occasions for
// now as a list, the likeliest first; with a retry on failure), Something for
// now (today's picks as rows, Surprise me). With nothing in any of them the page
// leads to the Catalog, where everything is by kind and the favourites are.
//
// On a wide screen the jobs sit side by side (Carry on, Something for now,
// then Occasions), so the whole page is in sight without scrolling;
// on a phone they follow each other in job order (Home.scss).
//
// No sideways scrolling: a section is a short list (TileLine.jsx) of at most
// SECTION_LIMIT items, then "See all (k)", which opens the section whole (this
// view with `section`, a page with its own address: lib/routes.js).
//
// Every item has the whole verb set (⋯) and follows the one tap rule: a
// picture (or title) opens the item (a collection's list, an item's detail
// page) and ▶ plays it where its name says.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Title } from '@mantine/core';
import { Button } from '@/lib/ui/Button.jsx';
import { StateMessage } from '@/lib/ui/states.jsx';
import { useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { browserPreference } from "../../../../../frontend/src/lib/browserPreference.js";
import { getDeviceId } from "../../../../../frontend/src/lib/deviceIdentity.js";
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { SectionSlot } from '../shared/SectionSlot.jsx';
import { useNav } from "../shell/NavProvider.jsx";
import { AREA_LABEL } from "../shell/navContext.js";
import mediaLog from "../logging/mediaLog.js";
import { SECTION_PAGE } from "../lib/routes.js";
import { tileName } from "./tilePresentation.js";
import { CARRY_DAYS, rowItems, tileDay, useHomeTiles } from "./useHomeTiles.jsx";
import { TileLine, TileGrid, TileLineShape } from "./TileLine.jsx";
import { PicksLine } from "./PicksLine.jsx";
import { OccasionTiles, OccasionsShape, occasionsPath } from "./OccasionTiles.jsx";
import { PlayingNow, PlayingNowShape } from "./PlayingNow.jsx";
import { HOUSEHOLD_PATHS, suggestionsPath } from "../household/householdApi.js";
import { toItem } from "../household/householdModel.js";
import { householdResourceLogger } from "../household/useHousehold.js";
import { useRetryDegradedResource } from "../household/useRetryDegradedResource.js";
import "./Home.scss";

// The most items a section shows on the start page: its lead and four rows.
// The rest is under See all.
export const SECTION_LIMIT = Object.freeze({ 'carry-on': 5, picks: 5 });

const CarryOnShape = () => <TileLineShape id="carry-on" lead="landscape" rows={SECTION_LIMIT['carry-on'] - 1} />;
const PicksShape = () => <TileLineShape id="picks" rows={SECTION_LIMIT.picks} />;

// The page, by job (media-app.md "The start page, section by section"):
// what is on, what to carry on, the occasions we are about to start (job 3),
// something for now. A section with nothing to say is absent.
export const SECTION_ORDER = Object.freeze(['now-on', 'carry-on', 'occasions', 'picks']);

// Sections that open whole under See all.
const EXPANDABLE = new Set(['carry-on', 'picks']);
const SECTION_TITLES = Object.freeze({ 'carry-on': 'Carry on', picks: 'Something for now' });

/** Says once per answer how many of a section's items had no name to show. */
function logNameless(rows) {
  const dropped = (Array.isArray(rows) ? rows : []).filter(row => EXPANDABLE.has(row?.id))
    .map(row => [row.id, (row.items ?? []).filter(raw => !tileName(raw)).length]).filter(([, count]) => count);
  if (dropped.length) mediaLog.homeNamelessDropped({ sections: Object.fromEntries(dropped) });
}

// Whether something was playing elsewhere the last time this browser was told. Usually nothing is,
// so room for Playing now is held only after a visit that had it.
const hadNowOn = browserPreference('media.home.now-on', false, saved => saved === '1');

export const PICKS_PATH = 'api/v1/media/picks';

/**
 * The start page, or one of its sections opened whole (`section`, from See all).
 * @param {{section?: 'carry-on'|'picks'|null}} props
 */
export function HomeView({ section = null }) {
  // Read each render: the app may adopt its browser id after first paint.
  const deviceId = getDeviceId();
  const suggestions = useApiResource(suggestionsPath(deviceId), { swr: true, label: 'media-suggestions', logger: householdResourceLogger });
  const carryOn = useApiResource(HOUSEHOLD_PATHS.carryOn, { swr: true, label: 'media-carry-on', logger: householdResourceLogger });
  const picks = useApiResource(PICKS_PATH, { swr: true, label: 'media-picks', logger: householdResourceLogger });
  useRetryDegradedResource(suggestions, deviceId);
  useRetryDegradedResource(carryOn, deviceId);
  const { tileFor, tilesFor, carryById, run, overlays, nameFor, favourites, destinationFor } = useHomeTiles({ carryOn: carryOn.data, section });
  // Occasions rank the screen this browser plays to (a film's destination) as well as its own.
  const aimId = destinationFor({ type: 'movie' })?.targetIds?.[0] ?? null;
  const occasionsTarget = aimId ? (aimId.includes(':') ? aimId : `fleet:${aimId}`) : null;
  const occasions = useApiResource(occasionsPath(), { enabled: !section, swr: true, label: 'media-occasions', logger: householdResourceLogger });
  // A late destination changes priority locally without restarting either read.
  const occasionItems = useMemo(() => {
    const items = occasions.data?.occasions;
    if (!Array.isArray(items)) return [];
    if (!occasionsTarget) return items;
    return [...items].sort((a, b) => Number(b?.usualScreen === occasionsTarget) - Number(a?.usualScreen === occasionsTarget));
  }, [occasions.data, occasionsTarget]);
  const { push, pop, goToArea, backDestination, nameEntry } = useNav();
  useEffect(() => { if (section) nameEntry?.(SECTION_TITLES[section]); }, [nameEntry, section]);

  const nowOn = useMemo(() => (carryOn.data?.nowOn ?? []).filter(entry => entry?.deviceId && entry.deviceId !== deviceId), [carryOn.data, deviceId]);
  const [expectNowOn] = useState(() => hadNowOn.read());
  useEffect(() => { if (carryOn.data) hadNowOn.write(nowOn.length ? '1' : '0'); }, [carryOn.data, nowOn.length]);
  const carryItems = rowItems(suggestions.data, 'carry-on');
  const pickItems = (Array.isArray(picks.data?.items) ? picks.data.items : []).filter(tileName);

  const shownKey = `${suggestions.data?.generatedAt ?? ''}|${picks.data?.date ?? ''}`;
  const loggedRef = useRef(null);
  useEffect(() => {
    if (section || !suggestions.data || loggedRef.current === shownKey) return;
    loggedRef.current = shownKey;
    mediaLog.homeShown({
      deviceId,
      sections: [
        nowOn.length ? 'now-on' : null, carryItems.length ? 'carry-on' : null, pickItems.length ? 'picks' : null,
      ].filter(Boolean),
      nowOn: nowOn.length, carryOn: carryItems.length, picks: pickItems.length,
    });
  }, [section, suggestions.data, shownKey, deviceId, nowOn.length, carryItems.length, pickItems.length]);
  useEffect(() => { logNameless(suggestions.data?.rows); }, [suggestions.data]);
  useEffect(() => { logNameless([{ id: 'picks', items: picks.data?.items }]); }, [picks.data]);
  useEffect(() => {
    for (const [name, resource] of [['suggestions', suggestions], ['carry-on', carryOn]]) {
      if (resource.error) mediaLog.householdLoadFailed({ section: name, error: resource.error.message });
    }
  }, [suggestions.error, carryOn.error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Occasions are left out quietly when their read fails; the log keeps why.
    if (occasions.error) mediaLog.homeOccasionsFailed({ status: occasions.error.status ?? null, error: occasions.error.message });
  }, [occasions.error]);
  useEffect(() => {
    if (picks.error) mediaLog.homePicksFailed({ status: picks.error.status ?? null, error: picks.error.message });
  }, [picks.error]);

  const seeAll = (id) => () => push(SECTION_PAGE[id].view, SECTION_PAGE[id].params);
  const surprise = (item, position) => {
    const it = toItem(item);
    if (it) run('playNow', it, { entryPoint: { point: 'home', section: 'picks', position } });
  };

  // ── One section opened whole (See all) ────────────────────────────────────
  if (section && EXPANDABLE.has(section)) {
    const back = () => (typeof pop === 'function' ? pop() : goToArea('today'));
    const resource = section === 'picks' ? picks : suggestions;
    const known = section === 'picks' ? pickItems : carryItems;
    const slot = {
      name: SECTION_TITLES[section], onRetry: resource.reload, refreshFailed: Boolean(resource.error) && !resource.revalidating,
      outcome: dataOutcome({ ...resource, isEmpty: () => known.length === 0 }),
    };
    let body;
    if (slot.outcome === 'loading' || slot.outcome === 'failed') {
      body = <TileGrid id={section} title={SECTION_TITLES[section]} tiles={[]} onBack={back} backTo={backDestination} slot={slot} />;
    } else if (section === 'picks' && pickItems.length) {
      body = <PicksLine items={pickItems} expanded onSurprise={surprise} onBack={back} backTo={backDestination} slot={slot}
        tileFor={(item, position) => tileFor('picks', item, null, position, { large: position === 0 })} />;
    } else {
      const items = section === 'carry-on' ? carryItems : pickItems;
      let tiles;
      let labels = null;
      if (section === 'carry-on') {
        // The likeliest leads; the rest sit under the day each was last on,
        // newest day first, in the server's order within a day.
        const dayOf = (raw) => tileDay(carryById.get(toItem(raw)?.id) ?? null);
        const rest = items.slice(1).map((raw, i) => ({ raw, position: i + 1, day: dayOf(raw) }))
          .sort((a, b) => (CARRY_DAYS.indexOf(a.day) - CARRY_DAYS.indexOf(b.day)) || (a.position - b.position));
        const built = [
          items.length ? { tile: tileFor(section, items[0], null, 0, { large: true }), label: null } : null,
          ...rest.map(({ raw, position, day }) => ({
            tile: tileFor(section, raw, null, position, { when: day === 'Today' || day === 'Yesterday' ? 'short' : 'full' }), label: day,
          })),
        ].filter(row => row?.tile);
        tiles = built.map(row => row.tile);
        labels = built.map(row => row.label);
      } else {
        tiles = tilesFor(section, items, { firstLarge: true });
      }
      body = (
        <TileGrid id={section} title={SECTION_TITLES[section]} tiles={tiles} labels={labels} onBack={back} backTo={backDestination} slot={slot}
          empty={(
            <StateMessage state="empty" className="home-empty-state" data-testid="home-section-empty"
              title={section === 'carry-on' ? 'Nothing to carry on' : 'No picks today'}
              detail={section === 'carry-on' ? 'Something stopped partway will be kept here.' : 'Today’s picks come from what the library holds.'}>
              <Button density="compact" variant="secondary" onClick={() => goToArea('catalog')}>Browse the catalog</Button>
            </StateMessage>
          )} />
      );
    }
    return (
      <div data-testid="home-section-view" className="home-view home-view--section">
        {body}
        {overlays}
      </div>
    );
  }

  // ── The start page ───────────────────────────────────────────────────────

  const carryOnSection = (
    <SectionSlot name="Carry on" resource={suggestions} items={carryItems} placeholder={CarryOnShape}
      className="home-area--carry" data-testid="home-carry-on-region">
      <TileLine id="carry-on" title="Carry on" limit={SECTION_LIMIT['carry-on']}
        tiles={tilesFor('carry-on', carryItems, { firstLarge: true })} onSeeAll={seeAll('carry-on')} />
    </SectionSlot>
  );
  const occasionsSection = (
    <SectionSlot name="Occasions" resource={occasions} items={occasionItems} placeholder={OccasionsShape} className="home-area--occasions">
      <OccasionTiles occasions={occasionItems} nameFor={nameFor} run={run} deviceId={deviceId} />
    </SectionSlot>
  );
  const picksSection = (
    <SectionSlot name="Something for now" resource={picks} items={pickItems} placeholder={PicksShape}
      className="home-area--picks" data-testid="home-picks-region">
      <PicksLine items={pickItems} limit={SECTION_LIMIT.picks} onSurprise={surprise} onSeeAll={seeAll('picks')}
        tileFor={(item, position) => tileFor('picks', item, null, position)} />
    </SectionSlot>
  );
  // An empty house: nothing to carry on, to pick or to start. A read that failed says so itself.
  const nothing = [suggestions, carryOn, picks, occasions].every((resource) => resource.data)
    && !nowOn.length && !carryItems.length && !pickItems.length && !occasionItems.length;

  const playing = <PlayingNow entries={nowOn} nameFor={nameFor} run={run} favourites={favourites} localId={deviceId} />;
  return (
    <div data-testid="home-view" className="home-page">
      <Title order={1} className="home-title">{AREA_LABEL.today}</Title>
      <div className="home-view home-view--start">
        <SectionSlot name="Playing now" resource={carryOn} items={nowOn} placeholder={PlayingNowShape} className="home-area--now" reserve={expectNowOn}
          empty={playing}>
          {playing}
        </SectionSlot>
        {carryOnSection}
        {occasionsSection}
        {picksSection}
        {nothing && (
          <StateMessage state="empty" data-testid="home-nothing" title="Nothing here yet" detail="What you play is kept here, to carry on with.">
            <Button density="compact" variant="secondary" onClick={() => goToArea('catalog')}>Browse the catalog</Button>
          </StateMessage>
        )}
        {overlays}
      </div>
    </div>
  );
}

export default HomeView;
