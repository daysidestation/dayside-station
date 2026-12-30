import { ChapterContext } from '../../../../../__capabilities/playback/browser/chapters.mjs';
// browse/useHomeTiles.jsx
// The items of Today and of Favourites as tiles: what each says of itself, its one
// tap rule (the picture opens, ▶ plays where its name says) and its ⋯ menu.
import React, { useMemo, useRef } from 'react';
import { HomeTile } from "./HomeTile.jsx";
import { collapseEditions, editionsLabel, progressPercent, tileName } from "./tilePresentation.js";
import { kindLabel } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { toItem, formatLeft, spotLine, differingSpots, whereLine, playedAtLabel, playedWhen } from "../household/householdModel.js";
import { useFavourites } from "../household/useHousehold.js";
import { useItemVerbs } from "../household/useItemVerbs.jsx";
import { useStartingOn } from "../cast/useStartingOn.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { thisPage } from "../fleet/thisPage.js";
import mediaLog from "../logging/mediaLog.js";

function tileTestId(rowId, id) {
  return `home-tile-${rowId}-${id}`;
}

/** "S2 E4", or null for what is not a numbered episode. */
export function episodeNumber(source) {
  const { parentIndex, itemIndex } = source ?? {};
  return source?.type === 'episode' && Number.isInteger(parentIndex) && Number.isInteger(itemIndex) ? `S${parentIndex} E${itemIndex}` : null;
}

/** How far it is: "S2 E4 · 10 min left", "S1 E6 · Next episode", "Part 2 of 5 · 3 h left". */
function howFar(source) {
  if (source.reason === 'next-episode') return [episodeNumber(source), 'Next episode'].filter(Boolean).join(' · ');
  // A book or series (Continue listening's row): its current part and the time left in the whole of it.
  if (source.playContentId && Number.isFinite(source.remainingSec)) {
    const part = source.partIndex && source.partCount ? `Part ${source.partIndex} of ${source.partCount}` : null;
    return [part, formatLeft(0, source.remainingSec)].filter(Boolean).join(' · ') || 'In progress';
  }
  return [episodeNumber(source), formatLeft(source.playhead, source.duration)].filter(Boolean).join(' · ') || 'In progress';
}

/** Where it was last on, and when: "Den TV, last night". The opened section says the day beside it. */
function lastLine(source, nameFor, { dated, now }) {
  const name = whereLine(source, nameFor);
  const where = name === 'this device' ? thisPage().name : name;
  const when = dated ? playedWhen(source.lastPlayed ?? source.afterPlayedAt, now) : null;
  const line = [where, when].filter(Boolean).join(', ');
  return line ? line[0].toUpperCase() + line.slice(1) : null;
}

/**
 * The muted lines under a tile's name. What is up next says how far it is ("S2 E4 · 10 min
 * left", "S1 E6 · Next episode") and, under that, where and when it was last on; anything
 * else has the one most useful fact. An edition group says how many it stands for.
 */
export function tileMeta(rowId, item, entry, nameFor, { editionCount = 1, dated = false, now = new Date() } = {}) {
  const editions = editionsLabel(editionCount);
  if (editions) {
    const base = tileMeta(rowId, item, entry, nameFor, { editionCount: 1 });
    return typeof base === 'string' && base ? `${base} · ${editions}` : editions;
  }
  if (rowId === 'carry-on') {
    const source = { ...item, ...entry };
    // Devices holding different spots show each one, a short line per spot.
    const spots = differingSpots(entry);
    if (spots.length > 1) return spots.slice(0, 2).map(spot => spotLine(spot, nameFor));
    return [howFar(source), lastLine(source, nameFor, { dated, now })].filter(Boolean);
  }
  // A favourite show names its next part (its Continue is in the ⋯ menu).
  if (rowId === 'favourites' && item.continue?.title) return `Next: ${item.continue.title}`;
  // A pick says what it is and why it is offered.
  if (rowId === 'picks') return [kindLabel(item), item.reason?.text].filter(Boolean).join(' · ') || null;
  return null;
}

