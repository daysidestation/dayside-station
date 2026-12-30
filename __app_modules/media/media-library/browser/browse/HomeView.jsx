import { ChapterContext } from '../../../../../__capabilities/playback/browser/chapters.mjs';
// browse/HomeView.jsx
// The start page, laid out by job (__docs/reference/media/media-app.md, "Jobs
// to be done" and "The start page and the household's memory"), most urgent
// first: Playing now (dense rows, only when something is on), Carry on (its
// first item large with the page's one filled button, the rest as rows; absent
// when empty), Occasions (OccasionTiles.jsx: the household's occasions for
// now as a list, the likeliest first; with a retry on failure), Something for
// now (today's picks as rows, Surprise me), Find (the library's areas as words
// by kind, then the favourites). With nothing in the first sections the page
// leads with Find. The page's name is Today.
//
// On a wide screen the jobs sit side by side (Carry on, Something for now,
// then Occasions over Find), so the whole page is in sight without scrolling;
// on a phone they follow each other in job order (Home.scss).
//
// No sideways scrolling: a section is a short list (TileLine.jsx) of at most
// SECTION_LIMIT items, then "See all (k)", which opens the section whole (this
// view with `section`, the `home-section` nav view).
//
// Every item has the whole verb set (⋯) and follows the one tap rule: a
// picture (or title) opens the item (a collection's list, an item's detail
// page) and ▶ plays it where its name says.
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Title } from '@mantine/core';
import { IconHeart, IconHeartPlus } from '@tabler/icons-react';
import { Button } from '@/lib/ui/Button.jsx';
import { Callout } from '@/lib/ui/Callout.jsx';
import { StateMessage } from '@/lib/ui/states.jsx';
import { useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { browserPreference } from "../../../../../frontend/src/lib/browserPreference.js";
import { getDeviceId } from "../../../../../frontend/src/lib/deviceIdentity.js";
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { SectionSlot, SectionHead } from '../shared/SectionSlot.jsx';
import { useOverdue } from '../fleet/useConnection.js';
import { useNav } from "../shell/NavProvider.jsx";
import { AREA_LABEL } from "../shell/navContext.js";
import mediaLog from "../logging/mediaLog.js";
import { ClientIdentityContext } from "../identity/ClientIdentityProvider.jsx";
import { NameDeviceLine } from "../identity/NameDevice.jsx";
import { ArtCollection } from "../shared/ArtCollection.jsx";
import { HomeTile } from "./HomeTile.jsx";
import { collapseEditions, editionsLabel, progressPercent, tileName } from "./tilePresentation.js";
import { TileLine, TileGrid, TileLineShape } from "./TileLine.jsx";
import { PicksLine } from "./PicksLine.jsx";
import { OccasionTiles, OccasionsShape, occasionsPath } from "./OccasionTiles.jsx";
import { PlayingNow, PlayingNowShape } from "./PlayingNow.jsx";
import { FindSection } from "./FindSection.jsx";
import { findAreas } from "./findAreas.js";
import { kindLabel } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { HOUSEHOLD_PATHS, suggestionsPath } from "../household/householdApi.js";
import { toItem, formatLeft, spotLine, differingSpots, whereLine, playedAtLabel } from "../household/householdModel.js";
import { useFavourites, householdResourceLogger } from "../household/useHousehold.js";
import { useItemVerbs } from "../household/useItemVerbs.jsx";
import { useStartingOn } from "../cast/useStartingOn.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { useFilledRows } from "./useFilledRows.js";
import { useRetryDegradedResource } from "../household/useRetryDegradedResource.js";
import "./Home.scss";

function tileTestId(rowId, id) {
  return `home-tile-${rowId}-${id}`;
}

// The most items a section shows on the start page: its lead and four rows
// (Favourites, which has no lead, three rows). The rest is under See all.
export const SECTION_LIMIT = Object.freeze({ 'carry-on': 5, picks: 5, favourites: 3 });

const CarryOnShape = () => <TileLineShape id="carry-on" lead="landscape" rows={SECTION_LIMIT['carry-on'] - 1} />;
const PicksShape = () => <TileLineShape id="picks" rows={SECTION_LIMIT.picks} />;
const FavouritesShape = () => <TileLineShape id="favourites" rows={SECTION_LIMIT.favourites} />;

// The page, by job (media-app.md "The start page, section by section"):
// what is on, what to carry on, the occasions we are about to start (job 3),
// something for now, how to find something. A section with nothing to say is absent.
export const SECTION_ORDER = Object.freeze(['now-on', 'carry-on', 'occasions', 'picks', 'find']);

// Sections that open whole under See all (the `home-section` view).
const EXPANDABLE = new Set(['carry-on', 'picks', 'favourites']);
const SECTION_TITLES = Object.freeze({ 'carry-on': 'Carry on', picks: 'Something for now', favourites: 'Favourites' });

/**
 * The ONE muted meta line under a tile: the most useful fact. Carry on is
 * "time left · where" (real data) or "Next episode"; an edition group says how
 * many editions it stands for.
 */
export function tileMeta(rowId, item, entry, nameFor, { editionCount = 1 } = {}) {
  const editions = editionsLabel(editionCount);
  if (editions) {
    const base = tileMeta(rowId, item, entry, nameFor, { editionCount: 1 });
    return typeof base === 'string' && base ? `${base} · ${editions}` : editions;
  }
  if (rowId === 'carry-on') {
    if (item.reason === 'next-episode' || entry?.reason === 'next-episode') return 'Next episode';
    const source = entry ?? item;
    // A book or series (Continue listening's row, lookup spec §13): its current
    // part and the time left in the whole book.
    if (source?.playContentId && Number.isFinite(source.remainingSec)) {
      const part = source.partIndex && source.partCount ? `Part ${source.partIndex} of ${source.partCount}` : null;
      return [part, formatLeft(0, source.remainingSec)].filter(Boolean).join(' · ') || 'In progress';
    }
    const spots = differingSpots(entry);
    // FIND.10a/AC4: screens holding different spots show each one (a short line per spot).
    if (spots.length > 1) return spots.slice(0, 2).map(spot => spotLine(spot, nameFor));
    const line = [formatLeft(source.playhead, source.duration), whereLine(source, nameFor)].filter(Boolean).join(' · ');
    return line || 'In progress';
  }
  // A favourite show names its next part (its Continue is in the ⋯ menu).
  if (rowId === 'favourites' && item.continue?.title) return `Next: ${item.continue.title}`;
  // A pick says why it is offered, in one line.
  if (rowId === 'picks') return item.reason?.text ?? null;
  return null;
}

/**
 * What an episode or a track belongs to ("Mega Man · Season 1"), shown small
 * over its title: a part's own name rarely says what it is a part of. A pick
 * on a section's own page has its kind there instead ("Film", "Album").
 */
export function tileContext(item) {
  const line = [item?.grandparentTitle, item?.parentTitle]
    .filter((part) => typeof part === 'string' && part.trim())
    // One that goes by its show does not say it twice.
    .filter((part) => part.trim() !== tileName(item))
    .filter((part, i, all) => all.indexOf(part) === i)
    .join(' · ');
  return line || null;
}

// The day words playedAtLabel leads with; under a day's heading they are left out.
const DAY_WORDS = /^(Today|Yesterday) /;

/**
 * When the household last had it on ("Today 5:31 PM"); a next episode says
 * when the one before ended. `short` leaves the day out ("5:31 PM") for a row
 * that sits under its day's heading.
 */
export function tileWhen(entry, { short = false, now = new Date() } = {}) {
  if (!entry) return null;
  const trim = (label) => (short && label ? label.replace(DAY_WORDS, '') : label);
  const played = trim(playedAtLabel(entry.lastPlayed, now));
  if (played) return played;
  const before = entry.reason === 'next-episode' ? trim(playedAtLabel(entry.afterPlayedAt, now)) : null;
  return before ? `Last one ${before}` : null;
}

// The opened Carry on's groups, newest first.
export const CARRY_DAYS = Object.freeze(['Today', 'Yesterday', 'This week', 'Earlier']);

/** The group a Carry on entry sits under in the opened section: the day it was last on. */
export function tileDay(entry, now = new Date()) {
  const label = entry
    ? playedAtLabel(entry.lastPlayed, now) ?? (entry.reason === 'next-episode' ? playedAtLabel(entry.afterPlayedAt, now) : null)
    : null;
  if (!label) return 'Earlier';
  const day = DAY_WORDS.exec(label);
  if (day) return day[1];
  return /\d:\d\d/.test(label) ? 'This week' : 'Earlier';
}

// Whether something was playing elsewhere the last time this browser was told. Usually nothing is,
// so room for Playing now is held only after a visit that had it.
const hadNowOn = browserPreference('media.home.now-on', false, saved => saved === '1');
// After any other visit the page is drawn once it is known whether a row comes on top of it, or after this long.
const NOW_ON_WAIT_MS = 1_000;

const PICKS_PATH = 'api/v1/media/picks';
const CONFIG_PATH = 'api/v1/media/config';

/**
 * The start page, or one of its sections opened whole (`section`, from See all).
 * @param {{section?: 'carry-on'|'picks'|'favourites'|null}} props
 */
export function HomeView({ section = null }) {
  // Read each render: the app may adopt its browser id after first paint.
  const deviceId = getDeviceId();
  const suggestions = useApiResource(suggestionsPath(deviceId), { swr: true, label: 'media-suggestions', logger: householdResourceLogger });
  const carryOn = useApiResource(HOUSEHOLD_PATHS.carryOn, { swr: true, label: 'media-carry-on', logger: householdResourceLogger });
  const picks = useApiResource(PICKS_PATH, { swr: true, label: 'media-picks', logger: householdResourceLogger });
  // The same read SearchProvider makes for its scopes (shared request).
  const config = useApiResource(CONFIG_PATH, { swr: true, label: 'Media search scopes' });
  const carryPending = useRetryDegradedResource(suggestions, deviceId);
  useRetryDegradedResource(carryOn, deviceId);
  const favourites = useFavourites();
  const { run: runVerb, overlays, nameFor } = useItemVerbs();
  // What was started from this page, here or on a device: the reader's own plays.
  const startedHere = useRef(new Set());
  const run = (kind, item, from) => {
    if (/^(play|continue)/.test(kind) && item?.id) startedHere.current.add(item.id);
    return runVerb(kind, item, from);
  };
  const { labelsFor, destinationFor } = usePlayDestination();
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
  // The tile's ▶ names its screen, the same words the detail page's Play uses.
  const playLabelFor = (item, title) => labelsFor(item, { verb: `Play ${title}` }).sentence;
  const { startingOnFor } = useStartingOn();
  const { push, pop, goToArea, backDestination, nameEntry } = useNav();
  useEffect(() => { if (section) nameEntry?.(SECTION_TITLES[section]); }, [nameEntry, section]);

  const carryById = useMemo(() => new Map((carryOn.data?.items ?? []).map(entry => [entry.contentId, entry])), [carryOn.data]);
  const nowOn = useMemo(() => (carryOn.data?.nowOn ?? []).filter(entry => entry?.deviceId && entry.deviceId !== deviceId), [carryOn.data, deviceId]);
  const [expectNowOn] = useState(() => hadNowOn.read());
  useEffect(() => { if (carryOn.data) hadNowOn.write(nowOn.length ? '1' : '0'); }, [carryOn.data, nowOn.length]);
  const nowOnUnknown = !expectNowOn && dataOutcome(carryOn) === 'loading';
  const overdue = useOverdue(nowOnUnknown, 0, NOW_ON_WAIT_MS);
  const rows = Array.isArray(suggestions.data?.rows) ? suggestions.data.rows.filter(row => row?.items?.length) : [];
  const rowItems = (id) => rows.find(row => row.id === id)?.items ?? [];
  // Rows the server cannot name yet keep a place until the one more read has answered.
  const carryWaiting = carryPending ? suggestions.data?.unresolved ?? 0 : 0;
  const carryItems = useFilledRows(rowItems('carry-on'), carryWaiting, (row) => row.playedOn === deviceId || startedHere.current.has(row.id));
  const favouriteItems = rowItems('favourites');
  const pickItems = Array.isArray(picks.data?.items) ? picks.data.items : [];
  const areas = useMemo(() => findAreas(config.data?.searchScopes), [config.data]);

  const markSettled = useContext(ClientIdentityContext)?.markHomeSettled;
  const settled = !section && [suggestions, carryOn, picks, occasions, config].every(resource => dataOutcome(resource) !== 'loading');
  useEffect(() => { if (settled) markSettled?.(); }, [settled, markSettled]);

  const shownKey = `${suggestions.data?.generatedAt ?? ''}|${picks.data?.date ?? ''}`;
  const loggedRef = useRef(null);
  useEffect(() => {
    if (section || !suggestions.data || loggedRef.current === shownKey) return;
    loggedRef.current = shownKey;
    mediaLog.homeShown({
      deviceId,
      sections: [
        nowOn.length ? 'now-on' : null, carryItems.length ? 'carry-on' : null, pickItems.length ? 'picks' : null,
        areas.length ? 'find' : null,
      ].filter(Boolean),
      nowOn: nowOn.length, carryOn: carryItems.length, picks: pickItems.length, favourites: favouriteItems.length, areas: areas.length,
    });
  }, [section, suggestions.data, shownKey, deviceId, nowOn.length, carryItems.length, pickItems.length, favouriteItems.length, areas.length]);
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

  const playWordsFor = (item) => labelsFor(item, { verb: 'Play' }).sentence;
  const tileFor = (rowId, raw, group = null, position = null, { large = false, quick = null, when = 'full' } = {}) => {
    const item = toItem(raw);
    if (!item) return null;
    // Where the tap was, for the play's context (media tech doc, "The item channel").
    const entryPoint = { point: 'home', section: rowId, position };
    const title = tileName(raw);
    const spoken = title ?? 'this';
    const entry = carryById.get(item.id) ?? null;
    const favourite = favourites.has(item.id);
    const testId = tileTestId(rowId, item.id);
    const cont = raw.continue?.contentId ? { id: raw.continue.contentId, title: raw.continue.title ?? null, itemType: 'leaf' } : null;
    const editionItems = group && group.editions.length > 1 ? group.editions.map(toItem).filter(Boolean) : null;
    const percent = progressPercent(raw.percent ?? entry?.percent ?? null, (entry ?? raw).finished === true);
    return (
      <HomeTile
        key={item.id}
        item={item}
        title={title}
        size={large ? 'large' : 'normal'}
        layout={large ? 'lead' : 'row'}
        context={tileContext(raw) ?? tileContext(entry) ?? (section && rowId === 'picks' ? kindLabel(raw) : null)}
        when={section && when !== 'none' ? tileWhen(entry, { short: when === 'short' }) : null}
        playWords={playWordsFor(item)}
        quick={quick ? quick(item) : null}
        testId={testId}
        chapter={rowId === 'carry-on' && <ChapterContext item={entry ?? raw} seconds={entry?.playhead ?? raw.playhead} />}
        meta={startingOnFor(item.id) ?? tileMeta(rowId, raw, entry, nameFor, { editionCount: group?.editions.length ?? 1 })}
        progress={percent}
        // A tile's picture is a look: it opens the item (or its list). The ▶
        // disc is the one deliberate play, aimed where it says.
        onPicture={() => run('open', item, { entry, via: 'tile' })}
        pictureLabel={`Open ${spoken}`}
        onPlay={() => run('playNow', item, { entry, entryPoint })}
        onPlayOn={(targetIds) => run('playNow', item, { entry, entryPoint, targetIds })}
        playAsks={destinationFor(item).source === 'ask'}
        playLabel={playLabelFor(item, spoken)}
        playElsewhere={destinationFor(item).targetIds.length > 0}
        onVerb={kind => (kind === 'continue' && cont ? run('playNow', cont, { entryPoint }) : run(kind, item, { entry, entryPoint }))}
        favourite={favourite}
        watched={entry ? entry.finished === true : null}
        removable
        editions={editionItems}
        onEdition={(edition) => { mediaLog.tileEditionOpened({ contentId: edition.id, editions: group?.editions.length ?? 1 }); run('open', edition); }}
        continueLabel={cont ? `Continue ${cont.title ?? ''}`.trim() : null}
      />
    );
  };

  const tilesFor = (rowId, items, { firstLarge = false } = {}) =>
    collapseEditions(items, { idOf: raw => raw?.contentId ?? raw?.id, collapse: rowId !== 'carry-on' })
      .map((group, position) => tileFor(rowId, group.entry, group, position, { large: firstLarge && position === 0 }))
      .filter(Boolean);
  const seeAll = (id) => () => push('home-section', { section: id });
  const surprise = (item, position) => {
    const it = toItem(item);
    if (it) run('playNow', it, { entryPoint: { point: 'home', section: 'picks', position } });
  };

  // ── One section opened whole (See all) ────────────────────────────────────
  if (section && EXPANDABLE.has(section)) {
    const back = () => (typeof pop === 'function' ? pop() : goToArea('today'));
    const resource = section === 'picks' ? picks : suggestions;
    const known = section === 'picks' ? pickItems : section === 'favourites' ? favouriteItems : carryItems;
    const slot = {
      name: SECTION_TITLES[section], onRetry: resource.reload, refreshFailed: Boolean(resource.error) && !resource.revalidating,
      outcome: dataOutcome({ ...resource, isEmpty: () => known.length === 0 && !(section === 'carry-on' && carryWaiting) }),
    };
    let body;
    if (slot.outcome === 'loading' || slot.outcome === 'failed') {
      body = <TileGrid id={section} title={SECTION_TITLES[section]} tiles={[]} onBack={back} backTo={backDestination} slot={slot} />;
    } else if (section === 'picks' && pickItems.length) {
      body = <PicksLine items={pickItems} expanded onSurprise={surprise} onBack={back} backTo={backDestination} slot={slot}
        tileFor={(item, position) => tileFor('picks', item, null, position, { large: position === 0 })} />;
    } else if (section === 'favourites' && !favouriteItems.length) {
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
      body = (
        <TileGrid id="favourites" title="Favourites" tiles={[]} onBack={back} backTo={backDestination} slot={slot} empty={(
          <div className="home-empty" data-testid="home-favourites-empty" data-offers={offers.length}>
            <Callout icon={IconHeart} className="home-empty-note"
              action={<Button density="compact" variant="primary" data-testid="home-favourites-browse" onClick={() => goToArea('catalog')}>Browse the catalog</Button>}>
              <strong>No favourites yet.</strong> Open ⋯ on anything and choose Add to favourites. A favourite is kept here for the whole household.
            </Callout>
            {offers.map(group => (
              <section key={group.id} className={`home-empty-offer home-empty-offer--${group.id}`} data-testid={`home-favourites-offer-${group.id}`} aria-labelledby={`home-empty-offer-${group.id}`}>
                <h2 className="home-group-label" id={`home-empty-offer-${group.id}`}>{group.title}</h2>
                <ArtCollection className="home-grid-rows" items={group.rows.map(({ raw }) => toItem(raw))}>
                  {group.rows.map(({ rowId, raw, position }) => tileFor(rowId, raw, null, position, { quick: add }))}
                </ArtCollection>
              </section>
            ))}
          </div>
        )} />
      );
    } else {
      const items = section === 'carry-on' ? carryItems : section === 'picks' ? pickItems : favouriteItems;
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
    <SectionSlot name="Carry on" resource={suggestions} items={carryWaiting ? [...carryItems, null] : carryItems} placeholder={CarryOnShape}
      className="home-area--carry" data-testid="home-carry-on-region">
      <TileLine id="carry-on" title="Carry on" limit={SECTION_LIMIT['carry-on']}
        waiting={carryWaiting}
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
  const findSection = (
    <FindSection areas={areas} resource={config}>
      <SectionSlot name="Favourites" resource={suggestions} items={favouriteItems} placeholder={FavouritesShape}
        header={<SectionHead title="Favourites" level={3} />}>
        <TileLine id="favourites" title="Favourites" level={3} limit={SECTION_LIMIT.favourites}
          tiles={tilesFor('favourites', favouriteItems)} onSeeAll={seeAll('favourites')} />
      </SectionSlot>
    </FindSection>
  );

  const playing = <PlayingNow entries={nowOn} nameFor={nameFor} run={run} favourites={favourites} localId={deviceId} />;
  return (
    <div data-testid="home-view" className="home-page">
      <NameDeviceLine place="page" />
      <Title order={1} className="home-title">{AREA_LABEL.today}</Title>
      <div className="home-view home-view--start" data-now-on={nowOnUnknown && !overdue ? 'unknown' : undefined}>
        <SectionSlot name="Playing now" resource={carryOn} items={nowOn} placeholder={PlayingNowShape} className="home-area--now" reserve={expectNowOn}
          empty={playing}>
          {playing}
        </SectionSlot>
        {carryOnSection}
        {occasionsSection}
        {picksSection}
        {findSection}
        {overlays}
      </div>
    </div>
  );
}

export default HomeView;
