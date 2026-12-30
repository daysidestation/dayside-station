// today/TodayView.jsx
// Today (__docs/reference/media/media-app.md, "The start page, section by section"):
// Up next (its first item leads with the page's one filled button), Usual for today
// (OccasionTiles.jsx), Something for now (PicksLine.jsx). A section with nothing in it is
// absent, and the others take its room: Today.scss lays out one, two or three of them.
// With nothing in any of them the page leads to the Catalog.
//
// The page waits for its sections together and never puts one above what is already
// drawn (placement.js).
//
// No sideways scrolling: a section is a short list (browse/TileLine.jsx) of at most
// SECTION_LIMIT items, then "See all (k)", which opens the section whole (this
// view with `section`, a page with its own address: lib/routes.js).
//
// Every item has the whole verb set (⋯) and follows the one tap rule: a
// picture (or title) opens the item (a collection's list, an item's detail
// page) and ▶ plays it where its name says.
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Title } from '@mantine/core';
import { Button } from '@/lib/ui/Button.jsx';
import { StateMessage } from '@/lib/ui/states.jsx';
import { useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { getDeviceId } from "../../../../../frontend/src/lib/deviceIdentity.js";
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { SectionHead, SectionSlot } from '../shared/SectionSlot.jsx';
import { useNav } from "../shell/NavProvider.jsx";
import { AREA_LABEL } from "../shell/navContext.js";
import mediaLog from "../logging/mediaLog.js";
import { ClientIdentityContext } from "../identity/ClientIdentityProvider.jsx";
import { NameDeviceLine } from "../identity/NameDevice.jsx";
import { SECTION_PAGE } from "../lib/routes.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { useFilledRows } from "../browse/useFilledRows.js";
import { CARRY_DAYS, rowItems, tileDay, useHomeTiles } from "../browse/useHomeTiles.jsx";
import { TileLine, TileGrid, TileLineShape } from "../browse/TileLine.jsx";
import { PICKS_NOTE, PicksLine } from "./PicksLine.jsx";
import { OccasionTiles, OccasionsShape, occasionsPath, useOccasionOffers } from "./OccasionTiles.jsx";
import { HOLD_MS, expectedSections, layoutOf, placeSections, rememberSections } from "./placement.js";
import { HOUSEHOLD_PATHS, suggestionsPath } from "../household/householdApi.js";
import { toItem } from "../household/householdModel.js";
import { householdResourceLogger } from "../household/useHousehold.js";
import { useRetryDegradedResource } from "../household/useRetryDegradedResource.js";
import "./Today.scss";

// The most items a section shows on the start page: its lead and four rows.
// The rest is under See all.
export const SECTION_LIMIT = Object.freeze({ 'carry-on': 5, picks: 5 });
// The only section of the page takes the room the others leave.
const ALONE_LIMIT = 9;

// The sections in the order of the page: what is next, what is usual, what might suit now.
export const SECTION_ORDER = Object.freeze(['carry-on', 'occasions', 'picks']);

// Sections that open whole under See all.
const EXPANDABLE = new Set(['carry-on', 'picks']);
const SECTION_TITLES = Object.freeze({ 'carry-on': 'Up next', occasions: 'Usual for today', picks: 'Something for now' });
const SECTION_SHAPES = Object.freeze({
  'carry-on': () => <TileLineShape id="carry-on" lead="landscape" rows={SECTION_LIMIT['carry-on'] - 1} lines={2} />,
  occasions: OccasionsShape,
  picks: () => <TileLineShape id="picks" rows={SECTION_LIMIT.picks} />,
});
// What a section says that had something, or was waited for, and now has nothing.
const NOTHING_LEFT = Object.freeze({
  'carry-on': 'Nothing up next.', occasions: 'Nothing usual for today.', picks: 'No picks today.',
});
// A read that is still going, whatever is known already: the page draws its sections together.
const WAITING = Object.freeze({ data: null, loading: true, error: null, reload: () => {} });

export const PICKS_PATH = 'api/v1/media/picks';

/**
 * The start page, or one of its sections opened whole (`section`, from See all).
 * @param {{section?: 'carry-on'|'picks'|null}} props
 */
export function TodayView({ section = null }) {
  // Read each render: the app may adopt its browser id after first paint.
  const deviceId = getDeviceId();
  const suggestions = useApiResource(suggestionsPath(deviceId), { swr: true, label: 'media-suggestions', logger: householdResourceLogger });
  const carryOn = useApiResource(HOUSEHOLD_PATHS.carryOn, { swr: true, label: 'media-carry-on', logger: householdResourceLogger });
  const picks = useApiResource(PICKS_PATH, { swr: true, label: 'media-picks', logger: householdResourceLogger });
  const carryPending = useRetryDegradedResource(suggestions, deviceId);
  useRetryDegradedResource(carryOn, deviceId);
  const { tileFor, tilesFor, carryById, run, startedHere, overlays, nameFor } = useHomeTiles({ carryOn: carryOn.data, section });
  // Occasions rank the screen films go to, chosen or by habit, as well as this browser's own. "This browser"
  // chosen for the next play says nothing of where the household's usual things are.
  const { destinationFor } = usePlayDestination({ here: false });
  const aimId = destinationFor({ type: 'movie' })?.targetIds?.[0] ?? null;
  const occasionsTarget = aimId ? (aimId.includes(':') ? aimId : `fleet:${aimId}`) : null;
  const occasions = useApiResource(occasionsPath(), { enabled: !section, swr: true, label: 'media-occasions', logger: householdResourceLogger });
  // A late destination changes priority locally without restarting either read.
  const occasionItems = useMemo(() => {
    const items = occasions.data ? occasions.data.occasions ?? [] : null;
    if (!Array.isArray(items) || !occasionsTarget) return items;
    return [...items].sort((a, b) => Number(b?.usualScreen === occasionsTarget) - Number(a?.usualScreen === occasionsTarget));
  }, [occasions.data, occasionsTarget]);
  const usual = useOccasionOffers(occasionItems, deviceId);
  const { offers } = usual;
  // Known with its rows: each reads its own list. Retry asks for them all when none could be read.
  const usualRead = {
    ...occasions, data: occasions.data ? offers : null, loading: occasions.loading || (Boolean(occasions.data) && usual.loading),
    error: usual.error ?? occasions.error, reload: usual.error ? usual.reload : occasions.reload,
  };
  const { push, pop, goToArea, backDestination, nameEntry } = useNav();
  useEffect(() => { if (section) nameEntry?.(SECTION_TITLES[section]); }, [nameEntry, section]);

  // Rows the server cannot name yet keep a place until the one more read has answered.
  const carryWaiting = carryPending ? suggestions.data?.unresolved ?? 0 : 0;
  const carryItems = useFilledRows(rowItems(suggestions.data, 'carry-on'), carryWaiting, (row) => row.playedOn === deviceId || startedHere(row.id));
  const pickItems = Array.isArray(picks.data?.items) ? picks.data.items : [];

  // The line that offers to name this browser says its words once the page has loaded.
  const markSettled = useContext(ClientIdentityContext)?.markHomeSettled;
  const settled = !section && [suggestions, carryOn, picks, usualRead].every((resource) => dataOutcome(resource) !== 'loading');
  useEffect(() => { if (settled) markSettled?.(); }, [settled, markSettled]);

  const shownKey = `${suggestions.data?.generatedAt ?? ''}|${picks.data?.date ?? ''}`;
  const loggedRef = useRef(null);
  useEffect(() => {
    if (section || !suggestions.data || loggedRef.current === shownKey) return;
    loggedRef.current = shownKey;
    mediaLog.homeShown({
      deviceId,
      sections: [
        carryItems.length ? 'carry-on' : null, pickItems.length ? 'picks' : null,
      ].filter(Boolean),
      carryOn: carryItems.length, picks: pickItems.length,
    });
  }, [section, suggestions.data, shownKey, deviceId, carryItems.length, pickItems.length]);
  useEffect(() => {
    for (const [name, resource] of [['suggestions', suggestions], ['carry-on', carryOn]]) {
      if (resource.error) mediaLog.householdLoadFailed({ section: name, error: resource.error.message });
    }
  }, [suggestions.error, carryOn.error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (occasions.error) mediaLog.homeOccasionsFailed({ status: occasions.error.status ?? null, error: occasions.error.message });
  }, [occasions.error]);
  useEffect(() => {
    if (picks.error) mediaLog.homePicksFailed({ status: picks.error.status ?? null, error: picks.error.message });
  }, [picks.error]);

  const [timeUp, setTimeUp] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTimeUp(true), HOLD_MS);
    return () => clearTimeout(timer);
  }, []);
  const parts = {
    'carry-on': { resource: suggestions, items: carryWaiting ? [...carryItems, null] : carryItems },
    occasions: { resource: usualRead, items: offers ?? [] },
    picks: { resource: picks, items: pickItems },
  };
  const [placed, setPlaced] = useState(null);
  const next = placeSections(placed, SECTION_ORDER.map((id) => {
    const { resource, items } = parts[id];
    const outcome = dataOutcome({ ...resource, isEmpty: () => items.length === 0 });
    return { id, settled: outcome !== 'loading', shows: outcome === 'loaded' || outcome === 'failed' };
  }), timeUp);
  if (next !== placed) setPlaced(next);
  const [held, setHeld] = useState(null);
  const layout = layoutOf(held, next);
  if (layout !== held) setHeld(layout);
  const drawn = !section && next ? next.filter((id) => parts[id].items.length).join() : '';
  useEffect(() => { if (drawn) rememberSections(drawn.split(',')); }, [drawn]);
  const [expected] = useState(() => expectedSections(SECTION_ORDER));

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
      name: SECTION_TITLES[section], error: resource.error, onRetry: resource.reload, refreshFailed: Boolean(resource.error) && !resource.revalidating,
      outcome: dataOutcome({ ...resource, isEmpty: () => known.length === 0 && !(section === 'carry-on' && carryWaiting) }),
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
        <TileGrid id={section} title={SECTION_TITLES[section]} tiles={tiles} labels={labels} waiting={section === 'carry-on' ? carryWaiting : 0} onBack={back} backTo={backDestination} slot={slot}
          empty={(
            <StateMessage state="empty" className="home-empty-state" data-testid="home-section-empty"
              title={section === 'carry-on' ? 'Nothing up next' : 'No picks today'}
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

  // ── The page ───────────────────────────────────────────────────────

  // An empty house. A read that failed says so itself.
  const nothing = SECTION_ORDER.every((id) => parts[id].resource.data && !parts[id].items.length);
  const shown = nothing ? [] : next ?? expected;
  const limitOf = (id) => (layout?.alone === id ? ALONE_LIMIT : SECTION_LIMIT[id]);

  const drawSection = {
    'carry-on': () => (
      <TileLine id="carry-on" title={SECTION_TITLES['carry-on']} limit={limitOf('carry-on')} waiting={carryWaiting}
        tiles={tilesFor('carry-on', carryItems, { firstLarge: true })} onSeeAll={seeAll('carry-on')} />
    ),
    occasions: () => <OccasionTiles offers={offers} nameFor={nameFor} run={run} />,
    picks: () => (
      <PicksLine items={pickItems} limit={limitOf('picks')} onSurprise={surprise} onSeeAll={seeAll('picks')}
        tileFor={(item, position) => tileFor('picks', item, null, position)} />
    ),
  };

  return (
    <div data-testid="home-view" className="home-page">
      <NameDeviceLine place="page" />
      <Title order={1} className="home-title">{AREA_LABEL.today}</Title>
      <div className="home-view home-view--start" data-sections={(shown.length && (layout?.sections ?? shown.length)) || undefined}>
        {shown.map((id) => (
          <SectionSlot key={next ? id : `${id} waiting`} name={SECTION_TITLES[id]} resource={next ? parts[id].resource : WAITING}
            items={parts[id].items} placeholder={SECTION_SHAPES[id]} header={<SectionHead title={SECTION_TITLES[id]} note={id === 'picks' ? PICKS_NOTE : null} />}
            data-testid={`home-${id}-region`}
            empty={<div className="home-row"><SectionHead title={SECTION_TITLES[id]} /><p className="home-row-note">{NOTHING_LEFT[id]}</p></div>}>
            {drawSection[id]()}
          </SectionSlot>
        ))}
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

export default TodayView;