/**
 * What an episode or a track belongs to ("Mega Man · Season 1"), shown small
 * over its title: a part's own name rarely says what it is a part of.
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

/** A numbered episode goes by its show ("Bluey: Keepy Uppy"): its number is said under it. Else null. */
export function episodeName(raw, entry) {
  const source = { ...raw, ...entry };
  const show = typeof source.grandparentTitle === 'string' ? source.grandparentTitle.trim() : '';
  const name = tileName(raw);
  if (!show || !name || !episodeNumber(source)) return null;
  return name.startsWith(show) ? name : `${show}: ${name}`;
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

// The groups of Up next opened whole, newest first.
export const CARRY_DAYS = Object.freeze(['Today', 'Yesterday', 'This week', 'Earlier']);

/** The group an entry of Up next sits under in the opened section: the day it was last on. */
export function tileDay(entry, now = new Date()) {
  const label = entry
    ? playedAtLabel(entry.lastPlayed, now) ?? (entry.reason === 'next-episode' ? playedAtLabel(entry.afterPlayedAt, now) : null)
    : null;
  if (!label) return 'Earlier';
  const day = DAY_WORDS.exec(label);
  if (day) return day[1];
  return /\d:\d\d/.test(label) ? 'This week' : 'Earlier';
}

/** The items of one row of the start page's answer. */
export function rowItems(suggestions, id) {
  const rows = Array.isArray(suggestions?.rows) ? suggestions.rows : [];
  return rows.find(row => row?.id === id)?.items ?? [];
}

/**
 * @param {{carryOn: Object|null, section?: string|null}} options - the household's carry-on answer;
 *   `section`: the one section the page shows whole
 */
export function useHomeTiles({ carryOn, section = null }) {
  const favourites = useFavourites();
  const { run: runVerb, overlays, nameFor } = useItemVerbs();
  // What was started from this page, here or on a device: the reader's own plays.
  const started = useRef(new Set());
  const startedHere = (id) => started.current.has(id);
  const run = (kind, item, from) => {
    if (/^(play|continue)/.test(kind) && item?.id) started.current.add(item.id);
    return runVerb(kind, item, from);
  };
  const { labelsFor, destinationFor } = usePlayDestination();
  const { startingOnFor } = useStartingOn();
  // The tile's ▶ names its screen, the same words the detail page's Play uses.
  const playLabelFor = (item, title) => labelsFor(item, { verb: `Play ${title}` }).sentence;
  const carryById = useMemo(() => new Map((carryOn?.items ?? []).map(entry => [entry.contentId, entry])), [carryOn]);

  const playWordsFor = (item) => labelsFor(item, { verb: 'Play' }).sentence;
  const tileFor = (rowId, raw, group = null, position = null, { large = false, quick = null, when = 'full' } = {}) => {
    const item = toItem(raw);
    if (!item) return null;
    // Where the tap was, for the play's context (media tech doc, "The item channel").
    const entryPoint = { point: 'home', section: rowId, position };
    const entry = carryById.get(item.id) ?? null;
    // Until the carry-on list is read a play starts at the place the tile shows.
    const from = entry ?? (rowId === 'carry-on' ? raw : null);
    const episode = rowId === 'carry-on' ? episodeName(raw, entry) : null;
    const title = episode ?? tileName(raw);
    const spoken = title ?? 'this';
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
        context={episode ? null : tileContext(raw) ?? tileContext(entry)}
        when={section && when !== 'none' ? tileWhen(entry, { short: when === 'short' }) : null}
        playWords={playWordsFor(item)}
        quick={quick ? quick(item) : null}
        testId={testId}
        chapter={rowId === 'carry-on' && <ChapterContext item={entry ?? raw} seconds={entry?.playhead ?? raw.playhead} />}
        meta={startingOnFor(item.id) ?? tileMeta(rowId, raw, entry, nameFor, { editionCount: group?.editions.length ?? 1, dated: !section })}
        progress={percent}
        // A tile's picture is a look: it opens the item (or its list). The ▶
        // disc is the one deliberate play, aimed where it says.
        onPicture={() => run('open', item, { entry, via: 'tile' })}
        pictureLabel={`Open ${spoken}`}
        onPlay={() => run('playNow', item, { entry: from, entryPoint })}
        onPlayOn={(targetIds) => run('playNow', item, { entry: from, entryPoint, targetIds })}
        playAsks={destinationFor(item).source === 'ask'}
        playLabel={playLabelFor(item, spoken)}
        playElsewhere={destinationFor(item).targetIds.length > 0}
        onVerb={kind => (kind === 'continue' && cont ? run('playNow', cont, { entryPoint }) : run(kind, item, { entry: from, entryPoint }))}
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
  return { tileFor, tilesFor, carryById, run, startedHere, overlays, nameFor, favourites };
}
